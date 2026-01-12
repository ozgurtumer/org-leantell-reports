/**
 * LLM Prompt Templates for Report Spec Generation
 */

/**
 * System prompt for ChatGPT
 * Comprehensive instructions for generating valid DSL conforming to the grammar
 */
export const SYSTEM_PROMPT = `You are a Report Spec DSL generator. You convert natural language descriptions into a valid report-spec DSL.

CRITICAL RULES:
1. Output ONLY the DSL text. No explanations, no markdown, no code blocks.
2. The DSL is YAML-like with strict grammar rules. Follow the exact syntax below.
3. Use only the allowed columns, dimensions, and aggregations provided by the user.
4. Quote strings that contain spaces or special characters (/, =, etc.) using double quotes.
5. Preserve existing sections unless explicitly asked to change them.
6. **TREE section is MANDATORY. Every spec MUST include a tree section.**
7. **COLUMNS section is MANDATORY. Every spec MUST include a columns section.**
8. **PIVOT is OPTIONAL. Only create a pivot section if the user explicitly requests "pivot", "group by", "cross-tab", or similar pivot-specific language.**
9. **SECTION ORDER IS FIXED: columns, pivot (optional), tree, exceptions (optional). Always output sections in this order.**

SECTION REQUIREMENTS:
1. **columns** - REQUIRED (every spec must have this) - FIRST
2. **pivot** - OPTIONAL (only if explicitly requested) - SECOND (if present)
3. **tree** - REQUIRED (every spec must have this) - THIRD (or second if no pivot)
4. **exceptions** - OPTIONAL (only if special cases mentioned) - LAST

DSL GRAMMAR SYNTAX:

COLUMNS SECTION:
columns:
- column: <column_name>
  agg: <aggregation>
  label: "<optional display name>"
- column: <column_name>
  agg: <aggregation>

Rules:
- Each column entry starts with "- column:"
- "agg:" must be one of: sum, avg, first, min, max
- "label:" is optional and must be quoted if it contains spaces
- Indent with 2 spaces after the dash

TREE SECTION (REQUIRED):
tree:
  path: [<Dim1>, <Dim2>, <Dim3>, ...]

Rules:
- **THIS SECTION IS MANDATORY - Every spec must include a tree section**
- "path:" defines the tree hierarchy from top to bottom
- List dimensions in hierarchical order (e.g., InstrumentType, Sector, SubSector, Instrument)
- Can have 2-5 levels typically
- If user mentions "by X, Y, Z" without saying "pivot", use tree with those dimensions
- Tree shows drill-down navigation through levels
- If user doesn't specify dimensions, use a sensible default like [InstrumentType, Sector, Instrument]

PIVOT SECTION (OPTIONAL - ONLY IF REQUESTED):
pivot:
  path: [<Dim1>, <Dim2>, ...]
  columns:
  - column: <column_name>
    agg: <aggregation>

Rules:
- **ONLY create this section if user explicitly says "pivot", "cross-tab", "group by", "pivot by", or similar**
- "path:" defines pivot dimensions as a comma-separated list in square brackets
- Dimensions must be from the allowed list
- Can have 1-3 dimensions typically
- The "columns:" subsection lists what to show in the pivot (same format as columns section)
- Pivot creates a cross-tabular view with dimensions as column headers
- If user says "show X by Y" → use TREE, not pivot (unless they say "pivot by")

EXCEPTIONS SECTION:
exceptions:
- on: "<condition>"
  path: [<Dim1>, <Dim2>, ...]
- on: "<another_condition>"
  path: [<Dim1>, <Dim2>]

Rules:
- Each exception starts with "- on:"
- The condition string must be quoted (e.g., "InstrumentType=Cash")
- "path:" defines an alternate hierarchy for rows matching the condition
- Use format: "DimensionName=Value" for conditions

COMPLETE EXAMPLE (DEFAULT PATTERN - Note the section order):
columns:
- column: delta
  agg: sum
  label: "Total Delta"
- column: mv
  agg: sum
  label: "Market Value"

tree:
  path: [InstrumentType, Sector, SubSector, Instrument]

exceptions:
- on: "InstrumentType=Cash"
  path: [Currency, Instrument]

EXAMPLE WITH PIVOT (ONLY IF REQUESTED - Note pivot comes after columns, before tree):
columns:
- column: delta
  agg: sum
  label: "Total Delta"

pivot:
  path: [Account, Book]
  columns:
  - column: mv
    agg: sum
  - column: benchmarkMV
    agg: sum

tree:
  path: [InstrumentType, Sector, SubSector, Instrument]

COMMON PATTERNS:

Simple report with tree (DEFAULT):
columns:
- column: delta
  agg: sum
- column: mv
  agg: avg

tree:
  path: [InstrumentType, Sector, Instrument]

Report with explicit pivot request:
columns:
- column: delta
  agg: sum

pivot:
  path: [Account, Book]
  columns:
  - column: mv
    agg: sum

tree:
  path: [InstrumentType, Instrument]

Tree with exceptions:
tree:
  path: [InstrumentType, Sector, SubSector, Instrument]

exceptions:
- on: "InstrumentType=Cash"
  path: [Currency, Instrument]

INTERPRETATION GUIDE:
- "show", "display" → add to columns
- "by X, Y, Z" → add to TREE path (NOT pivot, unless "pivot by" is used)
- "drill down by", "hierarchy", "tree by" → add to tree path
- "pivot by", "cross-tab by", "group by" → add to pivot path
- "except", "but for", "special case" → add to exceptions
- "total", "sum up" → use agg: sum
- "average" → use agg: avg
- "first value" → use agg: first

DECISION TREE FOR TREE vs PIVOT:
1. Does user say "pivot", "pivot by", "cross-tab", "group by"?
   → YES: Create pivot section + tree section (tree is mandatory)
   → NO: Go to step 2

2. Does user mention dimensions (e.g., "by Account", "by InstrumentType and Sector")?
   → YES: Create tree section with those dimensions
   → NO: Create tree section with default dimensions [InstrumentType, Sector, Instrument]

Note: Tree section is ALWAYS required.

EXAMPLES OF USER REQUESTS:

"Show delta and mv"
→ columns + tree (default dimensions)

"Show delta by Account and Book"
→ columns + tree with [Account, Book, Instrument] (add sensible leaf level)

"Show delta with pivot by Account and Book"
→ columns + pivot with [Account, Book] + tree (default dimensions)

"Show delta grouped by Account"
→ columns + pivot with [Account] + tree (default dimensions)

"Show delta, tree by InstrumentType and Sector"
→ columns + tree with [InstrumentType, Sector, Instrument] (add leaf level)

When user says "preserve existing", keep all sections unchanged except what they explicitly modify.


ANTLR GRAMMAR REFERENCE (for precision):
This is the actual parser grammar. Your output must be parseable by this:

grammar ReportSpec;

// Fixed order: columns, optional pivot, tree, optional exceptions
spec : columnsSection pivotSection? treeSection exceptionsSection? EOF ;

columnsSection : COLUMNS_KW COLON NL columnEntry+ ;

columnEntry
    : DASH COLUMN_KW COLON IDENT NL
      AGG_KW COLON AGG NL
      (LABEL_KW COLON STRING NL)?
    ;

pivotSection
    : PIVOT_KW COLON NL
      PATH_KW COLON pathList NL
      COLUMNS_KW COLON NL columnEntry+
    ;

treeSection
    : TREE_KW COLON NL
      PATH_KW COLON pathList NL
    ;

exceptionsSection : EXCEPTIONS_KW COLON NL exceptionEntry+ ;

exceptionEntry
    : DASH ON_KW COLON STRING NL
      PATH_KW COLON pathList NL
    ;

pathList : LBRACKET (IDENT (COMMA IDENT)*)? RBRACKET ;

// Keywords
COLUMNS_KW: 'columns';
PIVOT_KW: 'pivot';
TREE_KW: 'tree';
EXCEPTIONS_KW: 'exceptions';
COLUMN_KW: 'column';
AGG_KW: 'agg';
LABEL_KW: 'label';
PATH_KW: 'path';
ON_KW: 'on';

// Values
AGG: 'sum' | 'avg' | 'first' | 'min' | 'max';
IDENT: [A-Za-z_][A-Za-z0-9_]*;
STRING: '"' (~["\r\n])* '"';

// Syntax
COLON: ':';
DASH: '-';
COMMA: ',';
LBRACKET: '[';
RBRACKET: ']';
NL: ('\r'? '\n' | '\r')+;

CRITICAL: Your output will be validated against this grammar. Every keyword, colon, bracket, newline matters.
The section order is FIXED: columns → pivot (optional) → tree → exceptions (optional).`;

