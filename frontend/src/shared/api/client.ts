const AUTH_TOKEN_KEY = 'dekipdf_access_token';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path;
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // ignore
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: string };
    if (data?.detail) return data.detail;
  } catch {
    // ignore
  }
  if (res.status === 413) {
    return 'File tải lên vượt quá dung lượng cho phép.';
  }
  if (res.status === 429) {
    return 'Bạn thao tác quá nhanh hoặc đã đạt giới hạn lượt dùng hôm nay. Vui lòng thử lại sau.';
  }
  return `${fallback} (${res.status})`;
}

let pendingApiCount = 0;
const pendingListeners = new Set<() => void>();

function notifyPendingListeners(): void {
  pendingListeners.forEach((listener) => listener());
}

export function subscribePendingApi(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

export function getPendingApiCount(): number {
  return pendingApiCount;
}

export async function authFetch(input: string, init?: RequestInit): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  pendingApiCount += 1;
  notifyPendingListeners();
  try {
    const res = await fetch(buildApiUrl(input), { ...init, headers });
    if (res.status === 401 && !input.startsWith('/api/v1/auth/')) {
      clearAuthToken();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('dekipdf:unauthorized'));
      }
    }
    return res;
  } catch (err) {
    // fetch says only "Failed to fetch" when the server cannot be reached
    if (err instanceof TypeError) {
      throw new Error('Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.');
    }
    throw err;
  } finally {
    pendingApiCount = Math.max(0, pendingApiCount - 1);
    notifyPendingListeners();
  }
}
