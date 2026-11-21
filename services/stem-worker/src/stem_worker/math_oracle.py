"""Sandboxed server-side SymPy math oracle with algebraic + domain equivalence checks.

Security & reliability invariants:
- Strictly parses LaTeX via `sympy.parsing.latex.parse_latex(..., backend="lark")` — NEVER `eval`/`exec`.
- Enforces max input length (512 chars) and rejects dunder/illegal constructs before parsing.
- Executes parsing, simplification, and domain checks in an isolated spawned child process
  (`multiprocessing.get_context("spawn")`) with a hard `timeout_seconds` kill so pathological
  inputs (e.g. `9^{9^{9}}` or massive expansions) terminate cleanly as `verdict="indeterminato"`.
- Preserves unevaluated AST (`sympy.evaluate(False)`) to detect removable singularities such as
  `x / x` vs `1` over reals without an explicit `x != 0` domain constraint.
"""

from __future__ import annotations

import multiprocessing as mp
import re
from typing import Any

from .models import MathVerifyRequest, MathVerifyResponse

MAX_LATEX_LENGTH = 512

_FORBIDDEN_INPUT_RE = re.compile(
    r"(__|\b(?:import|eval|exec|compile|open|getattr|setattr|delattr|globals|locals|lambda)\b|"
    r"\\(?:input|include|write|openout|openin|read|immediate|catcode)\b|[;`])",
    re.IGNORECASE,
)
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_CONSTRAINT_SPLIT_RE = re.compile(
    r"^(?P<lhs>.+?)\s*(?P<op>!=|\\neq(?![A-Za-z])|\\ne(?![A-Za-z])|≠|>=|\\geq(?![A-Za-z])|\\ge(?![A-Za-z])|≥|<=|\\leq(?![A-Za-z])|\\le(?![A-Za-z])|≤|>|<)\s*(?P<rhs>.+)$"
)

_LATEX_SIZE_CMD_RE = re.compile(r"\\(?:left|right|big|Big|bigg|Bigg)(?![A-Za-z])")
_LATEX_SPACE_CMD_RE = re.compile(r"\\(?:,|;|:|!|quad|qquad)(?![A-Za-z])")
_ADJACENT_PARENS_RE = re.compile(r"\)\s*\(")
_DIGIT_BEFORE_PAREN_RE = re.compile(r"(?<=\d)\s*\(")
_DFRAC_RE = re.compile(r"\\(?:dfrac|tfrac)(?![A-Za-z])")


def _validate_raw_latex(raw: str, label: str) -> str:
    stripped = raw.strip()
    if not stripped:
        raise ValueError(f"{label} is empty.")
    if len(stripped) > MAX_LATEX_LENGTH:
        raise ValueError(f"{label} exceeds maximum length of {MAX_LATEX_LENGTH} characters.")
    if _CONTROL_CHAR_RE.search(stripped):
        raise ValueError(f"{label} contains forbidden control characters.")
    if _FORBIDDEN_INPUT_RE.search(stripped):
        raise ValueError(f"{label} contains disallowed construct.")
    return stripped


def _preprocess_latex(raw: str) -> str:
    """Normalize common student LaTeX syntax for SymPy's Lark parser."""
    s = raw.strip()
    # Strip optional outer math delimiters ($...$, $$...$$, \(...\), \[...\])
    if s.startswith("$$") and s.endswith("$$") and len(s) > 4:
        s = s[2:-2].strip()
    elif s.startswith("$") and s.endswith("$") and len(s) > 2:
        s = s[1:-1].strip()
    elif (s.startswith(r"\(") and s.endswith(r"\)")) or (
        s.startswith(r"\[") and s.endswith(r"\]")
    ):
        s = s[2:-2].strip()

    # Replace common Unicode math symbols with ASCII/LaTeX equivalents
    s = (
        s.replace("−", "-")
        .replace("–", "-")
        .replace("×", r" \cdot ")
        .replace("·", r" \cdot ")
        .replace("÷", "/")
    )
    s = _DFRAC_RE.sub(r"\\frac", s)
    s = _LATEX_SIZE_CMD_RE.sub("", s)
    s = _LATEX_SPACE_CMD_RE.sub(" ", s)
    # Make implicit multiplication explicit between adjacent parenthesized groups / coefficient+paren
    # so SymPy's Lark parser works reliably under `sympy.evaluate(False)`.
    s = _ADJACENT_PARENS_RE.sub(r") \\cdot (", s)
    s = _DIGIT_BEFORE_PAREN_RE.sub(r" \\cdot (", s)
    return re.sub(r"\s+", " ", s).strip()