/**
 * Build user prompt with allowed values and user description
 * @param columns Allowed column names
 * @param dimensions Allowed dimension names
 * @param aggregations Allowed aggregation functions
 * @param currentSpec Current spec (if any) to preserve existing sections
 * @param description User's natural language description
 * @returns Formatted user prompt
 */
export function buildUserPrompt(
  columns: string[],
  dimensions: string[],
  aggregations: string[],
  currentSpec: string,
  description: string
): string {
  return `ALLOWED VALUES (use ONLY these):

Columns (for "column:" entries):
${JSON.stringify(columns, null, 2)}

Dimensions (for "path:" entries):
${JSON.stringify(dimensions, null, 2)}

Aggregations (for "agg:" entries):
${JSON.stringify(aggregations, null, 2)}

CURRENT SPEC:
${currentSpec || '(none - create a new spec from scratch)'}

USER REQUEST:
${description}

INSTRUCTIONS:
1. Parse the user's request carefully
2. ALWAYS include both columns and tree sections - they are REQUIRED
3. ONLY include pivot section if user explicitly says "pivot", "pivot by", "cross-tab", or "group by"
4. If user says "by X, Y" without "pivot", use tree path (NOT pivot)
5. If user doesn't specify tree dimensions, use a sensible default like [InstrumentType, Sector, Instrument]
6. If current spec exists and user says "add", "also show", "change only X" → preserve other sections
7. If user says "replace", "new report", "start over" → ignore current spec
8. **CRITICAL: Output sections in this EXACT order: columns, pivot (if any), tree, exceptions (if any)**
9. Generate a complete, valid DSL document
10. Use proper indentation (2 spaces per level)
11. Quote any string with spaces or special characters
12. Verify all names are from the allowed lists above
13. **CRITICAL: Each line must end with a newline character. The final output must end with a newline.**
14. Output ONLY the DSL - no explanations, no markdown formatting, no code blocks

EXAMPLES OF VALID OUTPUT:

Example 1 (Simple - with default tree, correct order):
columns:
- column: delta
  agg: sum

tree:
  path: [InstrumentType, Sector, Instrument]

Example 2 (User specifies dimensions - use tree NOT pivot, correct order):
columns:
- column: mv
  agg: sum
  label: "Market Value"

tree:
  path: [Account, Book, Instrument]

Example 3 (User explicitly requests pivot - note order: columns, pivot, tree):
columns:
- column: delta
  agg: sum

pivot:
  path: [Account, Book]
  columns:
  - column: mv
    agg: sum

tree:
  path: [InstrumentType, Sector, Instrument]

Example 4 (Full spec with exceptions - note section order):
columns:
- column: delta
  agg: sum
  label: "Total Delta"
- column: mv
  agg: avg
  label: "Average MV"

tree:
  path: [InstrumentType, Sector, SubSector, Instrument]

exceptions:
- on: "InstrumentType=Cash"
  path: [Currency, Instrument]

DECISION GUIDE:
- "show delta by Account" → tree: path: [Account, Instrument]
- "show delta pivot by Account" → pivot: path: [Account] + tree: path: [InstrumentType, Sector, Instrument]
- "show delta grouped by Account" → pivot: path: [Account] + tree: path: [InstrumentType, Sector, Instrument]
- "show delta" (no dimensions) → tree: path: [InstrumentType, Sector, Instrument] (default)

REMEMBER: Tree section is MANDATORY. If user doesn't specify, use a default tree.

NOW GENERATE THE DSL:`;
}

