"""Unit tests for symbolic math normalization (`symbolic.py`) — parity with @tutorai/contracts."""

from stem_worker.symbolic import (
    extract_symbolic_operator_tokens,
    has_symbolic_operators,
    normalize_math_symbols,
)


def test_distinguishes_opposite_inequalities() -> None:
    lt_tokens = normalize_math_symbols("C(a) < C(b)")
    gt_tokens = normalize_math_symbols("C(a) > C(b)")

    assert lt_tokens == "C a SYM_LT C b"
    assert gt_tokens == "C a SYM_GT C b"
    assert lt_tokens != gt_tokens


def test_whitespace_and_dollar_delimiters_normalize_consistently() -> None:
    assert normalize_math_symbols("$C(a)<C(b)$") == "C a SYM_LT C b"
    assert normalize_math_symbols("$$x^2 - 1$$") == "x SYM_POW 2 SYM_MINUS 1"
    assert normalize_math_symbols(r"\frac{x}{x}") == "x SYM_DIV x"


def test_lamport_assignment_and_concurrency_operators() -> None:
    lamport = normalize_math_symbols(r"C_j \leftarrow \max(C_j, t_m) + 1")
    assert lamport == "C_j SYM_ASSIGN max C_j t_m SYM_PLUS 1"

    braced = normalize_math_symbols(r"C_{j} \leftarrow \max(C_{j}, t_{m}) + 1")
    assert braced == lamport

    concurrent = normalize_math_symbols(r"a \parallel b \iff a || b")
    assert concurrent == "a SYM_PARALLEL b SYM_IFF a SYM_PARALLEL b"


def test_compound_operators_and_latex_boundary_safety() -> None:
    expr = normalize_math_symbols(
        r"\left(x \le \infty\right) \implies x \neq 0 \land x \notin S \land y \in S"
    )
    assert expr == "x SYM_LE SYM_INF SYM_IMPLIES x SYM_NEQ 0 SYM_AND x SYM_NOT_IN S SYM_AND y SYM_IN S"
    assert "SYM_LEft" not in expr
    assert "SYM_INfty" not in expr


def test_relational_quantifier_and_helper_functions() -> None:
    tokens = normalize_math_symbols(
        r"\forall x \in A, \exists y \subset B : x >= y -> x := y + 1 - 2 * 3 / 4"
    )
    for expected in (
        "SYM_FORALL",
        "SYM_IN",
        "SYM_EXISTS",
        "SYM_SUBSET",
        "SYM_GE",
        "SYM_ARROW",
        "SYM_ASSIGN",
        "SYM_PLUS",
        "SYM_MINUS",
        "SYM_MUL",
        "SYM_DIV",
    ):
        assert expected in tokens

    assert extract_symbolic_operator_tokens("C(a) < C(b)") == ["SYM_LT"]
    assert has_symbolic_operators("C(a) < C(b)") is True
    assert has_symbolic_operators("plain prose without operators") is False
