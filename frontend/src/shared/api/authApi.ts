import type { AuthConfig, AuthTokenResponse, AuthUser } from '../../types/erd';
import { authFetch, clearAuthToken, getAuthToken, parseError } from './client';

export interface HealthStatus {
  status: string;
  default_provider: string;
  db_dialect?: string;
  storage_mode?: string;
  ocr_available?: boolean;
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

export async function fetchAuthConfig(): Promise<AuthConfig> {
  try {
    const res = await authFetch('/api/v1/auth/config');
    if (!res.ok) return { google_client_id: null, google_enabled: false };
    return (await res.json()) as AuthConfig;
  } catch {
    return { google_client_id: null, google_enabled: false };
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

export async function googleAuthApi(idToken: string): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id_token: idToken }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng nhập Google thất bại'));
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

export interface GdriveStatus {
  oauth_configured: boolean;
  connected: boolean;
  drive_email: string | null;
  root_folder_id: string | null;
  root_folder_url: string | null;
}

export async function fetchGdriveStatus(): Promise<GdriveStatus> {
  const res = await authFetch('/api/v1/gdrive/status');
  if (!res.ok) throw new Error(await parseError(res, 'Không thể kiểm tra trạng thái Google Drive'));
  return (await res.json()) as GdriveStatus;
}

export async function getGdriveAuthorizeUrl(): Promise<string> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const query = origin ? `?frontend_origin=${encodeURIComponent(origin)}` : '';
  const res = await authFetch(`/api/v1/gdrive/authorize${query}`);
  if (!res.ok) throw new Error(await parseError(res, 'Không thể khởi tạo kết nối Google Drive'));
  const data = (await res.json()) as { auth_url: string };
  return data.auth_url;
}

export async function disconnectGdriveApi(): Promise<void> {
  const res = await authFetch('/api/v1/gdrive/disconnect', { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Không thể ngắt kết nối Google Drive'));
}
