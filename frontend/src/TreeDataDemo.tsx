import React, { useEffect } from 'react';
import TreeDataGrid from './TreeDataGrid';
import { setupTreeDataMockAPI } from './mockTreeDataAPI';

const TreeDataDemo: React.FC = () => {
  // Setup mock API on mount
  useEffect(() => {
    setupTreeDataMockAPI();
    console.log('[TreeDataDemo] Mock API setup complete');
  }, []);

  return <TreeDataGrid />;
};

export default TreeDataDemo;

