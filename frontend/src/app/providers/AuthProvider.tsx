import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import type { AuthUser } from '../../types/erd';
import { checkBackendHealth, clearAuthToken, fetchCurrentUser } from '../../shared/api';
import { useToast } from './ToastProvider';
import { oneSignalLogin, oneSignalLogout } from '../../shared/services/oneSignal';

export interface BackendInfo {
  db: string;
  storage: string;
  ocr: boolean;
  /** 0 = unlimited */
  maxPdfMb: number;
}

interface AuthContextValue {
  currentUser: AuthUser | null;
  authChecked: boolean;
  backendDefaultProvider: string;
  backendInfo: BackendInfo | null;
  setAuthenticatedUser: (user: AuthUser) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [backendDefaultProvider, setBackendDefaultProvider] = useState('heuristic');
  const [backendInfo, setBackendInfo] = useState<BackendInfo | null>(null);

  const logout = useCallback(() => {
    clearAuthToken();
    setCurrentUser(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  const setAuthenticatedUser = useCallback(
    (user: AuthUser) => {
      setCurrentUser(user);
      navigate('/dashboard', { replace: true });
      pushToast('success', `Chào mừng ${user.display_name}!`);
    },
    [navigate, pushToast],
  );

  useEffect(() => {
    if (currentUser) oneSignalLogin(currentUser.id);
    else if (authChecked) oneSignalLogout();
  }, [currentUser, authChecked]);

  useEffect(() => {
    const onUnauthorized = () => {
      logout();
      pushToast('info', 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    };
    window.addEventListener('dekipdf:unauthorized', onUnauthorized);
    return () => window.removeEventListener('dekipdf:unauthorized', onUnauthorized);
  }, [logout, pushToast]);

  useEffect(() => {
    let active = true;
    async function bootAuth() {
      const [health, me] = await Promise.all([checkBackendHealth(), fetchCurrentUser()]);
      if (!active) return;
      if (health) {
        setBackendDefaultProvider(health.default_provider);
        setBackendInfo({
          db: health.db_dialect || 'mysql',
          storage: health.storage_mode || 'local',
          ocr: Boolean(health.ocr_available),
          maxPdfMb: health.max_pdf_upload_mb ?? 0,
        });
      }
      setCurrentUser(me);
      setAuthChecked(true);
    }
    void bootAuth();
    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        authChecked,
        backendDefaultProvider,
        backendInfo,
        setAuthenticatedUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
