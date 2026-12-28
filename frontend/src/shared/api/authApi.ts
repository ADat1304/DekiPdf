import type { AuthTokenResponse, AuthUser } from '../../types/erd';
import { authFetch, clearAuthToken, getAuthToken, parseError } from './client';

export interface HealthStatus {
  status: string;
  default_provider: string;
  db_dialect?: string;
  storage_mode?: string;
  ocr_available?: boolean;
  max_pdf_upload_mb?: number;
}

export async function checkBackendHealth(): Promise<HealthStatus | null> {
  try {
    const res = await authFetch('/api/v1/health');
    if (!res.ok) return null;
    return (await res.json()) as HealthStatus;
  } catch {
    return null;
  }
}

export async function registerApi(payload: {
  email: string;
  password: string;
  display_name: string;
}): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng ký thất bại'));
  return (await res.json()) as AuthTokenResponse;
}

export async function loginApi(payload: {
  email: string;
  password: string;
}): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng nhập thất bại'));
  return (await res.json()) as AuthTokenResponse;
}

export async function forgotPasswordApi(email: string): Promise<void> {
  const res = await authFetch('/api/v1/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không gửi được yêu cầu'));
}

export async function resetPasswordApi(payload: { token: string; password: string }): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không đặt lại được mật khẩu'));
  return (await res.json()) as AuthTokenResponse;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const token = getAuthToken();
  if (!token) return null;
  try {
    const res = await authFetch('/api/v1/auth/me');
    if (!res.ok) {
      if (res.status === 401) clearAuthToken();
      return null;
    }
    return (await res.json()) as AuthUser;
  } catch {
    return null;
  }
}
