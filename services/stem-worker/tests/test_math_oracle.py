"""Tests for the sandboxed SymPy math oracle (`math_oracle.py`)."""

from __future__ import annotations

import time

from stem_worker.math_oracle import verify_math
from stem_worker.models import MathVerifyRequest


def test_algebraic_equivalence_polynomial_identity() -> None:
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"(x - 1)(x + 1)",
            expected_latex=r"x^2 - 1",
            variables={"x": "real"},
        )
    )
    assert res.verdict == "corretto"
    assert res.equivalent_algebraically is True
    assert res.domain_matches is True
    assert res.missing_domain_exclusions == []
    assert res.extra_domain_exclusions == []


def test_domain_mismatch_x_over_x_vs_1_without_constraint() -> None:
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"x / x",
            expected_latex=r"1",
            variables={"x": "real"},
            domain_constraints=[],
            check_domain=True,
        )
    )
    assert res.verdict == "errato"
    assert res.equivalent_algebraically is True
    assert res.domain_matches is False
    assert res.missing_domain_exclusions == ["x = 0"]


def test_domain_match_x_over_x_vs_1_with_explicit_constraint() -> None:
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"x / x",
            expected_latex=r"1",
            variables={"x": "real"},
            domain_constraints=["x != 0"],
            check_domain=True,
        )
    )
    assert res.verdict == "corretto"
    assert res.equivalent_algebraically is True
    assert res.domain_matches is True
    assert res.missing_domain_exclusions == []
    assert res.extra_domain_exclusions == []


def test_removable_singularity_rational_fraction_and_constraint() -> None:
    without_constraint = verify_math(
        MathVerifyRequest(
            student_latex=r"\frac{x^2 - 1}{x - 1}",
            expected_latex=r"x + 1",
            variables={"x": "real"},
        )
    )
    assert without_constraint.verdict == "errato"
    assert without_constraint.equivalent_algebraically is True
    assert without_constraint.domain_matches is False
    assert without_constraint.missing_domain_exclusions == ["x = 1"]

    with_constraint = verify_math(
        MathVerifyRequest(
            student_latex=r"\frac{x^2 - 1}{x - 1}",
            expected_latex=r"x + 1",
            variables={"x": "real"},
            domain_constraints=["x != 1"],
        )
    )
    assert with_constraint.verdict == "corretto"
    assert with_constraint.domain_matches is True


def test_inequivalent_expressions_return_errato() -> None:
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"x^2 + 1",
            expected_latex=r"x^2 - 1",
            variables={"x": "real"},
        )
    )
    assert res.verdict == "errato"
    assert res.equivalent_algebraically is False


def test_malformed_latex_and_unsafe_dunder_return_indeterminato() -> None:
    malformed = verify_math(
        MathVerifyRequest(
            student_latex=r"\frac{1}{",
            expected_latex=r"1",
        )
    )
    assert malformed.verdict == "indeterminato"

    unsafe = verify_math(
        MathVerifyRequest(
            student_latex=r"__import__('os').system('echo hacked')",
            expected_latex=r"1",
        )
    )
    assert unsafe.verdict == "indeterminato"
    assert "disallowed" in unsafe.diagnostic.lower() or "rejected" in unsafe.diagnostic.lower()


def test_log_and_sqrt_domain_checks() -> None:
    # ln(x^2) is defined on R \ {0}, while 2*ln(x) is defined only on x > 0
    log_mismatch = verify_math(
        MathVerifyRequest(
            student_latex=r"\ln(x^2)",
            expected_latex=r"2 \ln(x)",
            variables={"x": "real"},
        )
    )
    assert log_mismatch.verdict == "errato"
    assert log_mismatch.domain_matches is False

    log_with_positive = verify_math(
        MathVerifyRequest(
            student_latex=r"\ln(x^2)",
            expected_latex=r"2 \ln(x)",
            variables={"x": "positive"},
        )
    )
    assert log_with_positive.verdict == "corretto"
    assert log_with_positive.domain_matches is True

    # sqrt(x^2) != x over reals (equals |x|), but equals x over positive reals
    sqrt_real = verify_math(
        MathVerifyRequest(
            student_latex=r"\sqrt{x^2}",
            expected_latex=r"x",
            variables={"x": "real"},
        )
    )
    assert sqrt_real.verdict == "errato"

    sqrt_pos = verify_math(
        MathVerifyRequest(
            student_latex=r"\sqrt{x^2}",
            expected_latex=r"x",
            variables={"x": "positive"},
        )
    )
    assert sqrt_pos.verdict == "corretto"


def test_skip_domain_check_when_disabled() -> None:
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"x / x",
            expected_latex=r"1",
            check_domain=False,
        )
    )
    assert res.verdict == "corretto"
    assert res.equivalent_algebraically is True
    assert res.domain_matches is None


def test_pathological_power_tower_killed_by_hard_timeout() -> None:
    t0 = time.perf_counter()
    res = verify_math(
        MathVerifyRequest(
            student_latex=r"9^{9^{9}}",
            expected_latex=r"1",
            timeout_seconds=0.4,
        )
    )
    elapsed = time.perf_counter() - t0
    assert res.verdict == "indeterminato"
    assert "timeout" in res.diagnostic.lower()
    # Must terminate promptly after subprocess bootstrap + 0.4s compute timeout (never hang)
    assert elapsed < 10.0
