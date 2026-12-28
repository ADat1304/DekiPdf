import type { AuthTokenResponse, AuthUser, PdfDocument } from '../../types/erd';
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

export interface GdriveStatus {
  oauth_configured: boolean;
  picker_configured?: boolean;
  connected: boolean;
  drive_email: string | null;
  root_folder_id: string | null;
  root_folder_url: string | null;
}

export interface GdrivePickerToken {
  access_token: string;
  developer_key: string;
  app_id: string;
  root_folder_id: string | null;
}

export interface GdriveImportPdfsResponse {
  documents: PdfDocument[];
  imported_count: number;
  restored_count: number;
  skipped_count: number;
  imported_vocab_files?: number;
  imported_vocab_cards?: number;
  warnings: string[];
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

export async function fetchGdrivePickerToken(): Promise<GdrivePickerToken> {
  const res = await authFetch('/api/v1/gdrive/picker-token');
  if (!res.ok) throw new Error(await parseError(res, 'Không thể mở Google Drive Picker'));
  return (await res.json()) as GdrivePickerToken;
}

export async function updateGdriveRootFolderApi(folderId: string): Promise<GdriveStatus> {
  const res = await authFetch('/api/v1/gdrive/root-folder', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder_id: folderId }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không thể cập nhật thư mục gốc Google Drive'));
  return (await res.json()) as GdriveStatus;
}

export async function importPdfsFromGdriveApi(payload: {
  file_ids?: string[];
  folder_id?: string | null;
  auto_ocr?: boolean;
}): Promise<GdriveImportPdfsResponse> {
  const res = await authFetch('/api/v1/gdrive/import-pdfs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      file_ids: payload.file_ids || [],
      folder_id: payload.folder_id || null,
      auto_ocr: payload.auto_ocr ?? true,
    }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không thể nhập file PDF từ Google Drive'));
  return (await res.json()) as GdriveImportPdfsResponse;
}

export async function syncGdriveRootFolderApi(autoOcr = true): Promise<GdriveImportPdfsResponse> {
  const res = await authFetch(`/api/v1/gdrive/sync-root-folder?auto_ocr=${autoOcr ? 'true' : 'false'}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không thể đồng bộ thư mục Google Drive'));
  return (await res.json()) as GdriveImportPdfsResponse;
}
