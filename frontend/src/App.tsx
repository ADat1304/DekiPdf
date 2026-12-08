import React from 'react';
import { ErrorBoundary } from './app/ErrorBoundary';
import { ToastProvider } from './app/providers/ToastProvider';
import { PreferencesProvider } from './app/providers/PreferencesProvider';
import { AuthProvider } from './app/providers/AuthProvider';
import { DocumentsProvider } from './app/providers/DocumentsProvider';
import { AppRouter } from './app/AppRouter';

export const App: React.FC = () => (
  <ErrorBoundary>
    <ToastProvider>
      <PreferencesProvider>
        <AuthProvider>
          <DocumentsProvider>
            <AppRouter />
          </DocumentsProvider>
        </AuthProvider>
      </PreferencesProvider>
    </ToastProvider>
  </ErrorBoundary>
);

export default App;
