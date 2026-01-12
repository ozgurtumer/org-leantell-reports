/**
 * Report Spec Editor Component
 *
 * 2-tab widget for describing and editing Report Spec DSL:
 * - Tab 1: Describe (natural language → DSL generation)
 * - Tab 2: Spec (Monaco editor with ANTLR validation)
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { generateSpecFromDescription } from '../../services/llmService';
import { parseReportSpec, isValidSpec, ParseError } from '../../services/parserService';
import {
  registerReportDslLanguage,
  validateAndUpdateMarkers,
  LANGUAGE_ID,
} from '../../config/monacoConfig';
import './ReportSpecEditor.css';

// Register language once at module load
let languageRegistered = false;

const ReportSpecEditor: React.FC = () => {
  // State
  const [activeTab, setActiveTab] = useState<'describe' | 'spec'>('describe');
  const [descriptionText, setDescriptionText] = useState('');
  const [specText, setSpecText] = useState(''); // Canonical source of truth
  const [proposedSpecText, setProposedSpecText] = useState<string | null>(null);
  const [parseErrors, setParseErrors] = useState<ParseError[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);

  // Refs
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monaco | null>(null);

  // Validate proposed spec when it changes
  useEffect(() => {
    if (proposedSpecText !== null) {
      const errors = parseReportSpec(proposedSpecText);
      setParseErrors(errors);
    }
  }, [proposedSpecText]);

  // Handle before editor mount - ensure language is registered
  const handleEditorWillMount = (monacoInstance: typeof monaco) => {
    if (!languageRegistered) {
      registerReportDslLanguage(monacoInstance);
      languageRegistered = true;
    }
  };

  // Handle editor mount
  const handleEditorDidMount = (
    editor: monaco.editor.IStandaloneCodeEditor,
    monacoInstance: typeof monaco
  ) => {
    editorRef.current = editor;
    monacoRef.current = monacoInstance;

    const model = editor.getModel();
    if (model) {
      // Verify and force correct language if needed
      const currentLanguage = model.getLanguageId();
      if (currentLanguage !== LANGUAGE_ID) {
        monacoInstance.editor.setModelLanguage(model, LANGUAGE_ID);
      }

      // Initial validation
      if (specText) {
        validateAndUpdateMarkers(monacoInstance, editor, model, specText);
      }
    }
  };

  // Handle editor change (debounced validation)
  const handleEditorChange = useCallback((value: string | undefined) => {
    const newValue = value || '';
    setSpecText(newValue);

    // Debounced validation
    const timeoutId = setTimeout(() => {
      if (editorRef.current && monacoRef.current) {
        const model = editorRef.current.getModel();
        if (model) {
          validateAndUpdateMarkers(monacoRef.current, editorRef.current, model, newValue);
        }
      }
    }, 300);

    return () => clearTimeout(timeoutId);
  }, []);

  // Generate spec from description
  const handleGenerateSpec = async () => {
    if (!descriptionText.trim()) {
      alert('Please enter a description');
      return;
    }

    setIsGenerating(true);
    try {
      const generated = await generateSpecFromDescription(descriptionText, specText);
      setProposedSpecText(generated);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      // Show error with proper line breaks
      if (errorMessage.includes('\n')) {
        // Multi-line error - use alert for now, could use modal later
        alert(`Error generating spec:\n\n${errorMessage}`);
      } else {
        alert(`Error generating spec: ${errorMessage}`);
      }

      console.error('[ReportSpecEditor] Generation error:', error);
    } finally {
      setIsGenerating(false);
    }
  };

  // Apply proposed spec
  const handleApplySpec = () => {
    if (proposedSpecText && parseErrors.length === 0) {
      setSpecText(proposedSpecText);
      setProposedSpecText(null);
      setParseErrors([]);
      setActiveTab('spec');
    }
  };

  return (
    <div className="report-spec-editor">
      {/* Tab headers */}
      <div className="tab-headers">
        <button
          className={`tab-header ${activeTab === 'describe' ? 'active' : ''}`}
          onClick={() => setActiveTab('describe')}
        >
          Describe
        </button>
        <button
          className={`tab-header ${activeTab === 'spec' ? 'active' : ''}`}
          onClick={() => setActiveTab('spec')}
        >
          Spec
        </button>
      </div>

      {/* Tab 1: Describe */}
      {activeTab === 'describe' && (
        <div className="tab-content describe-tab">
          <div className="section">
            <label htmlFor="description">
              <strong>Describe your report in plain English:</strong>
            </label>
            <textarea
              id="description"
              className="description-textarea"
              value={descriptionText}
              onChange={(e) => setDescriptionText(e.target.value)}
              placeholder="Example: Show market value and delta by Account and Book, with a tree by Instrument Type, Sector, and Instrument"
              rows={6}
            />
          </div>

          <div className="section">
            <button
              className="btn btn-primary"
              onClick={handleGenerateSpec}
              disabled={isGenerating || !descriptionText.trim()}
            >
              {isGenerating ? 'Generating...' : 'Generate Spec'}
            </button>
          </div>

          {proposedSpecText !== null && (
            <div className="section">
              <label>
                <strong>Proposed Spec:</strong>
              </label>
              <pre className="proposed-spec-preview">{proposedSpecText}</pre>

              {parseErrors.length > 0 && (
                <div className="error-list">
                  <strong>Grammar Errors:</strong>
                  <ul>
                    {parseErrors.map((error, idx) => (
                      <li key={idx}>
                        Line {error.line}, Column {error.column}: {error.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                className="btn btn-success"
                onClick={handleApplySpec}
                disabled={parseErrors.length > 0}
              >
                Apply
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Spec */}
      {activeTab === 'spec' && (
        <div className="tab-content spec-tab">
          <Editor
            height="600px"
            language={LANGUAGE_ID}
            value={specText}
            onChange={handleEditorChange}
            beforeMount={handleEditorWillMount}
            onMount={handleEditorDidMount}
            theme="vs-dark"
            options={{
              minimap: { enabled: false },
              fontSize: 14,
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 2,
              // Enable autocomplete
              suggest: {
                showKeywords: true,
                showSnippets: true,
                showWords: false,
              },
              quickSuggestions: {
                other: true,
                comments: false,
                strings: false,
              },
              suggestOnTriggerCharacters: true,
              acceptSuggestionOnCommitCharacter: true,
              acceptSuggestionOnEnter: 'on',
              wordBasedSuggestions: 'off',
              parameterHints: {
                enabled: true,
              },
            }}
          />
        </div>
      )}
    </div>
  );
};

export default ReportSpecEditor;

