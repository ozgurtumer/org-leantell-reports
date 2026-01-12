/**
 * Monaco editor configuration for Report Spec DSL
 */

import * as monaco from 'monaco-editor';
import { parseReportSpec, ParseError } from '../services/parserService';
import { getDslMetadata } from '../services/dslMetadataService';
import { CharStream, CommonTokenStream } from 'antlr4ng';
import { ReportSpecLexer } from '../grammar/generated/ReportSpecLexer';
import { ReportSpecParser } from '../grammar/generated/ReportSpecParser';
import { CodeCompletionCore } from 'antlr4-c3';

// Language ID
export const LANGUAGE_ID = 'reportDsl';

// Cache for metadata
let metadataCache: { columns: string[]; dimensions: string[]; aggregations: string[] } | null = null;

/**
 * Load and cache metadata
 */
async function getMetadata() {
  if (!metadataCache) {
    metadataCache = await getDslMetadata();
  }
  return metadataCache;
}

/**
 * Register the custom Report DSL language with Monaco
 */
export function registerReportDslLanguage(monacoInstance?: typeof monaco) {
  const monacoToUse = monacoInstance || monaco;

  // Register language
  monacoToUse.languages.register({ id: LANGUAGE_ID });

  // Define token provider (syntax highlighting)
  monacoToUse.languages.setMonarchTokensProvider(LANGUAGE_ID, {
    keywords: [
      'columns',
      'pivot',
      'tree',
      'exceptions',
      'column',
      'agg',
      'label',
      'path',
      'on',
    ],
    aggregations: ['sum', 'avg', 'first', 'min', 'max'],

    tokenizer: {
      root: [
        [/[a-z_$][\w$]*/, {
          cases: {
            '@keywords': 'keyword',
            '@aggregations': 'type',
            '@default': 'identifier',
          },
        }],
        [/"([^"\\]|\\.)*$/, 'string.invalid'], // non-terminated string
        [/"/, 'string', '@string'],
        [/-/, 'operator'],
        [/:/, 'delimiter'],
        [/[,\[\]]/, 'delimiter.bracket'],
        [/[ \t\r\n]+/, 'white'],
      ],

      string: [
        [/[^\\"]+/, 'string'],
        [/\\./, 'string.escape'],
        [/"/, 'string', '@pop'],
      ],
    },
  });

  // Register completion provider using ANTLR context
  monacoToUse.languages.registerCompletionItemProvider(LANGUAGE_ID, {
    triggerCharacters: [':', ' ', '[', ',', '-', '\n'],
    provideCompletionItems: async (model, position) => {
      const metadata = await getMetadata();
      const textBeforeCursor = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });

      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions: monaco.languages.CompletionItem[] = [];

      try {
        // Parse with ANTLR
        const inputStream = CharStream.fromString(textBeforeCursor);
        const lexer = new ReportSpecLexer(inputStream);
        const tokenStream = new CommonTokenStream(lexer);
        tokenStream.fill();

        const parser = new ReportSpecParser(tokenStream);
        parser.removeErrorListeners();

        try {
          parser.spec();
        } catch (e) {
          // Expected for incomplete input
        }

        // Find caret position (skip WS/NL tokens)
        const tokens = tokenStream.getTokens();
        let caretTokenIndex = Math.max(0, tokens.length - 2);
        for (let i = tokens.length - 2; i >= 0; i--) {
          if (tokens[i].type !== ReportSpecLexer.WS && tokens[i].type !== ReportSpecLexer.NL) {
            caretTokenIndex = i;
            break;
          }
        }

        // Get completion candidates from ANTLR
        const core = new CodeCompletionCore(parser);
        core.ignoredTokens = new Set([ReportSpecLexer.WS]);
        core.preferredRules = new Set([
          ReportSpecParser.RULE_columnEntry,
          ReportSpecParser.RULE_pathList,
          ReportSpecParser.RULE_exceptionEntry,
        ]);

        const candidates = core.collectCandidates(caretTokenIndex);


        // Process token candidates
        for (const [tokenType] of candidates.tokens.entries()) {
          const tokenSuggestion = mapTokenToSuggestion(tokenType, metadata, range);
          if (tokenSuggestion) {
            if (Array.isArray(tokenSuggestion)) {
              suggestions.push(...tokenSuggestion);
            } else {
              suggestions.push(tokenSuggestion);
            }
          }
        }

        // Process rule candidates
        for (const [ruleIndex] of candidates.rules.entries()) {
          const ruleSuggestions = mapRuleToSuggestions(ruleIndex, tokenStream, metadata, range);
          if (ruleSuggestions) {
            suggestions.push(...ruleSuggestions);
          }
        }

      } catch (error) {
        // ANTLR error - return empty suggestions
        console.error('[Monaco Autocomplete] Error:', error);
      }

      return { suggestions };
    },
  });
}

