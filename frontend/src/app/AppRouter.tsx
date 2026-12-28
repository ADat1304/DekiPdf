import React, { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './providers/AuthProvider';
import { AppShell } from './AppShell';
import { AuthPage } from '../features/auth/AuthPage';
import { ForgotPasswordPage, ResetPasswordPage } from '../features/auth/PasswordResetPages';
import { OpenReader } from '../features/reader/board/OpenReader';
import { LibraryPage } from '../features/library/LibraryPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { LoadingSpinner } from '../shared/components/ApiLoadingIndicator';

const DashboardPage = lazy(() => import('../features/dashboard/DashboardPage'));
const DailySynthesisPage = lazy(() => import('../features/dashboard/DailySynthesisPage'));
const BoardPage = lazy(() => import('../features/reader/board/BoardPage'));
const ReviewPage = lazy(() => import('../features/review/ReviewPage'));
const StudyRoutes = lazy(() => import('../features/study/StudyRoutes'));

const RouteFallback: React.FC = () => (
  <div className="welcome-screen">
    <div className="empty-state-lg">
      <LoadingSpinner size={28} label="Đang tải..." />
    </div>
  </div>
);

export const AppRouter: React.FC = () => {
  const { currentUser, authChecked } = useAuth();

  if (!authChecked) {
    return (
      <div className="auth-page">
        <div className="auth-loading-card">
          <LoadingSpinner size={22} label="Đang kiểm tra phiên đăng nhập..." />
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* an emailed link must also work in a browser that is still signed in */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route element={<AppShell />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/dashboard/synthesis" element={<DailySynthesisPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/reader/:docId" element={<OpenReader />} />
          <Route path="/board/:boardId" element={<BoardPage />} />
          <Route path="/review/:docId" element={<ReviewPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/study/*" element={<StudyRoutes />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
};