def _assumption_kwargs(assumption: str) -> dict[str, bool]:
    mapping: dict[str, dict[str, bool]] = {
        "real": {"real": True},
        "positive": {"real": True, "positive": True},
        "negative": {"real": True, "negative": True},
        "nonnegative": {"real": True, "nonnegative": True},
        "nonzero": {"real": True, "nonzero": True},
        "integer": {"integer": True},
        "complex": {"complex": True},
    }
    return mapping.get(assumption, {"real": True})


def _unwrap_lark_result(parsed: Any, sympy_mod: Any, lark_mod: Any) -> Any:
    """Resolve `lark.Tree('_ambig', ...)` safely or raise ValueError on genuine ambiguity."""
    from sympy.core.function import AppliedUndef

    if isinstance(parsed, lark_mod.Tree):
        if parsed.data != "_ambig":
            raise ValueError(f"Unexpected parser tree node: {parsed.data}")
        expr_candidates = [c for c in parsed.children if isinstance(c, sympy_mod.Expr)]
        if not expr_candidates:
            raise ValueError("Ambiguous LaTeX expression yielded no valid SymPy expression.")
        # Prefer algebraic interpretations without single-letter AppliedUndef (e.g. `x*(x+1)` over `x(x+1)`)
        no_undef = [c for c in expr_candidates if not c.atoms(AppliedUndef)]
        pool = no_undef if no_undef else expr_candidates
        unique: list[Any] = []
        for cand in pool:
            if not any(cand == existing for existing in unique):
                unique.append(cand)
        if len(unique) == 1:
            return unique[0]
        raise ValueError("Ambiguous LaTeX expression with multiple distinct interpretations.")

    if not isinstance(parsed, sympy_mod.Expr):
        raise ValueError(f"Parsed LaTeX is not a scalar mathematical expression: {type(parsed).__name__}")
    return parsed


def _parse_latex_pair(
    latex_str: str, sympy_mod: Any, parse_latex_fn: Any, lark_mod: Any
) -> tuple[Any, Any]:
    """Parse LaTeX into `(unevaluated_expr, evaluated_expr)` using SymPy's Lark backend."""
    preprocessed = _preprocess_latex(latex_str)
    try:
        with sympy_mod.evaluate(False):
            raw_parsed = parse_latex_fn(preprocessed, backend="lark")
        raw_expr = _unwrap_lark_result(raw_parsed, sympy_mod, lark_mod)
    except Exception:
        # Fallback if a valid LaTeX construct hits a SymPy evaluate(False) edge case
        eval_parsed = parse_latex_fn(preprocessed, backend="lark")
        raw_expr = _unwrap_lark_result(eval_parsed, sympy_mod, lark_mod)

    eval_expr = raw_expr.doit()
    return raw_expr, eval_expr


def _base_domain_for_assumption(assumption: str, sympy_mod: Any) -> Any:
    if assumption == "positive":
        return sympy_mod.Interval.open(0, sympy_mod.oo)
    if assumption == "negative":
        return sympy_mod.Interval.open(-sympy_mod.oo, 0)
    if assumption == "nonnegative":
        return sympy_mod.Interval(0, sympy_mod.oo)
    if assumption == "nonzero":
        return sympy_mod.S.Reals - sympy_mod.FiniteSet(0)
    return sympy_mod.S.Reals


