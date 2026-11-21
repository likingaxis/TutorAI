/**
 * Dedicated symbolic normalizer for PostgreSQL FTS / pg_trgm hybrid retrieval.
 *
 * Converts mathematical operators, relations, arrows, and LaTeX commands into
 * explicit alphanumeric-safe tokens (SYM_*) so PostgreSQL FTS and pg_trgm NEVER
 * discard punctuation or conflate `C(a) < C(b)` with `C(a) > C(b)`.
 */

interface SymbolRule {
  pattern: string;
  token: string;
}

/**
 * Ordered longest-first inside each group so multi-character sequences and
 * longer LaTeX commands always win over shorter prefixes.
 */
const LATEX_COMMAND_RULES: readonly SymbolRule[] = [
  { pattern: '\\\\Longleftrightarrow(?![a-zA-Z])', token: 'SYM_IFF' },
  { pattern: '\\\\leftrightarrow(?![a-zA-Z])', token: 'SYM_IFF' },
  { pattern: '\\\\iff(?![a-zA-Z])', token: 'SYM_IFF' },
  { pattern: '\\\\Longrightarrow(?![a-zA-Z])', token: 'SYM_IMPLIES' },
  { pattern: '\\\\implies(?![a-zA-Z])', token: 'SYM_IMPLIES' },
  { pattern: '\\\\Longleftarrow(?![a-zA-Z])', token: 'SYM_IMPLIED_BY' },
  { pattern: '\\\\leftarrow(?![a-zA-Z])', token: 'SYM_ASSIGN' },
  { pattern: '\\\\gets(?![a-zA-Z])', token: 'SYM_ASSIGN' },
  { pattern: '\\\\rightarrow(?![a-zA-Z])', token: 'SYM_ARROW' },
  { pattern: '\\\\mapsto(?![a-zA-Z])', token: 'SYM_ARROW' },
  { pattern: '\\\\to(?![a-zA-Z])', token: 'SYM_ARROW' },
  { pattern: '\\\\parallel(?![a-zA-Z])', token: 'SYM_PARALLEL' },
  { pattern: '\\\\\\|', token: 'SYM_PARALLEL' },
  { pattern: '\\\\leq(?![a-zA-Z])', token: 'SYM_LE' },
  { pattern: '\\\\le(?![a-zA-Z])', token: 'SYM_LE' },
  { pattern: '\\\\geq(?![a-zA-Z])', token: 'SYM_GE' },
  { pattern: '\\\\ge(?![a-zA-Z])', token: 'SYM_GE' },
  { pattern: '\\\\neq(?![a-zA-Z])', token: 'SYM_NEQ' },
  { pattern: '\\\\ne(?![a-zA-Z])', token: 'SYM_NEQ' },
  { pattern: '\\\\equiv(?![a-zA-Z])', token: 'SYM_EQUIV' },
  { pattern: '\\\\approx(?![a-zA-Z])', token: 'SYM_APPROX' },
  { pattern: '\\\\notin(?![a-zA-Z])', token: 'SYM_NOT_IN' },
  { pattern: '\\\\in(?![a-zA-Z])', token: 'SYM_IN' },
  { pattern: '\\\\subseteq(?![a-zA-Z])', token: 'SYM_SUBSETEQ' },
  { pattern: '\\\\subset(?![a-zA-Z])', token: 'SYM_SUBSET' },
  { pattern: '\\\\supseteq(?![a-zA-Z])', token: 'SYM_SUPSETEQ' },
  { pattern: '\\\\supset(?![a-zA-Z])', token: 'SYM_SUPERSET' },
  { pattern: '\\\\forall(?![a-zA-Z])', token: 'SYM_FORALL' },
  { pattern: '\\\\exists(?![a-zA-Z])', token: 'SYM_EXISTS' },
  { pattern: '\\\\land(?![a-zA-Z])', token: 'SYM_AND' },
  { pattern: '\\\\wedge(?![a-zA-Z])', token: 'SYM_AND' },
  { pattern: '\\\\lor(?![a-zA-Z])', token: 'SYM_OR' },
  { pattern: '\\\\vee(?![a-zA-Z])', token: 'SYM_OR' },
  { pattern: '\\\\lnot(?![a-zA-Z])', token: 'SYM_NOT' },
  { pattern: '\\\\neg(?![a-zA-Z])', token: 'SYM_NOT' },
  { pattern: '\\\\cup(?![a-zA-Z])', token: 'SYM_UNION' },
  { pattern: '\\\\cap(?![a-zA-Z])', token: 'SYM_INTERSECT' },
  { pattern: '\\\\times(?![a-zA-Z])', token: 'SYM_MUL' },
  { pattern: '\\\\cdot(?![a-zA-Z])', token: 'SYM_MUL' },
  { pattern: '\\\\div(?![a-zA-Z])', token: 'SYM_DIV' },
  { pattern: '\\\\pm(?![a-zA-Z])', token: 'SYM_PM' },
  { pattern: '\\\\infty(?![a-zA-Z])', token: 'SYM_INF' },
  { pattern: '\\\\sum(?![a-zA-Z])', token: 'SYM_SUM' },
  { pattern: '\\\\prod(?![a-zA-Z])', token: 'SYM_PROD' },
  { pattern: '\\\\int(?![a-zA-Z])', token: 'SYM_INT' },
  { pattern: '\\\\sqrt(?![a-zA-Z])', token: 'SYM_SQRT' },
  { pattern: '\\\\partial(?![a-zA-Z])', token: 'SYM_PARTIAL' },
  { pattern: '\\\\nabla(?![a-zA-Z])', token: 'SYM_NABLA' },
];

