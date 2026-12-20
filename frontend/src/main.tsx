import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import 'pdfjs-dist/web/pdf_viewer.css';
import './styles/index.css';
import App from './App';
import { initOneSignal } from './shared/services/oneSignal';

initOneSignal();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