def _extract_variable_domain(
    raw_expr: Any,
    eval_expr: Any,
    sym: Any,
    base_domain: Any,
    sympy_mod: Any,
) -> tuple[Any, bool]:
    """Compute real domain of `raw_expr` / `eval_expr` w.r.t. `sym`, preserving removable singularities.

    Returns `(domain_set, is_decidable)`.
    """
    from sympy.calculus.util import continuous_domain

    dom = base_domain
    decidable = True

    # 1. Inspect the UNEVALUATED AST so cancelled denominators like `x/x` are never lost.
    for node in sympy_mod.preorder_traversal(raw_expr):
        if isinstance(node, sympy_mod.Pow):
            base_node, exp_node = node.args
            if sym not in base_node.free_symbols:
                continue
            try:
                exp_val = exp_node.doit()
                base_eval = base_node.doit()
            except Exception:
                decidable = False
                continue

            if exp_val.is_Number and exp_val < 0:
                zeros = sympy_mod.solveset(base_eval, sym, domain=sympy_mod.S.Reals)
                if isinstance(zeros, sympy_mod.ConditionSet):
                    decidable = False
                else:
                    dom = dom - zeros

            if exp_val.is_Rational and getattr(exp_val, "q", 1) % 2 == 0:
                ineq = (base_eval > 0) if exp_val < 0 else (base_eval >= 0)
                allowed = sympy_mod.solveset(ineq, sym, domain=sympy_mod.S.Reals)
                if isinstance(allowed, sympy_mod.ConditionSet):
                    decidable = False
                else:
                    dom = dom.intersect(allowed)

        elif isinstance(node, sympy_mod.log):
            arg_node = node.args[0]
            if sym not in arg_node.free_symbols:
                continue
            try:
                arg_eval = arg_node.doit()
                allowed = sympy_mod.solveset(arg_eval > 0, sym, domain=sympy_mod.S.Reals)
                if isinstance(allowed, sympy_mod.ConditionSet):
                    decidable = False
                else:
                    dom = dom.intersect(allowed)
            except Exception:
                decidable = False

    # 2. Also intersect with SymPy's `continuous_domain` on the evaluated expression
    #    to capture trig/other singularities (e.g. tan(x), sec(x)).
    if sym in eval_expr.free_symbols:
        try:
            cont = continuous_domain(eval_expr, sym, sympy_mod.S.Reals)
            if not isinstance(cont, sympy_mod.ConditionSet):
                dom = dom.intersect(cont)
        except Exception:
            # Keep AST-derived domain if continuous_domain does not support the expression
            pass

    return dom, decidable