const OPERATOR_RULES: readonly SymbolRule[] = [
  // Multi-character ASCII operators
  { pattern: '<=>', token: 'SYM_IFF' },
  { pattern: '=>', token: 'SYM_IMPLIES' },
  { pattern: '->', token: 'SYM_ARROW' },
  { pattern: '<-', token: 'SYM_ASSIGN' },
  { pattern: ':=', token: 'SYM_ASSIGN' },
  { pattern: '<=', token: 'SYM_LE' },
  { pattern: '>=', token: 'SYM_GE' },
  { pattern: '!=', token: 'SYM_NEQ' },
  { pattern: '<>', token: 'SYM_NEQ' },
  { pattern: '==', token: 'SYM_EQ' },
  { pattern: '\\|\\|', token: 'SYM_PARALLEL' },
  { pattern: '&&', token: 'SYM_AND' },
  { pattern: '\\*\\*', token: 'SYM_POW' },
  // Unicode mathematical symbols
  { pattern: '⇔', token: 'SYM_IFF' },
  { pattern: '⇒', token: 'SYM_IMPLIES' },
  { pattern: '→', token: 'SYM_ARROW' },
  { pattern: '↦', token: 'SYM_ARROW' },
  { pattern: '←', token: 'SYM_ASSIGN' },
  { pattern: '≤', token: 'SYM_LE' },
  { pattern: '≥', token: 'SYM_GE' },
  { pattern: '≠', token: 'SYM_NEQ' },
  { pattern: '≡', token: 'SYM_EQUIV' },
  { pattern: '≈', token: 'SYM_APPROX' },
  { pattern: '∥', token: 'SYM_PARALLEL' },
  { pattern: '∉', token: 'SYM_NOT_IN' },
  { pattern: '∈', token: 'SYM_IN' },
  { pattern: '⊆', token: 'SYM_SUBSETEQ' },
  { pattern: '⊂', token: 'SYM_SUBSET' },
  { pattern: '⊇', token: 'SYM_SUPSETEQ' },
  { pattern: '⊃', token: 'SYM_SUPERSET' },
  { pattern: '∀', token: 'SYM_FORALL' },
  { pattern: '∃', token: 'SYM_EXISTS' },
  { pattern: '∧', token: 'SYM_AND' },
  { pattern: '∨', token: 'SYM_OR' },
  { pattern: '¬', token: 'SYM_NOT' },
  { pattern: '∪', token: 'SYM_UNION' },
  { pattern: '∩', token: 'SYM_INTERSECT' },
  { pattern: '×', token: 'SYM_MUL' },
  { pattern: '·', token: 'SYM_MUL' },
  { pattern: '÷', token: 'SYM_DIV' },
  { pattern: '±', token: 'SYM_PM' },
  { pattern: '∞', token: 'SYM_INF' },
  { pattern: '∑', token: 'SYM_SUM' },
  { pattern: '∏', token: 'SYM_PROD' },
  { pattern: '∫', token: 'SYM_INT' },
  { pattern: '√', token: 'SYM_SQRT' },
  { pattern: '∂', token: 'SYM_PARTIAL' },
  { pattern: '∇', token: 'SYM_NABLA' },
  { pattern: '−', token: 'SYM_MINUS' },
  // Single-character ASCII operators
  { pattern: '<', token: 'SYM_LT' },
  { pattern: '>', token: 'SYM_GT' },
  { pattern: '=', token: 'SYM_EQ' },
  { pattern: '\\+', token: 'SYM_PLUS' },
  { pattern: '-', token: 'SYM_MINUS' },
  { pattern: '\\*', token: 'SYM_MUL' },
  { pattern: '/', token: 'SYM_DIV' },
  { pattern: '\\^', token: 'SYM_POW' },
];

