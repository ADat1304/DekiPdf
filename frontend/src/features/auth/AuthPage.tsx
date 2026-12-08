import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BookOpen, LogIn, Mail, Lock, User as UserIcon, UserPlus } from 'lucide-react';
import type { AuthConfig } from '../../types/erd';
import { fetchAuthConfig, googleAuthApi, loginApi, registerApi, setAuthToken } from '../../shared/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { ThemeToggleButton } from '../../shared/components/ThemeToggleButton';

interface AuthPageProps {
  mode: 'login' | 'register';
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: string;
              size?: string;
              width?: number;
              text?: string;
              shape?: string;
              locale?: string;
            },
          ) => void;
        };
      };
    };
  }
}

export const AuthPage: React.FC<AuthPageProps> = ({ mode }) => {
  const navigate = useNavigate();
  const { setAuthenticatedUser } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setError(null);
  }, [mode]);

  useEffect(() => {
    let active = true;
    fetchAuthConfig().then((cfg) => {
      if (active) setAuthConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!authConfig?.google_enabled || !authConfig.google_client_id) return;
    const clientId = authConfig.google_client_id;

    const renderGoogleButton = () => {
      const gsi = window.google?.accounts?.id;
      const container = googleBtnRef.current;
      if (!gsi || !container) return;
      container.innerHTML = '';
      gsi.initialize({
        client_id: clientId,
        callback: async (response) => {
          if (!response.credential) {
            setError('Không nhận được mã xác thực từ Google.');
            return;
          }
          setIsSubmitting(true);
          setError(null);
          try {
            const res = await googleAuthApi(response.credential);
            setAuthToken(res.access_token);
            setAuthenticatedUser(res.user);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Đăng nhập Google thất bại.');
          } finally {
            setIsSubmitting(false);
          }
        },
      });
      gsi.renderButton(container, {
        theme: 'outline',
        size: 'large',
        width: 340,
        text: mode === 'register' ? 'signup_with' : 'continue_with',
        shape: 'rectangular',
        locale: 'vi',
      });
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existingScript) {
      existingScript.addEventListener('load', renderGoogleButton, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = renderGoogleButton;
    document.head.appendChild(script);
  }, [authConfig, mode, setAuthenticatedUser]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await registerApi({
              email: email.trim(),
              password,
              display_name: displayName.trim() || email.trim().split('@')[0],
            })
          : await loginApi({
              email: email.trim(),
              password,
            });
      setAuthToken(res.access_token);
      setAuthenticatedUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xác thực thất bại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-logo">DP</div>
          <div style={{ flex: 1 }}>
            <h1>DekiPdf</h1>
            <p>Học tiếng Anh từ PDF &amp; Ôn tập Flashcard SRS</p>
          </div>
          <ThemeToggleButton />
        </div>

        <div className="auth-mode-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-mode-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => navigate('/login')}
          >
            <LogIn size={14} /> Đăng nhập
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`auth-mode-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => navigate('/register')}
          >
            <UserPlus size={14} /> Đăng ký
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label className="auth-field">
              <span>Tên hiển thị</span>
              <div className="auth-input-wrap">
                <UserIcon size={15} />
                <input
                  type="text"
                  placeholder="VD: Minh Anh"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  autoComplete="name"
                />
              </div>
            </label>
          )}

          <label className="auth-field">
            <span>Email</span>
            <div className="auth-input-wrap">
              <Mail size={15} />
              <input
                type="email"
                placeholder="ban@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
          </label>

          <label className="auth-field">
            <span>Mật khẩu</span>
            <div className="auth-input-wrap">
              <Lock size={15} />
              <input
                type="password"
                placeholder={mode === 'register' ? 'Tối thiểu 6 ký tự' : 'Nhập mật khẩu'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={mode === 'register' ? 6 : 1}
                required
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            </div>
          </label>

          {error && <div className="auth-error">{error}</div>}

          <button type="submit" className="btn-primary-sm auth-submit-btn" disabled={isSubmitting}>
            {isSubmitting
              ? 'Đang xử lý...'
              : mode === 'register'
                ? 'Tạo tài khoản mới'
                : 'Đăng nhập'}
          </button>
        </form>

        <div className="auth-divider">
          <span>hoặc</span>
        </div>

        <div className="auth-google-section">
          {authConfig?.google_enabled ? (
            <div ref={googleBtnRef} className="auth-google-btn-host" />
          ) : (
            <div className="auth-google-hint">
              <BookOpen size={14} />
              <span>
                Đăng nhập / Đăng ký bằng Google sẽ tự kích hoạt ngay khi thêm{' '}
                <code>GOOGLE_AUTH_CLIENT_ID</code> vào <code>backend/.env</code>.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