def _apply_domain_constraints(
    constraints: list[str],
    ambient_domains: dict[str, Any],
    symbol_map: dict[str, Any],
    sympy_mod: Any,
    parse_latex_fn: Any,
    lark_mod: Any,
) -> None:
    """Parse explicit constraints (e.g. `x != 0`, `x > 0`, `x >= 1`) and narrow ambient domains."""
    for raw_constraint in constraints:
        validated = _validate_raw_latex(raw_constraint, "domain_constraint")
        match = _CONSTRAINT_SPLIT_RE.match(validated)
        if not match:
            raise ValueError(f"Unsupported domain constraint format: {raw_constraint!r}")

        lhs_raw = match.group("lhs").strip()
        op_raw = match.group("op").strip()
        rhs_raw = match.group("rhs").strip()

        _, lhs_expr = _parse_latex_pair(lhs_raw, sympy_mod, parse_latex_fn, lark_mod)
        _, rhs_expr = _parse_latex_pair(rhs_raw, sympy_mod, parse_latex_fn, lark_mod)

        # Ensure symbols in constraints use the same assumed Symbol instances
        for free_sym in lhs_expr.free_symbols | rhs_expr.free_symbols:
            if free_sym.name not in symbol_map:
                symbol_map[free_sym.name] = sympy_mod.Symbol(free_sym.name, real=True)
                ambient_domains[free_sym.name] = sympy_mod.S.Reals

        subst = {sympy_mod.Symbol(name): sym for name, sym in symbol_map.items()}
        lhs = lhs_expr.xreplace(subst)
        rhs = rhs_expr.xreplace(subst)
        involved = sorted(lhs.free_symbols | rhs.free_symbols, key=lambda s: s.name)
        if len(involved) != 1:
            raise ValueError(
                f"Domain constraint must involve exactly one variable: {raw_constraint!r}"
            )
        var = involved[0]

        if op_raw in ("!=", r"\neq", r"\ne", "≠"):
            excluded = sympy_mod.solveset(lhs - rhs, var, domain=sympy_mod.S.Reals)
            if isinstance(excluded, sympy_mod.ConditionSet):
                raise ValueError(f"Could not solve domain constraint: {raw_constraint!r}")
            ambient_domains[var.name] = ambient_domains[var.name] - excluded
        elif op_raw == ">":
            allowed = sympy_mod.solveset(lhs > rhs, var, domain=sympy_mod.S.Reals)
            ambient_domains[var.name] = ambient_domains[var.name].intersect(allowed)
        elif op_raw in (">=", r"\ge", r"\geq", "≥"):
            allowed = sympy_mod.solveset(lhs >= rhs, var, domain=sympy_mod.S.Reals)
            ambient_domains[var.name] = ambient_domains[var.name].intersect(allowed)
        elif op_raw == "<":
            allowed = sympy_mod.solveset(lhs < rhs, var, domain=sympy_mod.S.Reals)
            ambient_domains[var.name] = ambient_domains[var.name].intersect(allowed)
        elif op_raw in ("<=", r"\le", r"\leq", "≤"):
            allowed = sympy_mod.solveset(lhs <= rhs, var, domain=sympy_mod.S.Reals)
            ambient_domains[var.name] = ambient_domains[var.name].intersect(allowed)
        else:
            raise ValueError(f"Unsupported constraint operator: {op_raw!r}")


def _format_set_difference(var_name: str, diff_set: Any, sympy_mod: Any) -> list[str]:
    """Render a SymPy set difference into clean human-readable exclusions like `x = 0` or `x <= 0`."""
    if diff_set == sympy_mod.S.EmptySet:
        return []

    if isinstance(diff_set, sympy_mod.FiniteSet):
        items = list(diff_set)
        try:
            items.sort(key=lambda val: float(val.evalf()))
        except Exception:
            items.sort(key=str)
        return [f"{var_name} = {sympy_mod.sstr(val)}" for val in items]

    if isinstance(diff_set, sympy_mod.Interval):
        start, end = diff_set.start, diff_set.end
        if start == -sympy_mod.oo and end == sympy_mod.oo:
            return [f"{var_name} in R"]
        if start == -sympy_mod.oo:
            op = "<" if diff_set.right_open else "<="
            return [f"{var_name} {op} {sympy_mod.sstr(end)}"]
        if end == sympy_mod.oo:
            op = ">" if diff_set.left_open else ">="
            return [f"{var_name} {op} {sympy_mod.sstr(start)}"]
        lop = "<" if diff_set.left_open else "<="
        rop = "<" if diff_set.right_open else "<="
        return [f"{sympy_mod.sstr(start)} {lop} {var_name} {rop} {sympy_mod.sstr(end)}"]

    if isinstance(diff_set, sympy_mod.Union):
        pieces: list[str] = []
        for sub in diff_set.args:
            pieces.extend(_format_set_difference(var_name, sub, sympy_mod))
        return pieces

    return [f"{var_name} in {sympy_mod.sstr(diff_set)}"]


