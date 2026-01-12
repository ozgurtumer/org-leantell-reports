import React from 'react';
import ReactDOM from 'react-dom/client';
import ReportSpecEditor from './components/yaml-editor/ReportSpecEditor';

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);

root.render(
  <React.StrictMode>
    <ReportSpecEditor />
  </React.StrictMode>
);