/**
 * Map ANTLR token type to Monaco suggestion(s)
 */
function mapTokenToSuggestion(
  tokenType: number,
  metadata: { columns: string[]; dimensions: string[]; aggregations: string[] },
  range: monaco.IRange
): monaco.languages.CompletionItem | monaco.languages.CompletionItem[] | null {
  const { columns, dimensions, aggregations } = metadata;

  switch (tokenType) {
    case ReportSpecLexer.COLUMNS_KW:
      return { label: 'columns', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'columns:\n', range, detail: 'Columns section', sortText: '0001' };

    case ReportSpecLexer.PIVOT_KW:
      return { label: 'pivot', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'pivot:\n  path: []\n  columns:\n', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range, detail: 'Pivot section (optional)', sortText: '0002' };

    case ReportSpecLexer.TREE_KW:
      return { label: 'tree', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'tree:\n  path: []\n', range, detail: 'Tree section (required)', sortText: '0003' };

    case ReportSpecLexer.EXCEPTIONS_KW:
      return { label: 'exceptions', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'exceptions:\n', range, detail: 'Exceptions section (optional)', sortText: '0004' };

    case ReportSpecLexer.COLUMN_KW:
      return { label: 'column', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'column: ', range, detail: 'Column entry', sortText: '0010' };

    case ReportSpecLexer.AGG_KW:
      return { label: 'agg', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'agg: ', range, detail: 'Aggregation', sortText: '0011' };

    case ReportSpecLexer.LABEL_KW:
      return { label: 'label', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'label: ""', range, detail: 'Display label (optional)', sortText: '0012' };

    case ReportSpecLexer.PATH_KW:
      return { label: 'path', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'path: []', range, detail: 'Hierarchy path', sortText: '0013' };

    case ReportSpecLexer.ON_KW:
      return { label: 'on', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'on: ""', range, detail: 'Exception condition', sortText: '0014' };

    case ReportSpecLexer.DASH:
      return { label: '- ', kind: monaco.languages.CompletionItemKind.Operator, insertText: '- ', range, detail: 'List item', sortText: '0020' };

    case ReportSpecLexer.AGG:
      return aggregations.map((agg, idx) => ({
        label: agg,
        kind: monaco.languages.CompletionItemKind.Enum,
        insertText: agg,
        range,
        detail: 'Aggregation function',
        sortText: `0100${idx}`,
      }));

    case ReportSpecLexer.STRING:
      return { label: '""', kind: monaco.languages.CompletionItemKind.Snippet, insertText: '"$0"', insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range, detail: 'String value', sortText: '0600' };

    case ReportSpecLexer.LBRACKET:
      return { label: '[', kind: monaco.languages.CompletionItemKind.Operator, insertText: '[', range, detail: 'Start list', sortText: '0700' };

    case ReportSpecLexer.RBRACKET:
      return { label: ']', kind: monaco.languages.CompletionItemKind.Operator, insertText: ']', range, detail: 'End list', sortText: '0701' };

    case ReportSpecLexer.COMMA:
      return { label: ', ', kind: monaco.languages.CompletionItemKind.Operator, insertText: ', ', range, detail: 'List separator', sortText: '0702' };

    default:
      return null;
  }
}

