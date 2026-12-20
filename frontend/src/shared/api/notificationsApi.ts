import { authFetch, parseError } from './client';

export interface NotificationSettings {
  enabled: boolean;
  morning_time: string;
  evening_time: string;
  timezone: string;
  push_configured?: boolean;
}

export async function fetchNotificationSettings(): Promise<NotificationSettings> {
  const res = await authFetch('/api/v1/notifications/settings');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải cài đặt thông báo'));
  return (await res.json()) as NotificationSettings;
}

export async function updateNotificationSettings(s: NotificationSettings): Promise<NotificationSettings> {
  const { enabled, morning_time, evening_time, timezone } = s;
  const res = await authFetch('/api/v1/notifications/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, morning_time, evening_time, timezone }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu cài đặt thông báo'));
  return (await res.json()) as NotificationSettings;
}

export async function sendTestNotification(): Promise<{ sent: boolean }> {
  const res = await authFetch('/api/v1/notifications/test', { method: 'POST' });
  if (!res.ok) throw new Error(await parseError(res, 'Không gửi được thông báo thử'));
  return (await res.json()) as { sent: boolean };
}