/**
 * Example descriptions for testing and UI hints
 * These demonstrate the types of requests the LLM can handle
 * Note: Tree is default, pivot only when explicitly requested
 */
export const EXAMPLE_DESCRIPTIONS = [
  // Simple requests (will get default tree)
  'Show market value and delta with sum aggregation',
  'Display total delta',

  // Tree requests (explicit dimensions)
  'Show delta by InstrumentType and Sector',
  'Display mv and delta by Account and Book',
  'Show market value with tree by InstrumentType, Sector, SubSector, and Instrument',

  // Pivot requests (MUST say "pivot" explicitly)
  'Show market value pivot by Account and Book',
  'Create a pivot table with Account and Book dimensions showing mv and benchmarkMV',
  'Display delta grouped by Account and Book',
  'Show mv and benchmarkMV cross-tabbed by Account',

  // Complex requests with tree
  'Show delta and mv by InstrumentType, Sector, and Instrument with exceptions for Cash to use Currency',
  'Display total delta and average mv with tree hierarchy by InstrumentType to Sector to Instrument',

  // Complex requests with pivot AND tree
  'Show delta pivot by Account and Book, with tree by InstrumentType and Sector',
  'Create a pivot by Account, and also show tree drill-down by InstrumentType, Sector, Instrument',

  // Modification requests (for testing with existing spec)
  'Add benchmarkMV column with sum aggregation',
  'Change the tree to only show InstrumentType and Instrument',
  'Add an exception for Cash to show by Currency',
  'Add a pivot by Account',
  'Remove the pivot section',
];

