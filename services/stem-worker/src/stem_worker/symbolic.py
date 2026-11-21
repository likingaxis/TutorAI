"""Symbolic normalization for searchable STEM indexing.

Mirrors `@tutorai/contracts` (`packages/contracts/src/symbolic.ts`) byte-for-byte
so passages indexed by Python `stem-worker` and search queries normalized by the
TypeScript API produce identical alphanumeric-safe tokens for PostgreSQL FTS /
`pg_trgm` hybrid retrieval — ensuring `C(a) < C(b)` and `C(a) > C(b)` never collide.
"""

from __future__ import annotations

import re

# Ordered longest-first inside each group so multi-character sequences and
# longer LaTeX commands always win over shorter prefixes (e.g. `\left` never
# matches `\le`, `\infty` never matches `\in`, `<=` never splits into `<` `=`).
_SYMBOL_RULES: list[tuple[str, str]] = [
    # LaTeX commands
    (r"\\Longleftrightarrow(?![a-zA-Z])", "SYM_IFF"),
    (r"\\Leftrightarrow(?![a-zA-Z])", "SYM_IFF"),
    (r"\\leftrightarrow(?![a-zA-Z])", "SYM_IFF"),
    (r"\\iff(?![a-zA-Z])", "SYM_IFF"),
    (r"\\Longrightarrow(?![a-zA-Z])", "SYM_IMPLIES"),
    (r"\\Rightarrow(?![a-zA-Z])", "SYM_IMPLIES"),
    (r"\\implies(?![a-zA-Z])", "SYM_IMPLIES"),
    (r"\\Longleftarrow(?![a-zA-Z])", "SYM_IMPLIED_BY"),
    (r"\\leftarrow(?![a-zA-Z])", "SYM_ASSIGN"),
    (r"\\gets(?![a-zA-Z])", "SYM_ASSIGN"),
    (r"\\rightarrow(?![a-zA-Z])", "SYM_ARROW"),
    (r"\\mapsto(?![a-zA-Z])", "SYM_ARROW"),
    (r"\\to(?![a-zA-Z])", "SYM_ARROW"),
    (r"\\parallel(?![a-zA-Z])", "SYM_PARALLEL"),
    (r"\\\|", "SYM_PARALLEL"),
    (r"\\leq(?![a-zA-Z])", "SYM_LE"),
    (r"\\le(?![a-zA-Z])", "SYM_LE"),
    (r"\\geq(?![a-zA-Z])", "SYM_GE"),
    (r"\\ge(?![a-zA-Z])", "SYM_GE"),
    (r"\\neq(?![a-zA-Z])", "SYM_NEQ"),
    (r"\\ne(?![a-zA-Z])", "SYM_NEQ"),
    (r"\\equiv(?![a-zA-Z])", "SYM_EQUIV"),
    (r"\\approx(?![a-zA-Z])", "SYM_APPROX"),
    (r"\\notin(?![a-zA-Z])", "SYM_NOT_IN"),
    (r"\\in(?![a-zA-Z])", "SYM_IN"),
    (r"\\subseteq(?![a-zA-Z])", "SYM_SUBSETEQ"),
    (r"\\subset(?![a-zA-Z])", "SYM_SUBSET"),
    (r"\\supseteq(?![a-zA-Z])", "SYM_SUPSETEQ"),
    (r"\\supset(?![a-zA-Z])", "SYM_SUPERSET"),
    (r"\\forall(?![a-zA-Z])", "SYM_FORALL"),
    (r"\\exists(?![a-zA-Z])", "SYM_EXISTS"),
    (r"\\land(?![a-zA-Z])", "SYM_AND"),
    (r"\\wedge(?![a-zA-Z])", "SYM_AND"),
    (r"\\lor(?![a-zA-Z])", "SYM_OR"),
    (r"\\vee(?![a-zA-Z])", "SYM_OR"),
    (r"\\lnot(?![a-zA-Z])", "SYM_NOT"),
    (r"\\neg(?![a-zA-Z])", "SYM_NOT"),
    (r"\\cup(?![a-zA-Z])", "SYM_UNION"),
    (r"\\cap(?![a-zA-Z])", "SYM_INTERSECT"),
    (r"\\times(?![a-zA-Z])", "SYM_MUL"),
    (r"\\cdot(?![a-zA-Z])", "SYM_MUL"),
    (r"\\div(?![a-zA-Z])", "SYM_DIV"),
    (r"\\pm(?![a-zA-Z])", "SYM_PM"),
    (r"\\infty(?![a-zA-Z])", "SYM_INF"),
    (r"\\sum(?![a-zA-Z])", "SYM_SUM"),
    (r"\\prod(?![a-zA-Z])", "SYM_PROD"),
    (r"\\int(?![a-zA-Z])", "SYM_INT"),
    (r"\\sqrt(?![a-zA-Z])", "SYM_SQRT"),
    (r"\\partial(?![a-zA-Z])", "SYM_PARTIAL"),
    (r"\\nabla(?![a-zA-Z])", "SYM_NABLA"),
    # Multi-character ASCII operators
    (r"<=>", "SYM_IFF"),
    (r"=>", "SYM_IMPLIES"),
    (r"->", "SYM_ARROW"),
    (r"<-", "SYM_ASSIGN"),
    (r":=", "SYM_ASSIGN"),
    (r"<=", "SYM_LE"),
    (r">=", "SYM_GE"),
    (r"!=", "SYM_NEQ"),
    (r"<>", "SYM_NEQ"),
    (r"==", "SYM_EQ"),
    (r"\|\|", "SYM_PARALLEL"),
    (r"&&", "SYM_AND"),
    (r"\*\*", "SYM_POW"),
    # Unicode mathematical symbols
    (r"⇔", "SYM_IFF"),
    (r"⇒", "SYM_IMPLIES"),
    (r"→", "SYM_ARROW"),
    (r"↦", "SYM_ARROW"),
    (r"←", "SYM_ASSIGN"),
    (r"≔", "SYM_ASSIGN"),
    (r"≤", "SYM_LE"),
    (r"≥", "SYM_GE"),
    (r"≠", "SYM_NEQ"),
    (r"≡", "SYM_EQUIV"),
    (r"≈", "SYM_APPROX"),
    (r"∥", "SYM_PARALLEL"),
    (r"∉", "SYM_NOT_IN"),
    (r"∈", "SYM_IN"),
    (r"⊆", "SYM_SUBSETEQ"),
    (r"⊂", "SYM_SUBSET"),
    (r"⊇", "SYM_SUPSETEQ"),
    (r"⊃", "SYM_SUPERSET"),
    (r"∀", "SYM_FORALL"),
    (r"∃", "SYM_EXISTS"),
    (r"∧", "SYM_AND"),
    (r"∨", "SYM_OR"),
    (r"¬", "SYM_NOT"),
    (r"∪", "SYM_UNION"),
    (r"∩", "SYM_INTERSECT"),
    (r"×", "SYM_MUL"),
    (r"·", "SYM_MUL"),
    (r"÷", "SYM_DIV"),
    (r"±", "SYM_PM"),
    (r"∞", "SYM_INF"),
    (r"∑", "SYM_SUM"),
    (r"∏", "SYM_PROD"),
    (r"∫", "SYM_INT"),
    (r"√", "SYM_SQRT"),
    (r"∂", "SYM_PARTIAL"),
    (r"∇", "SYM_NABLA"),
    (r"−", "SYM_MINUS"),
    # Single-character ASCII operators
    (r"<", "SYM_LT"),
    (r">", "SYM_GT"),
    (r"=", "SYM_EQ"),
    (r"\+", "SYM_PLUS"),
    (r"-", "SYM_MINUS"),
    (r"\*", "SYM_MUL"),
    (r"/", "SYM_DIV"),
    (r"\^", "SYM_POW"),
]

