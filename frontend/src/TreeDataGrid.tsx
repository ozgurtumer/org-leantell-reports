/**
 * TreeDataGrid Component
 *
 * Server-driven flat "node table" data model with route-based hierarchy.
 *
 * CORE SEMANTICS (DO NOT CHANGE):
 * - Hierarchy encoded by route strings (route/parentRoute)
 * - route: unique row ID and full hierarchical path
 * - parentRoute: parent path (null for roots)
 * - Rows are flat - server returns multiple levels at once
 * - Display labels derived from last segment of route (strip IT:, SEC: prefixes)
 * - hasChildren === true means row is expandable
 * - Group rows contain aggregated values (NO CLIENT AGGREGATION)
 *
 * BRANCHING HIERARCHY:
 * - Normal: InstrumentType → Sector → SubSector → Instrument
 * - Exception: InstrumentType=Cash → Currency → Instrument
 * - Branching encoded in route; client does not enforce rules
 *
 * GRID MODEL (MANDATORY):
 * - treeData: true (NOT rowGroupCols, NOT isServerSideGroup)
 * - getRowId: route
 * - getDataPath: route.split('/')
 *
 * COLUMNS:
 * - Normal columns from meta.columns
 * - Pivot columns: meta.pivot.routes (e.g. "AccountA.Book1") split on '.'
 * - Pivot fields use nested objects matching dot notation structure
 *
 * SCHEMA VERSIONING:
 * - Track meta.schemaVersion
 * - On change: rebuild columns, preserve user state
 */

import React, { useRef, useState, useCallback } from 'react';
import { AgGridReact } from 'ag-grid-react';
import type {
  ColDef,
  ColGroupDef,
  GridReadyEvent,
  GridApi,
  GetRowIdParams,
} from 'ag-grid-enterprise';
import { ModuleRegistry } from 'ag-grid-enterprise';
import { AllEnterpriseModule, LicenseManager, IntegratedChartsModule } from 'ag-grid-enterprise';
import { AgChartsEnterpriseModule } from 'ag-charts-enterprise';
import 'ag-grid-enterprise/styles/ag-grid.css';
import 'ag-grid-enterprise/styles/ag-theme-alpine.css';

// Register AG Grid Enterprise modules
ModuleRegistry.registerModules([
  AllEnterpriseModule,
  IntegratedChartsModule.with(AgChartsEnterpriseModule)
]);

// Set AG Grid Enterprise license
LicenseManager.setLicenseKey("[TRIAL]_this_{AG_Charts_and_AG_Grid}_Enterprise_key_{AG-115699}_is_granted_for_evaluation_only___Use_in_production_is_not_permitted___Please_report_misuse_to_legal@ag-grid.com___For_help_with_purchasing_a_production_key_please_contact_info@ag-grid.com___You_are_granted_a_{Single_Application}_Developer_License_for_one_application_only___All_Front-End_JavaScript_developers_working_on_the_application_would_need_to_be_licensed___This_key_will_deactivate_on_{12 January 2026}____[v3]_[0102]_MTc2ODE3NjAwMDAwMA==b682bfe719c0b26c69e8e815aa5dca1c");

// ============================================================================
// TYPE DEFINITIONS (from sample.json)
// ============================================================================

interface PivotMeta {
  routes: string[];        // e.g. ["AccountA.Book1", "AccountA.Book2", "AccountB.Book1"]
  measures: Measure[];
}

interface Measure {
  id: string;
  name: string;
  type?: string;
}

interface Column {
  id: string;
  name: string;
  type?: string;
  pinned?: 'left' | 'right';
  width?: number;
}

interface ServerMeta {
  schemaVersion: number;
  columns: Column[];
  pivot: PivotMeta;
}

// Array-based row data (columnar format for performance)
interface ArrayBasedRows {
  columns: string[];       // Field names in order
  data: any[][];          // Array of row arrays
}

