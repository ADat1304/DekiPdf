import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import 'pdfjs-dist/web/pdf_viewer.css';
import './styles/index.css';
import App from './App';
import { initOneSignal } from './shared/services/oneSignal';

initOneSignal();

// Escape in an open dropdown list closes only that list, not the dialog or panel around it
window.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && e.target instanceof HTMLOptionElement) e.stopPropagation();
  },
  true,
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
