/**
 * Mock API handler for Tree Data Grid
 * Returns array-based (columnar) data from sample.json for performance
 */

import sampleData from './sample/sample.json';

/**
 * Mock API handler
 */
export async function mockTreeDataAPI(request: any): Promise<any> {
  // Simulate network delay
  await new Promise((resolve) => setTimeout(resolve, 300));

  // Return array-based data from sample.json
  return {
    meta: sampleData.meta,
    rows: sampleData.rows,
  };
}

/**
 * Setup mock API intercept for development
 */
export function setupTreeDataMockAPI() {
  // Intercept fetch calls to /api/gridRows
  const originalFetch = window.fetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    if (url.includes('/api/gridRows')) {
      console.log('[Mock API] Intercepted /api/gridRows request');
      const body = init?.body ? JSON.parse(init.body as string) : {};
      const response = await mockTreeDataAPI(body);
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return originalFetch(input, init);
  };
}

