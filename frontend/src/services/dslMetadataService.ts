/**
 * Configuration service for DSL metadata
 * Provides allowed columns, dimensions, and aggregations
 */

export interface DslMetadata {
  columns: string[];
  dimensions: string[];
  aggregations: string[];
}

/**
 * Get DSL metadata from server or configuration
 * In production, this would call your backend API
 * For now, returns static configuration
 */
export async function getDslMetadata(): Promise<DslMetadata> {
  // TODO: Replace with actual API call
  // const response = await fetch('/api/dsl/metadata');
  // return await response.json();

  // Stub implementation
  return {
    columns: ['market', 'delta', 'mv', 'benchmarkMV'],
    dimensions: [
      'Account',
      'Book',
      'InstrumentType',
      'Sector',
      'SubSector',
      'Instrument',
      'Currency',
    ],
    aggregations: ['sum', 'avg', 'first', 'min', 'max'],
  };
}

/**
 * Get allowed columns
 */
export async function getAllowedColumns(): Promise<string[]> {
  const metadata = await getDslMetadata();
  return metadata.columns;
}

/**
 * Get allowed dimensions
 */
export async function getAllowedDimensions(): Promise<string[]> {
  const metadata = await getDslMetadata();
  return metadata.dimensions;
}

/**
 * Get allowed aggregations
 */
export async function getAllowedAggregations(): Promise<string[]> {
  const metadata = await getDslMetadata();
  return metadata.aggregations;
}