def _check_algebraic_equivalence(
    student_eval: Any,
    expected_eval: Any,
    symbols_list: list[Any],
    sympy_mod: Any,
) -> tuple[bool | None, str]:
    """Return `(equivalent_bool_or_none, reason)` using exact symbolic checks + numerical refutation."""
    diff = student_eval - expected_eval
    if diff == 0:
        return True, "Exact symbolic equality."

    try:
        expanded = sympy_mod.expand(diff)
        if expanded == 0:
            return True, "Algebraically equivalent after expansion."
    except Exception:
        expanded = diff

    try:
        canceled = sympy_mod.cancel(expanded)
        if canceled == 0:
            return True, "Algebraically equivalent after rational cancellation."
    except Exception:
        canceled = expanded

    try:
        simplified = sympy_mod.simplify(canceled)
        if simplified == 0:
            return True, "Algebraically equivalent after symbolic simplification."
    except Exception:
        simplified = canceled

    if simplified.is_Number:
        return (bool(simplified == 0), "Non-zero constant difference.")

    # Rational/polynomial expressions over free symbols are decidable via `cancel`
    if symbols_list:
        try:
            poly_diff = sympy_mod.Poly(sympy_mod.together(simplified).as_numer_denom()[0], *symbols_list)
            if not poly_diff.is_zero:
                return False, f"Expressions differ algebraically (difference simplifies to {simplified})."
        except Exception:
            pass

    # Numerical counterexample check on deterministic real probe points
    probe_values = [0.37, 1.41, 2.73, 4.19, -1.63]
    valid_samples = 0
    for idx in range(len(probe_values)):
        subs_map = {
            sym: probe_values[(idx + s_idx) % len(probe_values)]
            for s_idx, sym in enumerate(symbols_list)
        }
        try:
            val = complex(simplified.evalf(subs=subs_map))
            if not (val != val):  # not NaN
                valid_samples += 1
                if abs(val) > 1e-5:
                    return False, f"Expressions differ algebraically (counterexample found; diff={simplified})."
        except Exception:
            continue

    if valid_samples == 0 and not symbols_list:
        try:
            val = complex(simplified.evalf())
            if abs(val) > 1e-5:
                return False, f"Expressions differ numerically (diff={simplified})."
        except Exception:
            pass

    # Could neither prove 0 symbolically nor refute numerically -> honest indeterminato
    return None, f"Could not prove or refute symbolic equivalence conclusively (residual: {simplified})."


