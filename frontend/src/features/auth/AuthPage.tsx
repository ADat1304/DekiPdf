// Lucian UX/UI Prompt #403 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#403
// Lucian UX/UI Prompt #404 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#404
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BookOpen, FlaskConical, LogIn, UserPlus } from 'lucide-react';
import type { AuthConfig, AuthTokenResponse } from '../../types/erd';
import { fetchAuthConfig, googleAuthApi, loginApi, registerApi, setAuthToken } from '../../shared/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { ThemeToggleButton } from '../../shared/components/ThemeToggleButton';
import { SlidingPillTabs } from '../../shared/components/SlidingPillTabs';
import './auth-lucian.css';

interface AuthPageProps {
  mode: 'login' | 'register';
}

type FieldKey = 'name' | 'email' | 'password';

// Shared public account created by backend/app/seed_demo.py; keep both in sync.
const DEMO_LOGIN = { email: 'demo@dekipdf.local', password: 'dekipdf-demo' };

const STRENGTH_LABELS = ['', 'Yếu', 'Trung bình', 'Mạnh', 'Rất mạnh'];

export const AuthPage: React.FC<AuthPageProps> = ({ mode }) => {
  const navigate = useNavigate();
  const uid = useId();
  const { setAuthenticatedUser } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [focusedField, setFocusedField] = useState<FieldKey | null>(null);
  const [errorField, setErrorField] = useState<FieldKey | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [submitState, setSubmitState] = useState<'idle' | 'busy' | 'ok'>('idle');
  const [liveStatus, setLiveStatus] = useState('');
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setError(null);
    setErrorField(null);
    setSubmitState('idle');
    setShowPassword(false);
  }, [mode]);

  useEffect(() => {
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, []);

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
          setSubmitState('busy');
          setError(null);
          try {
            const res = await googleAuthApi(response.credential);
            setAuthToken(res.access_token);
            setAuthenticatedUser(res.user);
          } catch (err) {
            setSubmitState('idle');
            setError(err instanceof Error ? err.message : 'Đăng nhập Google thất bại.');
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

  // #404 Password strength rules & 4-segment meter (register mode)
  const pwRules = useMemo(() => {
    const hasMinLen = password.length >= 6;
    const hasDigit = /\d/.test(password);
    const hasUpperOrSym = /[A-Z]/.test(password) || /[^A-Za-z0-9\s]/.test(password);
    const hasLong = password.length >= 10;
    const score = password
      ? Math.max(1, (hasMinLen ? 1 : 0) + (hasDigit ? 1 : 0) + (hasUpperOrSym ? 1 : 0) + (hasLong ? 1 : 0))
      : 0;
    return { hasMinLen, hasDigit, hasUpperOrSym, score };
  }, [password]);

  const registerReady =
    mode !== 'register' ||
    (displayName.trim().length > 0 && /\S+@\S+\.\S+/.test(email.trim()) && pwRules.hasMinLen);

  const prevReadyRef = useRef(false);
  const [justWoke, setJustWoke] = useState(false);
  useEffect(() => {
    if (mode === 'register' && registerReady && !prevReadyRef.current) {
      setJustWoke(true);
    } else if (!registerReady) {
      setJustWoke(false);
    }
    prevReadyRef.current = registerReady;
  }, [mode, registerReady]);

  const triggerFieldError = (field: FieldKey, message: string) => {
    setErrorField(field);
    setError(message);
    setShakeTick((n) => n + 1);
    setLiveStatus(message);
    const targetRef =
      field === 'name' ? nameInputRef : field === 'email' ? emailInputRef : passwordInputRef;
    targetRef.current?.focus({ preventScroll: true });
  };

  const finishAuth = (res: AuthTokenResponse) => {
    setAuthToken(res.access_token);
    setSubmitState('ok');
    setLiveStatus(mode === 'register' ? 'Đăng ký thành công' : 'Đăng nhập thành công');

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    successTimerRef.current = setTimeout(
      () => setAuthenticatedUser(res.user),
      reducedMotion ? 80 : 520,
    );
  };

  const handleDemoLogin = async () => {
    setError(null);
    setErrorField(null);
    setSubmitState('busy');
    setLiveStatus('Đang vào tài khoản dùng thử...');
    try {
      finishAuth(await loginApi(DEMO_LOGIN));
    } catch (err) {
      setSubmitState('idle');
      setLiveStatus('');
      setError(`Không vào được tài khoản dùng thử: ${err instanceof Error ? err.message : 'lỗi không xác định.'}`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitState !== 'idle') return;

    const trimmedEmail = email.trim();
    if (mode === 'register' && !displayName.trim()) {
      triggerFieldError('name', 'Vui lòng nhập tên hiển thị của bạn.');
      return;
    }
    if (!/\S+@\S+\.\S+/.test(trimmedEmail)) {
      triggerFieldError('email', 'Vui lòng kiểm tra lại định dạng email.');
      return;
    }
    if (mode === 'register' && password.length < 6) {
      triggerFieldError('password', 'Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (!password) {
      triggerFieldError('password', 'Vui lòng nhập mật khẩu.');
      return;
    }

    setError(null);
    setErrorField(null);
    setFocusedField(null);
    setSubmitState('busy');
    setLiveStatus(mode === 'register' ? 'Đang tạo tài khoản...' : 'Đang xác thực...');

    try {
      const res =
        mode === 'register'
          ? await registerApi({
            email: trimmedEmail,
            password,
            display_name: displayName.trim() || trimmedEmail.split('@')[0],
          })
          : await loginApi({
            email: trimmedEmail,
            password,
          });
      finishAuth(res);
    } catch (err) {
      setSubmitState('idle');
      const msg = err instanceof Error ? err.message : 'Xác thực thất bại.';
      const target: FieldKey = msg.toLowerCase().includes('email') ? 'email' : 'password';
      triggerFieldError(target, msg);
    }
  };

  const nameId = `${uid}-name`;
  const emailId = `${uid}-email`;
  const passwordId = `${uid}-password`;
  const msgId = `${uid}-msg`;

  return (
    <div className="auth-page">
      <div className="auth-card ux">
        <div className="auth-brand">
          <div className="brand-logo">DP</div>
          <div style={{ flex: 1 }}>
            <h1>DekiPdf</h1>
            <p>Học tiếng Anh từ PDF &amp; Ôn tập Flashcard SRS</p>
          </div>
          <ThemeToggleButton />
        </div>

        <SlidingPillTabs
          ariaLabel="Chọn chế độ đăng nhập hoặc đăng ký"
          fullWidth
          activeId={mode}
          onChange={(nextMode) => navigate(nextMode === 'register' ? '/register' : '/login')}
          items={[
            {
              id: 'login',
              label: (
                <>
                  <LogIn size={14} /> Đăng nhập
                </>
              ),
            },
            {
              id: 'register',
              label: (
                <>
                  <UserPlus size={14} /> Đăng ký
                </>
              ),
            },
          ]}
        />

        <form className="u403-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
          {mode === 'register' && (
            <div
              key={`name-${errorField === 'name' ? shakeTick : 0}`}
              className={`u403-f ${focusedField === 'name' ? 'is-f' : ''} ${focusedField === 'name' || displayName ? 'is-up' : ''} ${errorField === 'name' ? 'is-err is-shake' : ''}`}
            >
              <input
                ref={nameInputRef}
                id={nameId}
                className="u403-in"
                type="text"
                value={displayName}
                autoComplete="name"
                aria-invalid={errorField === 'name' || undefined}
                aria-describedby={errorField === 'name' ? msgId : undefined}
                onFocus={() => setFocusedField('name')}
                onBlur={() => setFocusedField((f) => (f === 'name' ? null : f))}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (errorField === 'name') {
                    setErrorField(null);
                    setError(null);
                  }
                }}
              />
              <label htmlFor={nameId}>Tên hiển thị</label>
            </div>
          )}

          <div
            key={`email-${errorField === 'email' ? shakeTick : 0}`}
            className={`u403-f ${focusedField === 'email' ? 'is-f' : ''} ${focusedField === 'email' || email ? 'is-up' : ''} ${errorField === 'email' ? 'is-err is-shake' : ''}`}
          >
            <input
              ref={emailInputRef}
              id={emailId}
              className="u403-in"
              type="email"
              spellCheck={false}
              value={email}
              autoComplete="email"
              aria-invalid={errorField === 'email' || undefined}
              aria-describedby={errorField === 'email' ? msgId : undefined}
              onFocus={() => setFocusedField('email')}
              onBlur={() => setFocusedField((f) => (f === 'email' ? null : f))}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorField === 'email') {
                  setErrorField(null);
                  setError(null);
                }
              }}
            />
            <label htmlFor={emailId}>Email</label>
          </div>

          <div
            key={`pw-${errorField === 'password' ? shakeTick : 0}`}
            className={`u403-f u403-pw ${focusedField === 'password' ? 'is-f' : ''} ${focusedField === 'password' || password ? 'is-up' : ''} ${errorField === 'password' ? 'is-err is-shake' : ''}`}
          >
            <input
              ref={passwordInputRef}
              id={passwordId}
              className="u403-in"
              type={showPassword ? 'text' : 'password'}
              value={password}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              aria-invalid={errorField === 'password' || undefined}
              aria-describedby={errorField === 'password' ? msgId : undefined}
              onFocus={() => setFocusedField('password')}
              onBlur={() => setFocusedField((f) => (f === 'password' ? null : f))}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errorField === 'password') {
                  setErrorField(null);
                  setError(null);
                }
              }}
            />
            <label htmlFor={passwordId}>Mật khẩu</label>
            <button
              type="button"
              className="u403-eye"
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <g className="lid">
                  <path d="M2 10s3-5.2 8-5.2S18 10 18 10s-3 5.2-8 5.2S2 10 2 10z" />
                  <circle cx="10" cy="10" r="2.4" />
                </g>
                <g className="lash">
                  <path d="M3 10.4c2 2.4 4.4 3.4 7 3.4s5-1 7-3.4M6 13l-1 1.6M10 14v1.8M14 13l1 1.6" />
                </g>
              </svg>
            </button>
          </div>

          {mode === 'register' && (
            <div className="u404-block" data-lv={pwRules.score}>
              <div className="u404-st">
                <div
                  className="u404-bars"
                  role="meter"
                  aria-label="Độ mạnh mật khẩu"
                  aria-valuemin={0}
                  aria-valuemax={4}
                  aria-valuenow={pwRules.score}
                  aria-valuetext={STRENGTH_LABELS[pwRules.score] || 'Chưa nhập'}
                >
                  {[0, 1, 2, 3].map((idx) => (
                    <i key={idx} className={idx < pwRules.score ? 'is-on' : undefined} />
                  ))}
                </div>
                <em>{STRENGTH_LABELS[pwRules.score]}</em>
              </div>
              <ul className="u404-rules">
                <li className={pwRules.hasMinLen ? 'is-ok' : undefined}>
                  <svg viewBox="0 0 18 18" aria-hidden="true">
                    <circle cx="9" cy="9" r="8" />
                    <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
                  </svg>
                  <span>Tối thiểu 6 ký tự (bắt buộc)</span>
                </li>
                <li className={pwRules.hasDigit ? 'is-ok' : undefined}>
                  <svg viewBox="0 0 18 18" aria-hidden="true">
                    <circle cx="9" cy="9" r="8" />
                    <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
                  </svg>
                  <span>Có chứa chữ số (0–9)</span>
                </li>
                <li className={pwRules.hasUpperOrSym ? 'is-ok' : undefined}>
                  <svg viewBox="0 0 18 18" aria-hidden="true">
                    <circle cx="9" cy="9" r="8" />
                    <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
                  </svg>
                  <span>Có chữ in hoa hoặc ký tự đặc biệt</span>
                </li>
              </ul>
            </div>
          )}

          <p id={msgId} className={`u403-msg ${error ? 'is-on' : ''}`} aria-live="polite">
            {error || ''}
          </p>

          <button
            type="submit"
            className={`u403-go ${submitState === 'busy' ? 'is-busy' : ''} ${submitState === 'ok' ? 'is-ok' : ''} ${mode === 'register' && !registerReady ? 'is-asleep' : ''} ${justWoke && submitState === 'idle' ? 'is-awake' : ''}`}
            disabled={submitState !== 'idle'}
            aria-busy={submitState === 'busy' || undefined}
          >
            <span>{mode === 'register' ? 'Tạo tài khoản mới' : 'Đăng nhập'}</span>
            <i aria-hidden="true" />
            <svg viewBox="0 0 22 22" aria-hidden="true">
              <path d="M5.5 11.5l4 4L17 7.5" />
            </svg>
          </button>

          <p className="u403-live" role="status">
            {liveStatus}
          </p>
        </form>

        <div className="auth-divider">
          <span>hoặc</span>
        </div>

        {mode === 'login' && (
          <button
            type="button"
            className="btn-secondary-full"
            disabled={submitState !== 'idle'}
            onClick={() => void handleDemoLogin()}
          >
            <FlaskConical size={15} aria-hidden="true" /> Dùng thử với tài khoản demo
          </button>
        )}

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
