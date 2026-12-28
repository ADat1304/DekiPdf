import React, { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { forgotPasswordApi, resetPasswordApi, setAuthToken } from '../../shared/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { BrandMark } from '../../shared/components/BrandLogo';
import { ThemeToggleButton } from '../../shared/components/ThemeToggleButton';

const MIN_PASSWORD = 6;

const ResetCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="auth-page">
    <div className="auth-card ux">
      <div className="auth-brand">
        <BrandMark />
        <div style={{ flex: 1 }}>
          <h1>{title}</h1>
          <p>DekiPdf</p>
        </div>
        <ThemeToggleButton />
      </div>
      {children}
    </div>
  </div>
);

export const ForgotPasswordPage: React.FC = () => {
  const typedEmail = (useLocation().state as { email?: string } | null)?.email ?? '';
  const [email, setEmail] = useState(typedEmail);
  const [status, setStatus] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (status === 'busy') return;
    setError(null);
    setStatus('busy');
    try {
      await forgotPasswordApi(email.trim());
      setStatus('sent');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Không gửi được yêu cầu.');
    }
  };

  return (
    <ResetCard title="Quên mật khẩu">
      {status === 'sent' ? (
        <div className="auth-reset-form" role="status">
          <p>
            Nếu <strong>{email.trim()}</strong> đã đăng ký DekiPdf, bạn sẽ nhận được email chứa liên kết đặt lại mật
            khẩu trong vài phút. Liên kết có hiệu lực 30 phút.
          </p>
          <p>Không thấy email? Hãy kiểm tra cả mục Thư rác.</p>
        </div>
      ) : (
        <form className="auth-reset-form" onSubmit={(e) => void handleSubmit(e)}>
          <p>Nhập email bạn dùng để đăng nhập. Chúng tôi sẽ gửi liên kết để bạn đặt mật khẩu mới.</p>
          <label className="auth-field">
            Email
            <span className="auth-input-wrap">
              <input
                type="email"
                required
                autoFocus
                autoComplete="email"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </span>
          </label>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary-full" disabled={status === 'busy'}>
            {status === 'busy' ? 'Đang gửi...' : 'Gửi liên kết'}
          </button>
        </form>
      )}
      <div className="auth-reset-form">
        <Link className="auth-forgot-link" to="/login">
          Quay lại đăng nhập
        </Link>
      </div>
    </ResetCard>
  );
};

export const ResetPasswordPage: React.FC = () => {
  const { setAuthenticatedUser } = useAuth();
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('token') ?? '';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : 'Liên kết đặt lại mật khẩu không đầy đủ.');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (password !== repeat) {
      setError('Hai mật khẩu chưa giống nhau.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await resetPasswordApi({ token, password });
      setAuthToken(res.access_token);
      setAuthenticatedUser(res.user);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Không đặt lại được mật khẩu.');
    }
  };

  return (
    <ResetCard title="Đặt mật khẩu mới">
      <form className="auth-reset-form" onSubmit={(e) => void handleSubmit(e)}>
        {token && (
          <>
            <label className="auth-field">
              Mật khẩu mới (tối thiểu {MIN_PASSWORD} ký tự)
              <span className="auth-input-wrap">
                <input
                  type="password"
                  required
                  autoFocus
                  minLength={MIN_PASSWORD}
                  maxLength={128}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </span>
            </label>
            <label className="auth-field">
              Nhập lại mật khẩu mới
              <span className="auth-input-wrap">
                <input
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="new-password"
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </span>
            </label>
          </>
        )}
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        {token && (
          <button type="submit" className="btn-primary-full" disabled={busy}>
            {busy ? 'Đang lưu...' : 'Đổi mật khẩu và đăng nhập'}
          </button>
        )}
        <Link className="auth-forgot-link" to="/forgot-password">
          Gửi lại liên kết khác
        </Link>
      </form>
    </ResetCard>
  );
};