def _evaluate_in_subprocess(payload: dict[str, Any], conn: Any) -> None:
    """Child-process entry point executed inside a spawned isolated interpreter."""
    try:
        import lark
        import sympy
        from sympy.parsing.latex import parse_latex
    except Exception as exc:
        conn.send(
            {
                "verdict": "indeterminato",
                "equivalent_algebraically": None,
                "domain_matches": None,
                "missing_domain_exclusions": [],
                "extra_domain_exclusions": [],
                "normalized_student": None,
                "normalized_expected": None,
                "diagnostic": f"Oracle runtime import error: {exc}",
            }
        )
        return

    # Signal parent that SymPy bootstrap finished so the strict compute timeout begins now.
    conn.send({"__ready__": True})

    try:
        student_latex = _validate_raw_latex(payload["student_latex"], "student_latex")
        expected_latex = _validate_raw_latex(payload["expected_latex"], "expected_latex")
    except Exception as exc:
        conn.send(
            {
                "verdict": "indeterminato",
                "equivalent_algebraically": None,
                "domain_matches": None,
                "missing_domain_exclusions": [],
                "extra_domain_exclusions": [],
                "normalized_student": None,
                "normalized_expected": None,
                "diagnostic": f"Invalid LaTeX input: {exc}",
            }
        )
        return

    try:
        raw_student, eval_student = _parse_latex_pair(student_latex, sympy, parse_latex, lark)
    except Exception as exc:
        conn.send(
            {
                "verdict": "indeterminato",
                "equivalent_algebraically": None,
                "domain_matches": None,
                "missing_domain_exclusions": [],
                "extra_domain_exclusions": [],
                "normalized_student": None,
                "normalized_expected": None,
                "diagnostic": f"Could not parse student_latex: {exc}",
            }
        )
        return

    try:
        raw_expected, eval_expected = _parse_latex_pair(expected_latex, sympy, parse_latex, lark)
    except Exception as exc:
        conn.send(
            {
                "verdict": "indeterminato",
                "equivalent_algebraically": None,
                "domain_matches": None,
                "missing_domain_exclusions": [],
                "extra_domain_exclusions": [],
                "normalized_student": sympy.sstr(raw_student),
                "normalized_expected": None,
                "diagnostic": f"Could not parse expected_latex: {exc}",
            }
        )
        return

    try:
        variables_cfg: dict[str, str] = payload.get("variables") or {}
        all_free_names = sorted(
            {s.name for s in raw_student.free_symbols}
            | {s.name for s in raw_expected.free_symbols}
            | {s.name for s in eval_student.free_symbols}
            | {s.name for s in eval_expected.free_symbols}
            | set(variables_cfg.keys())
        )

        symbol_map: dict[str, Any] = {}
        ambient_domains: dict[str, Any] = {}
        for name in all_free_names:
            assumption = variables_cfg.get(name, "real")
            symbol_map[name] = sympy.Symbol(name, **_assumption_kwargs(assumption))
            ambient_domains[name] = _base_domain_for_assumption(assumption, sympy)

        plain_to_assumed = {sympy.Symbol(name): sym for name, sym in symbol_map.items()}
        with sympy.evaluate(False):
            raw_student_a = raw_student.xreplace(plain_to_assumed)
            raw_expected_a = raw_expected.xreplace(plain_to_assumed)
        eval_student_a = eval_student.xreplace(plain_to_assumed)
        eval_expected_a = eval_expected.xreplace(plain_to_assumed)

        # Apply explicit domain constraints (e.g. `x != 0`, `x > 0`)
        domain_constraints: list[str] = payload.get("domain_constraints") or []
        if domain_constraints:
            _apply_domain_constraints(
                domain_constraints,
                ambient_domains,
                symbol_map,
                sympy,
                parse_latex,
                lark,
            )

        norm_student = sympy.sstr(eval_student_a)
        norm_expected = sympy.sstr(eval_expected_a)

        symbols_list = [symbol_map[name] for name in sorted(symbol_map.keys())]
        equiv, equiv_reason = _check_algebraic_equivalence(
            eval_student_a, eval_expected_a, symbols_list, sympy
        )

        check_domain = bool(payload.get("check_domain", True))
        domain_matches: bool | None = None
        missing_exclusions: list[str] = []
        extra_exclusions: list[str] = []
        domain_decidable = True

        if check_domain:
            real_var_names = [
                name
                for name in sorted(symbol_map.keys())
                if variables_cfg.get(name, "real") != "complex"
            ]
            if not real_var_names:
                domain_matches = True
            else:
                for var_name in real_var_names:
                    sym = symbol_map[var_name]
                    base_dom = ambient_domains[var_name]
                    dom_s, dec_s = _extract_variable_domain(
                        raw_student_a, eval_student_a, sym, base_dom, sympy
                    )
                    dom_e, dec_e = _extract_variable_domain(
                        raw_expected_a, eval_expected_a, sym, base_dom, sympy
                    )
                    if not (dec_s and dec_e):
                        domain_decidable = False

                    eff_s = dom_s.intersect(base_dom)
                    eff_e = dom_e.intersect(base_dom)

                    # Points where expected/ambient is defined but student is undefined -> missing exclusion
                    missing_set = eff_e - eff_s
                    # Points where student/ambient is defined but expected is undefined -> extra exclusion
                    extra_set = eff_s - eff_e

                    missing_exclusions.extend(_format_set_difference(var_name, missing_set, sympy))
                    extra_exclusions.extend(_format_set_difference(var_name, extra_set, sympy))

                if missing_exclusions or extra_exclusions:
                    domain_matches = False
                elif domain_decidable:
                    domain_matches = True
                else:
                    domain_matches = None

        if equiv is None:
            verdict = "indeterminato"
            diagnostic = equiv_reason
        elif equiv is False:
            verdict = "errato"
            diagnostic = equiv_reason
        else:
            if not check_domain:
                verdict = "corretto"
                diagnostic = f"{equiv_reason} Domain check skipped."
            elif domain_matches is True:
                verdict = "corretto"
                diagnostic = f"{equiv_reason} Mathematical domains match."
            elif domain_matches is False:
                verdict = "errato"
                parts: list[str] = ["Algebraically equivalent, but mathematical domains do not match."]
                if missing_exclusions:
                    parts.append(f"Missing domain exclusions: {', '.join(missing_exclusions)}.")
                if extra_exclusions:
                    parts.append(f"Extra domain exclusions: {', '.join(extra_exclusions)}.")
                diagnostic = " ".join(parts)
            else:
                verdict = "indeterminato"
                diagnostic = "Algebraically equivalent, but domain equality could not be decided conclusively."

        conn.send(
            {
                "verdict": verdict,
                "equivalent_algebraically": equiv,
                "domain_matches": domain_matches,
                "missing_domain_exclusions": missing_exclusions,
                "extra_domain_exclusions": extra_exclusions,
                "normalized_student": norm_student,
                "normalized_expected": norm_expected,
                "diagnostic": diagnostic,
            }
        )
    except Exception as exc:
        conn.send(
            {
                "verdict": "indeterminato",
                "equivalent_algebraically": None,
                "domain_matches": None,
                "missing_domain_exclusions": [],
                "extra_domain_exclusions": [],
                "normalized_student": None,
                "normalized_expected": None,
                "diagnostic": f"Symbolic verification could not complete: {exc}",
            }
        )