/**
 * Map ANTLR rule to Monaco suggestions
 */
function mapRuleToSuggestions(
  ruleIndex: number,
  tokenStream: CommonTokenStream,
  metadata: { columns: string[]; dimensions: string[]; aggregations: string[] },
  range: monaco.IRange
): monaco.languages.CompletionItem[] | null {
  switch (ruleIndex) {
    case ReportSpecParser.RULE_columnEntry:
      return getColumnEntrySuggestions(tokenStream, metadata, range);

    case ReportSpecParser.RULE_pathList:
      return metadata.dimensions.map((dim, idx) => ({
        label: dim,
        kind: monaco.languages.CompletionItemKind.Value,
        insertText: dim,
        range,
        detail: 'Dimension',
        sortText: `0800${idx}`,
      }));

    default:
      return null;
  }
}

/**
 * Get suggestions for columnEntry rule based on context
 */
function getColumnEntrySuggestions(
  tokenStream: CommonTokenStream,
  metadata: { columns: string[]; dimensions: string[]; aggregations: string[] },
  range: monaco.IRange
): monaco.languages.CompletionItem[] {
  const recentTokens = tokenStream.getTokens().slice(-5);
  const hasColumnKw = recentTokens.some(t => t.type === ReportSpecLexer.COLUMN_KW);
  const hasAggKw = recentTokens.some(t => t.type === ReportSpecLexer.AGG_KW);

  if (hasColumnKw && !hasAggKw) {
    // After "column:" - suggest column names
    return metadata.columns.map((col, idx) => ({
      label: col,
      kind: monaco.languages.CompletionItemKind.Field,
      insertText: col,
      range,
      detail: 'Column name',
      sortText: `0200${idx}`,
    }));
  } else if (hasAggKw) {
    // After "agg:" - suggest aggregations
    return metadata.aggregations.map((agg, idx) => ({
      label: agg,
      kind: monaco.languages.CompletionItemKind.Enum,
      insertText: agg,
      range,
      detail: 'Aggregation function',
      sortText: `0100${idx}`,
    }));
  } else {
    // Suggest column entry keywords
    return [
      { label: 'column', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'column: ', range, detail: 'Column entry', sortText: '0010' },
      { label: 'agg', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'agg: ', range, detail: 'Aggregation', sortText: '0011' },
      { label: 'label', kind: monaco.languages.CompletionItemKind.Keyword, insertText: 'label: ""', range, detail: 'Display label (optional)', sortText: '0012' },
    ];
  }
}


/**
 * Update Monaco markers from ANTLR parse errors
 * @param monacoInstance Monaco instance
 * @param editor Monaco editor instance
 * @param model Monaco model instance
 * @param errors Parse errors from ANTLR
 */
export function updateMarkers(
  monacoInstance: typeof monaco,
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
  errors: ParseError[]
) {
  const markers: monaco.editor.IMarkerData[] = errors.map((error) => {
    const line = error.line;
    const column = error.column;
    const length = error.length || 1;

    return {
      severity: monacoInstance.MarkerSeverity.Error,
      startLineNumber: line,
      startColumn: column + 1, // Monaco columns are 1-based
      endLineNumber: line,
      endColumn: column + length + 1,
      message: error.message,
    };
  });

  monacoInstance.editor.setModelMarkers(model, LANGUAGE_ID, markers);
}

/**
 * Validate and update markers on text change
 * @param monacoInstance Monaco instance
 * @param editor Monaco editor instance
 * @param model Monaco model instance
 * @param text Text to validate
 */
export function validateAndUpdateMarkers(
  monacoInstance: typeof monaco,
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
  text: string
) {
  const errors = parseReportSpec(text);
  updateMarkers(monacoInstance, editor, model, errors);
}