_TOKEN_LOOKUP: dict[str, str] = {}
_PATTERN_PARTS: list[str] = []
for _idx, (_regex, _token) in enumerate(_SYMBOL_RULES):
    _group = f"G{_idx}"
    _TOKEN_LOOKUP[_group] = _token
    _PATTERN_PARTS.append(f"(?P<{_group}>{_regex})")

_COMPILED_SYMBOLS = re.compile("|".join(_PATTERN_PARTS))
_FORMATTING_LATEX_RE = re.compile(
    r"\\(?:left|right|displaystyle|textstyle|scriptstyle|bigl|bigr|Bigl|Bigr|quad|qquad)(?![a-zA-Z])"
)
_WRAPPER_LATEX_RE = re.compile(
    r"\\(?:text|mathrm|mathbf|mathit|mathsf|mathcal|operatorname)\{([^{}]*)\}"
)
_BRACED_SUBSCRIPT_RE = re.compile(r"([A-Za-z0-9])_\{([A-Za-z0-9]+)\}")
_SIMPLE_FRAC_RE = re.compile(r"\\frac\{([^{}]+)\}\{([^{}]+)\}")
_REMAINING_LATEX_CMD_RE = re.compile(r"\\([A-Za-z]+)")
_NON_ALNUM_RE = re.compile(r"[^A-Za-z0-9_\u00C0-\u024F]+")
_WHITESPACE_RE = re.compile(r"\s+")
_SYM_TOKEN_RE = re.compile(r"\bSYM_[A-Z_]+\b")


