/**
 * Parser service for validating Report Spec DSL using ANTLR
 */

import { CharStream, CommonTokenStream } from 'antlr4ng';
import { ANTLRErrorListener, RecognitionException, Recognizer } from 'antlr4ng';
import { ReportSpecLexer } from '../grammar/generated/ReportSpecLexer';
import { ReportSpecParser } from '../grammar/generated/ReportSpecParser';

export interface ParseError {
  line: number;
  column: number;
  message: string;
  length?: number;
}

/**
 * Custom error listener to collect parse errors
 */
class CollectingErrorListener implements ANTLRErrorListener<any> {
  private errors: ParseError[] = [];

  syntaxError(
    recognizer: Recognizer<any, any>,
    offendingSymbol: any,
    line: number,
    charPositionInLine: number,
    msg: string,
    e: RecognitionException | undefined
  ): void {
    // Calculate length of offending token if available
    let length = 1;
    if (offendingSymbol && offendingSymbol.text) {
      length = offendingSymbol.text.length;
    }

    this.errors.push({
      line,
      column: charPositionInLine,
      message: msg,
      length,
    });
  }

  getErrors(): ParseError[] {
    return this.errors;
  }
}

/**
 * Parse a Report Spec DSL document and return syntax errors
 * @param text The DSL text to parse
 * @returns Array of parse errors (empty if valid)
 */
export function parseReportSpec(text: string): ParseError[] {
  try {
    // Create input stream
    const inputStream = CharStream.fromString(text);

    // Create lexer
    const lexer = new ReportSpecLexer(inputStream);
    lexer.removeErrorListeners(); // Remove console error listener

    // Create error listener
    const lexerErrorListener = new CollectingErrorListener();
    lexer.addErrorListener(lexerErrorListener);

    // Create token stream
    const tokenStream = new CommonTokenStream(lexer);

    // Create parser
    const parser = new ReportSpecParser(tokenStream);
    parser.removeErrorListeners(); // Remove console error listener

    // Create error listener for parser
    const parserErrorListener = new CollectingErrorListener();
    parser.addErrorListener(parserErrorListener);

    // Parse the spec (top-level rule)
    parser.spec();

    // Collect all errors from lexer and parser
    const allErrors = [
      ...lexerErrorListener.getErrors(),
      ...parserErrorListener.getErrors(),
    ];

    return allErrors;
  } catch (error) {
    // If there's an unexpected error, return it as a parse error
    return [
      {
        line: 1,
        column: 0,
        message: `Parse error: ${error}`,
      },
    ];
  }
}

/**
 * Check if a DSL document is valid (no parse errors)
 * @param text The DSL text to validate
 * @returns true if valid, false otherwise
 */
export function isValidSpec(text: string): boolean {
  const errors = parseReportSpec(text);
  return errors.length === 0;
}

