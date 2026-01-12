grammar ReportSpec;

// Parser Rules

// Fixed order: columns, optional pivot, tree, optional exceptions
spec
    : columnsSection pivotSection? treeSection exceptionsSection? EOF
    ;

// COLUMNS SECTION
columnsSection
    : COLUMNS_KW COLON NL columnEntry+
    ;

columnEntry
    : DASH COLUMN_KW COLON IDENT NL
      AGG_KW COLON AGG NL
      (LABEL_KW COLON STRING NL)?
    ;

// PIVOT SECTION
pivotSection
    : PIVOT_KW COLON NL
      PATH_KW COLON pathList NL
      COLUMNS_KW COLON NL columnEntry+
    ;

// TREE SECTION
treeSection
    : TREE_KW COLON NL
      PATH_KW COLON pathList NL
    ;

// EXCEPTIONS SECTION
exceptionsSection
    : EXCEPTIONS_KW COLON NL exceptionEntry+
    ;

exceptionEntry
    : DASH ON_KW COLON STRING NL
      PATH_KW COLON pathList NL
    ;

// PATH LIST
pathList
    : LBRACKET (IDENT (COMMA IDENT)*)? RBRACKET
    ;

// Lexer Rules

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

// Aggregations
AGG
    : 'sum'
    | 'avg'
    | 'first'
    | 'min'
    | 'max'
    ;

// Identifiers
IDENT
    : [A-Za-z_][A-Za-z0-9_]*
    ;

// String literals
STRING
    : '"' (~["\r\n])* '"'
    ;

// Punctuation
COLON: ':';
DASH: '-';
COMMA: ',';
LBRACKET: '[';
RBRACKET: ']';

// Newline
NL: ('\r'? '\n' | '\r')+;

// Whitespace (not newline)
WS: [ \t]+ -> skip;

// Error recovery - catch unexpected characters
UNKNOWN: .;