def verify_math(request: MathVerifyRequest) -> MathVerifyResponse:
    """Execute symbolic + domain verification in an isolated spawned child process with hard timeout kill."""
    # Pre-validate quickly in parent before paying spawn overhead
    try:
        _validate_raw_latex(request.student_latex, "student_latex")
        _validate_raw_latex(request.expected_latex, "expected_latex")
    except ValueError as exc:
        return MathVerifyResponse(
            verdict="indeterminato",
            equivalent_algebraically=None,
            domain_matches=None,
            missing_domain_exclusions=[],
            extra_domain_exclusions=[],
            normalized_student=None,
            normalized_expected=None,
            diagnostic=f"Rejected unsafe or invalid input: {exc}",
        )

    ctx = mp.get_context("spawn")
    parent_conn, child_conn = ctx.Pipe(duplex=False)
    payload = request.model_dump()
    proc = ctx.Process(
        target=_evaluate_in_subprocess,
        args=(payload, child_conn),
        daemon=True,
    )

    proc.start()
    child_conn.close()

    bootstrap_timeout = min(max(request.timeout_seconds + 8.0, 10.0), 15.0)
    try:
        # Phase 1: wait for spawned Python interpreter to finish importing SymPy.
        if not parent_conn.poll(bootstrap_timeout):
            _hard_kill(proc)
            return MathVerifyResponse(
                verdict="indeterminato",
                diagnostic=(
                    f"Sandboxed SymPy worker timed out during startup (>{bootstrap_timeout:.1f}s)."
                ),
            )

        first_msg = parent_conn.recv()
        if isinstance(first_msg, dict) and first_msg.get("__ready__") is True:
            # Phase 2: strict hard compute timeout on the untrusted symbolic evaluation.
            if not parent_conn.poll(request.timeout_seconds):
                _hard_kill(proc)
                return MathVerifyResponse(
                    verdict="indeterminato",
                    diagnostic=(
                        f"Symbolic verification exceeded hard timeout of "
                        f"{request.timeout_seconds:.2f}s and was terminated."
                    ),
                )
            result_data = parent_conn.recv()
        else:
            result_data = first_msg

        proc.join(timeout=1.0)
        if proc.is_alive():
            _hard_kill(proc)

        return MathVerifyResponse.model_validate(result_data)
    except EOFError:
        _hard_kill(proc)
        return MathVerifyResponse(
            verdict="indeterminato",
            diagnostic="Sandboxed SymPy worker exited unexpectedly before returning a result.",
        )
    finally:
        parent_conn.close()
        if proc.is_alive():
            _hard_kill(proc)


def _hard_kill(proc: Any) -> None:
    """Terminate and forcibly kill a child process, reaping it cleanly."""
    try:
        if proc.is_alive():
            proc.terminate()
            proc.join(timeout=0.3)
        if proc.is_alive():
            proc.kill()
            proc.join(timeout=1.0)
    except Exception:
        pass