interface ServerResponse {
  meta: ServerMeta;
  rows: ArrayBasedRows;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Format numbers with thousands separators
 */
function formatNumber(value: any): string {
  if (value == null || value === '') return '';
  const num = typeof value === 'number' ? value : parseFloat(value);
  if (isNaN(num)) return value;
  return num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/**
 * Build pivot column groups from meta.pivot
 * Routes are split on '.' to create nested groups dynamically
 * Example from sample.json: "AccountA.Book1" creates: AccountA -> Book1 -> [MV, Benchmark MV]
 * Supports any number of nesting levels (e.g., "A.B.C.D" creates: A -> B -> C -> D -> [measures])
 * Implementation is fully generic - works with any dot-separated hierarchy (no domain knowledge)
 */
function buildPivotGroups(pivot: PivotMeta, columnIndexMap: Map<string, number>): ColGroupDef[] {
  /**
   * Recursive helper to build nested groups at any depth
   * @param routes - Routes to process at this level
   * @param depth - Current depth (0 = first level)
   */
  function buildGroupsAtDepth(routes: string[], depth: number): (ColDef | ColGroupDef)[] {
    const groups: (ColDef | ColGroupDef)[] = [];

    // Group routes by the segment at current depth
    const levelMap = new Map<string, string[]>();

    routes.forEach(route => {
      const parts = route.split('.');

      if (depth < parts.length) {
        const segment = parts[depth];
        if (!levelMap.has(segment)) {
          levelMap.set(segment, []);
        }
        levelMap.get(segment)!.push(route);
      }
    });

    // Build groups for each segment value
    levelMap.forEach((routesForSegment, segmentValue) => {
      // Check if all routes in this group have more segments after current depth
      const firstRoute = routesForSegment[0];
      const parts = firstRoute.split('.');
      const hasMoreLevels = depth + 1 < parts.length;

      if (hasMoreLevels) {
        // Create a column group and recurse for nested levels
        const group: ColGroupDef = {
          headerName: segmentValue,
          children: buildGroupsAtDepth(routesForSegment, depth + 1),
        };
        groups.push(group);
      } else {
        // Leaf level - add measure columns directly
        routesForSegment.forEach(route => {
          pivot.measures.forEach(measure => {
            const field = `${route}.${measure.id}`;
            const colIndex = columnIndexMap.get(field);
            groups.push({
              colId: field,
              field: field,
              headerName: measure.name,
              // Use valueGetter to access array data by index
              valueGetter: (params) => {
                if (colIndex !== undefined && params.data) {
                  return params.data[colIndex];
                }
                return undefined;
              },
              valueFormatter: (params) => formatNumber(params.value),
            });
          });
        });
      }
    });

    return groups;
  }

  // Start recursion at depth 0
  return buildGroupsAtDepth(pivot.routes, 0) as ColGroupDef[];
}

/**
 * Build all column definitions from server metadata
 * Creates valueGetters that access data by index for performance
 */
function buildColDefs(meta: ServerMeta, columnIndexMap: Map<string, number>): (ColDef | ColGroupDef)[] {
  const colDefs: (ColDef | ColGroupDef)[] = [];

  // Structural fields used by tree data (don't display as regular columns)
  const structuralFields = new Set(['route', 'parentRoute', 'hasChildren']);

  // 1. Add static columns from meta.columns (excludes structural fields)
  meta.columns.forEach(col => {
    // Skip structural fields - they're used by tree data mechanism
    if (structuralFields.has(col.id)) {
      return;
    }

    const colIndex = columnIndexMap.get(col.id);
    colDefs.push({
      colId: col.id,
      field: col.id,
      headerName: col.name,
      width: col.width || 150,
      pinned: col.pinned || undefined,
      // Use valueGetter to access array data by index
      valueGetter: (params) => {
        if (colIndex !== undefined && params.data) {
          return params.data[colIndex];
        }
        return undefined;
      },
      valueFormatter: col.type === 'number' ? (params) => formatNumber(params.value) : undefined,
    });
  });

  // 2. Build pivot column groups
  const pivotGroups = buildPivotGroups(meta.pivot, columnIndexMap);
  console.log('[buildColDefs] Built pivot groups:', JSON.stringify(pivotGroups, null, 2));
  colDefs.push(...pivotGroups);
  return colDefs;
}

/**
 * Update columns while preserving user's column state (order, widths, pinned)
 */
function updateColumnsPreservingState(
  api: GridApi,
  newDefs: (ColDef | ColGroupDef)[]
): void {
  // 1. Save current column state
  const currentState = api.getColumnState();

  // 2. Update column definitions
  api.setGridOption('columnDefs', newDefs);

  // 3. Wait for columns to be created, then restore state
  setTimeout(() => {
    try {
      api.applyColumnState({
        state: currentState,
        applyOrder: true,
      });
    } catch (err) {
      console.warn('Could not restore all column state:', err);
    }
  }, 100);
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

const TreeDataGrid: React.FC = () => {
  const gridRef = useRef<AgGridReact>(null);
  const [columnDefs, setColumnDefs] = useState<(ColDef | ColGroupDef)[]>([]);
  const currentSchemaVersionRef = useRef<number | null>(null);

  // Store column index map for accessing array data by index
  const columnIndexMapRef = useRef<Map<string, number>>(new Map());

  // Store row data as arrays (not objects) for performance
  const [rowData, setRowData] = useState<any[][]>([]);

  // Default column definition
  const defaultColDef: ColDef = {
    resizable: true,
    sortable: true,
    filter: true,
    flex: 1,
  };

  /**
   * Get row ID from route (unique identifier)
   * Route is always the first column in our array format
   */
  const getRowId = useCallback((params: GetRowIdParams) => {
    const routeIndex = columnIndexMapRef.current.get('route');
    if (routeIndex !== undefined && params.data) {
      return params.data[routeIndex];
    }
    return '';
  }, []);

  /**
   * Get data path for tree structure
   * Split route by / to create hierarchy path
   */
  const getDataPath = useCallback((data: any[]) => {
    const routeIndex = columnIndexMapRef.current.get('route');
    if (routeIndex !== undefined && data) {
      const route = data[routeIndex];
      return route ? String(route).split('/') : [];
    }
    return [];
  }, []);

  /**
   * Fetch data from server
   */
  const fetchData = useCallback(async () => {
    try {
      console.log('[TreeData] Fetching data from server');

      const response = await fetch('/api/gridRows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      if (!response.ok) {
        throw new Error(`Server returned ${response.status}`);
      }

      const data: ServerResponse = await response.json();
      console.log('[TreeData] Received', data.rows.data.length, 'rows, schemaVersion:', data.meta.schemaVersion);

      // Build column index map for fast array access
      const newColumnIndexMap = new Map<string, number>();
      data.rows.columns.forEach((colName, index) => {
        newColumnIndexMap.set(colName, index);
      });
      columnIndexMapRef.current = newColumnIndexMap;

      // Check if schema version changed OR if this is the first load
      const isFirstLoad = currentSchemaVersionRef.current === null;
      const schemaChanged =
        !isFirstLoad &&
        currentSchemaVersionRef.current !== data.meta.schemaVersion;

      if (isFirstLoad || schemaChanged) {
        console.log(
          '[TreeData] Building columns:',
          isFirstLoad ? 'First load' : `Schema version changed: ${currentSchemaVersionRef.current} → ${data.meta.schemaVersion}`
        );

        // Rebuild column definitions with columnIndexMap
        const newColDefs = buildColDefs(data.meta, newColumnIndexMap);

        // Update columns while preserving user state
        if (gridRef.current?.api && !isFirstLoad) {
          updateColumnsPreservingState(gridRef.current.api, newColDefs);
        } else {
          setColumnDefs(newColDefs);
        }
      }

      // Update stored schema version
      currentSchemaVersionRef.current = data.meta.schemaVersion;

      // Set row data as arrays (not objects) - AG Grid will use valueGetters to access values
      setRowData(data.rows.data);
    } catch (error) {
      console.error('[TreeData] Error fetching data:', error);
    }
  }, []);

  /**
   * Grid ready event
   */
  const onGridReady = useCallback((params: GridReadyEvent) => {
    console.log('[Grid] Grid ready, fetching initial data');
    fetchData();
  }, [fetchData]);

  /**
   * Handle refresh button click
   */
  const onRefresh = useCallback(() => {
    console.log('[TreeData] Refresh triggered');
    fetchData();
  }, [fetchData]);

  /**
   * Cell renderer for tree column to show derived label
   */
   const treeInnerRenderer = useCallback((params: any) => {
     const encoded = String(params.node?.key ?? '');
     try {
       return decodeURIComponent(encoded);
     } catch {
       return encoded; // if it's not valid percent-encoding, just show raw
     }
   }, []);

  return (
    <div style={{ width: '100%', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '10px', borderBottom: '1px solid #ddd' }}>
        <h2 style={{ margin: '0 0 10px 0' }}>Tree Data Grid (Route-Based Hierarchy)</h2>
        <button
          onClick={onRefresh}
          style={{
            padding: '8px 16px',
            backgroundColor: '#007bff',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          Refresh Data
        </button>
      </div>

      <div className="ag-theme-alpine" style={{ flex: 1, width: '100%' }}>
        <AgGridReact
          ref={gridRef}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          rowData={rowData}
          treeData={true}
          animateRows={false}
          groupDefaultExpanded={0}
          suppressFieldDotNotation={false}
          getRowId={getRowId}
          getDataPath={getDataPath}
          autoGroupColumnDef={{
            headerName: 'Route',
            minWidth: 300,
            pinned: 'left',
            cellRendererParams: {
              suppressCount: false,
              innerRenderer: treeInnerRenderer,
            },
          }}
          onGridReady={onGridReady}
        />
      </div>
    </div>
  );
};

export default TreeDataGrid;