const ALL_RULES: readonly SymbolRule[] = [...LATEX_COMMAND_RULES, ...OPERATOR_RULES];

const COMBINED_SYMBOL_REGEX = new RegExp(
  ALL_RULES.map((rule, idx) => `(?<r${idx}>${rule.pattern})`).join('|'),
  'g',
);

const FORMATTING_LATEX_REGEX =
  /\\(?:left|right|displaystyle|textstyle|scriptstyle|bigl|bigr|Bigl|Bigr|quad|qquad)(?![a-zA-Z])/g;

const WRAPPER_LATEX_REGEX = /\\(?:text|mathrm|mathbf|mathit|mathsf|mathcal|operatorname)\{([^{}]*)\}/g;

/**
 * Normalizes mathematical expressions and mixed STEM prose into explicit
 * alphanumeric-safe searchable tokens.
 *
 * Examples:
 * - `normalizeMathSymbols("C(a) < C(b)")` -> `"C a SYM_LT C b"`
 * - `normalizeMathSymbols("C(a) > C(b)")` -> `"C a SYM_GT C b"`
 * - `normalizeMathSymbols("C_j \\leftarrow \\max(C_j, t_m) + 1")` -> `"C_j SYM_ASSIGN max C_j t_m SYM_PLUS 1"`
 */
export function normalizeMathSymbols(text: string): string {
  if (!text) {
    return '';
  }

  // 1. Strip display-only LaTeX wrappers while keeping inner text & subscripts intact.
  let prepared = text
    .replace(FORMATTING_LATEX_REGEX, ' ')
    .replace(WRAPPER_LATEX_REGEX, ' $1 ')
    // Normalize braced simple subscripts such as C_{j} -> C_j so C_{j} matches C_j
    .replace(/([A-Za-z0-9])_\{([A-Za-z0-9]+)\}/g, '$1_$2')
    // Convert \frac{a}{b} -> a SYM_DIV b for simple non-nested fractions
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, ' $1 / $2 ');

  // 2. Single-pass non-overlapping symbol replacement into explicit SYM_* tokens.
  prepared = prepared.replace(COMBINED_SYMBOL_REGEX, (...args) => {
    const groups = args[args.length - 1] as Record<string, string | undefined> | undefined;
    if (!groups) {
      return ' ';
    }
    for (let i = 0; i < ALL_RULES.length; i++) {
      if (groups[`r${i}`] !== undefined) {
        return ` ${ALL_RULES[i]!.token} `;
      }
    }
    return ' ';
  });

  // 3. Remove leading backslashes on remaining LaTeX function names (\max -> max, \sin -> sin)
  prepared = prepared.replace(/\\([A-Za-z]+)/g, ' $1 ');

  // 4. Replace remaining non-alphanumeric punctuation (except underscores) with spaces and collapse.
  return prepared
    .replace(/[^A-Za-z0-9_\u00C0-\u024F]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const SYM_TOKEN_REGEX = /\bSYM_[A-Z_]+\b/g;

/**
 * Extracts the ordered list of `SYM_*` operator tokens from raw or normalized text.
 */
export function extractSymbolicOperatorTokens(text: string): string[] {
  const normalized = normalizeMathSymbols(text);
  return normalized.match(SYM_TOKEN_REGEX) ?? [];
}

/**
 * Returns true if the input contains at least one mathematical operator/relation token.
 */
export function hasSymbolicOperators(text: string): boolean {
  return extractSymbolicOperatorTokens(text).length > 0;
}
