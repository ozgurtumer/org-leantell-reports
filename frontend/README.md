# Tree Data Grid - AG Grid Enterprise

A React TypeScript implementation of AG Grid Enterprise with Tree Data model for hierarchical route-based data.

## Features

- ✅ **Route-based hierarchy** - Uses `route/parentRoute` strings for tree structure
- ✅ **Nested pivot columns** - Dynamic column groups from server metadata
- ✅ **Server-aggregated values** - No client-side aggregation
- ✅ **Schema versioning** - Automatic column rebuild with state preservation
- ✅ **Derived labels** - Clean display labels from route segments

## Quick Start

```bash
# Install dependencies
npm install

# Start development server
npm run react:dev
```

Open http://localhost:3000

## Project Structure

```
frontend/
├── src/
│   ├── TreeDataGrid.tsx      # Main grid component
│   ├── TreeDataDemo.tsx       # Demo wrapper
│   ├── mockTreeDataAPI.ts     # Mock API
│   ├── main.tsx               # Entry point
│   └── sample/
│       └── sample.json        # Sample data
├── package.json
├── tsconfig.json
├── vite.config.ts
└── index.html
```

## Data Structure

### Request: POST /api/gridRows
```json
{
  "startRow": 0,
  "endRow": 100
}
```

### Response
```json
{
  "meta": {
    "schemaVersion": 51,
    "columns": [
      { "id": "delta", "name": "Delta", "type": "number", "pinned": "left" }
    ],
    "pivot": {
      "routes": ["AccountA.Book1", "AccountA.Book2"],
      "measures": [
        { "id": "mv", "name": "MV", "type": "number" }
      ]
    }
  },
  "rows": [
    {
      "route": "IT:Cash",
      "parentRoute": null,
      "hasChildren": true,
      "market": "GLOBAL",
      "delta": 0,
      "AccountA": {
        "Book1": { "mv": 1500000, "benchmarkMV": 1500000 }
      }
    }
  ]
}
```

## Key Concepts

### Route-Based Hierarchy
- `route`: Unique row ID (e.g., "IT:Cash/CCY:USD/INST:CASH_USD_001")
- `parentRoute`: Parent's route or null for roots
- Path segments split by `/`
- Labels derived from last segment, prefixes stripped

### Pivot Columns
- Server defines pivot routes: "AccountA.Book1"
- Creates nested column groups: AccountA → Book1 → [MV, Benchmark MV]
- Data uses nested objects matching the dot notation

### Tree Data Mode
```typescript
treeData: true
getRowId: (params) => params.data.route
getDataPath: (data) => data.route.split('/')
```

## Development

### Mock API
The mock API intercepts `/api/gridRows` and returns data from `sample.json`.

### Connect to Real Backend
Remove mock API setup in `TreeDataDemo.tsx`:
```typescript
// setupTreeDataMockAPI(); // Comment this out
```

Implement your backend to return the expected JSON structure.

## License

AG Grid Enterprise requires a license. This project uses a trial license key.

## Requirements

- React 18+
- TypeScript 5+
- AG Grid Enterprise 35+
- Node.js 20+