def normalize_math_symbols(text: str) -> str:
    """Convert mathematical expressions and mixed STEM prose into explicit searchable tokens.

    Examples:
    - `normalize_math_symbols("C(a) < C(b)")` -> `"C a SYM_LT C b"`
    - `normalize_math_symbols("C(a) > C(b)")` -> `"C a SYM_GT C b"`
    - `normalize_math_symbols("C_j \\\\leftarrow \\\\max(C_j, t_m) + 1")`
      -> `"C_j SYM_ASSIGN max C_j t_m SYM_PLUS 1"`
    """
    if not text:
        return ""

    # 1. Strip display-only LaTeX wrappers while keeping inner text & subscripts intact.
    prepared = _FORMATTING_LATEX_RE.sub(" ", text)
    prepared = _WRAPPER_LATEX_RE.sub(r" \1 ", prepared)
    prepared = _BRACED_SUBSCRIPT_RE.sub(r"\1_\2", prepared)
    prepared = _SIMPLE_FRAC_RE.sub(r" \1 / \2 ", prepared)

    # 2. Single-pass non-overlapping symbol replacement into explicit SYM_* tokens.
    def _replace(match: re.Match[str]) -> str:
        group_name = match.lastgroup
        if group_name is None:
            return " "
        return f" {_TOKEN_LOOKUP[group_name]} "

    prepared = _COMPILED_SYMBOLS.sub(_replace, prepared)

    # 3. Strip leading backslashes on remaining LaTeX function names (\max -> max, \sin -> sin).
    prepared = _REMAINING_LATEX_CMD_RE.sub(r" \1 ", prepared)

    # 4. Replace remaining non-alphanumeric punctuation (except underscores) with spaces.
    prepared = _NON_ALNUM_RE.sub(" ", prepared)
    return _WHITESPACE_RE.sub(" ", prepared).strip()


def extract_symbolic_operator_tokens(text: str) -> list[str]:
    """Extract the ordered list of `SYM_*` operator tokens from raw or normalized text."""
    normalized = text if "SYM_" in text else normalize_math_symbols(text)
    return _SYM_TOKEN_RE.findall(normalized)


def has_symbolic_operators(text: str) -> bool:
    """Return True if the input contains at least one mathematical operator/relation token."""
    return bool(extract_symbolic_operator_tokens(text))
