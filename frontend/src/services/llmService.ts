/**
 * LLM service for generating report specs from natural language descriptions
 * Uses OpenAI ChatGPT API
 */

import OpenAI from 'openai';
import { getDslMetadata } from './dslMetadataService';
import { SYSTEM_PROMPT, buildUserPrompt } from '../prompts/llmPrompts';

// Initialize OpenAI client
// API key should be set as environment variable VITE_OPENAI_API_KEY
const openai = new OpenAI({
  apiKey: import.meta.env.VITE_OPENAI_API_KEY || '',
  dangerouslyAllowBrowser: true, // Required for client-side usage
});



/**
 * Generate a report spec from a natural language description
 * @param description User's natural language description
 * @param currentSpec Current spec (if any) to preserve existing sections
 * @returns Promise resolving to the generated DSL text
 */
export async function generateSpecFromDescription(
  description: string,
  currentSpec: string
): Promise<string> {
  // Check if API key is configured
  const apiKey = import.meta.env.VITE_OPENAI_API_KEY;

  if (!apiKey) {
    // Fallback to stub implementation if no API key
    console.warn('[LLM Service] No OpenAI API key found. Using stub implementation.');
    return generateStubSpec(description, currentSpec);
  }

  try {
    // Fetch allowed values from metadata service
    const metadata = await getDslMetadata();

    // Build user prompt using template from prompts file
    const userPrompt = buildUserPrompt(
      metadata.columns,
      metadata.dimensions,
      metadata.aggregations,
      currentSpec,
      description
    );

    // Call ChatGPT API
    // ...existing code...
    const response = await openai.chat.completions.create({
      model: 'gpt-4.1-mini-2025-04-14', // or 'gpt-3.5-turbo' for faster/cheaper
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3, // Lower temperature for more deterministic output
      max_tokens: 2000, // Increased to accommodate complex specs with multiple sections
    });

    const generatedSpec = response.choices[0]?.message?.content || '';

    // Ensure the spec ends with a newline (required by ANTLR grammar)
    const normalizedSpec = generatedSpec.trim();
    if (!normalizedSpec) {
      throw new Error('Empty response from ChatGPT');
    }

    return normalizedSpec + '\n';
  } catch (error) {
    console.error('[LLM Service] Error calling ChatGPT:', error);

    // Handle specific OpenAI errors
    if (error instanceof Error) {
      const errorMessage = error.message.toLowerCase();

      // 429 Rate Limit Error - distinguish between quota and rate limit
      if (errorMessage.includes('429') || errorMessage.includes('ratelimiterror')) {
        // Check if it's a quota issue (no credits) or rate limit (too many requests)
        if (errorMessage.includes('quota') || errorMessage.includes('billing')) {
          throw new Error(
            'OpenAI API quota exceeded - No credits available.\n\n' +
            'Solutions:\n' +
            '1. Add credits at: https://platform.openai.com/account/billing\n' +
            '2. Check usage at: https://platform.openai.com/usage\n' +
            '3. Or use stub implementation (remove API key from .env)'
          );
        } else {
          // Rate limit - too many requests per minute
          throw new Error(
            'OpenAI rate limit exceeded - Too many requests.\n\n' +
            'Your account has limits (e.g., 3-500 requests per minute).\n' +
            'Please wait a minute and try again.\n\n' +
            'Check limits at: https://platform.openai.com/account/limits'
          );
        }
      }

      // Invalid API key (401)
      if (errorMessage.includes('401') || errorMessage.includes('incorrect api key') || errorMessage.includes('unauthorized')) {
        throw new Error(
          'OpenAI API key is invalid or expired.\n\n' +
          'Please check your VITE_OPENAI_API_KEY in .env file.\n' +
          'Get a new key at: https://platform.openai.com/api-keys'
        );
      }

      // Invalid model (404)
      if (errorMessage.includes('404') || errorMessage.includes('model') && errorMessage.includes('does not exist')) {
        throw new Error(
          'Model not found or not available for your account.\n\n' +
          'Current model: gpt-4.1-mini-2025-04-14\n' +
          'Try changing to: gpt-4o-mini or gpt-3.5-turbo in llmService.ts'
        );
      }

      // Network or timeout errors
      if (errorMessage.includes('econnrefused') || errorMessage.includes('timeout') || errorMessage.includes('network')) {
        throw new Error(
          'Network error connecting to OpenAI.\n' +
          'Please check your internet connection.'
        );
      }
    }

    throw new Error(`Failed to generate spec: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Stub implementation (used when no API key is configured)
 */
function generateStubSpec(description: string, currentSpec: string): string {
  // Return a valid example spec that can be customized
  // Note: Ends with newline as required by ANTLR grammar
  return `columns:
- column: delta
  agg: sum
  label: "Total Delta"
- column: mv
  agg: sum
  label: "Market Value"

pivot:
  path: [Account, Book]
  columns:
  - column: mv
    agg: sum
  - column: benchmarkMV
    agg: sum

tree:
  path: [InstrumentType, Sector, SubSector, Instrument]

exceptions:
- on: "InstrumentType=Cash"
  path: [Currency, Instrument]
`;
}


