import type {
  DailySynthesisCompleteResult,
  DailySynthesisPayload,
  DashboardToday,
} from '../../types/erd';
import { authFetch, parseError } from './client';

/** Returns user's local calendar date as YYYY-MM-DD (never UTC slice). */
export function getLocalDateIso(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function fetchDashboardToday(date: string = getLocalDateIso()): Promise<DashboardToday> {
  const res = await authFetch(`/api/v1/dashboard/today?date=${encodeURIComponent(date)}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải bảng điều khiển hôm nay'));
  return (await res.json()) as DashboardToday;
}

export async function addDeckToDailyPlan(
  vocabFileId: string,
  date: string = getLocalDateIso(),
): Promise<DashboardToday> {
  const res = await authFetch('/api/v1/dashboard/today/decks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, vocab_file_id: vocabFileId }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi thêm bài vào lộ trình hôm nay'));
  return (await res.json()) as DashboardToday;
}

export async function removeDeckFromDailyPlan(
  vocabFileId: string,
  date: string = getLocalDateIso(),
): Promise<DashboardToday> {
  const res = await authFetch(
    `/api/v1/dashboard/today/decks/${encodeURIComponent(vocabFileId)}?date=${encodeURIComponent(date)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi gỡ bài khỏi lộ trình hôm nay'));
  return (await res.json()) as DashboardToday;
}

export async function fetchDailySynthesis(
  date: string = getLocalDateIso(),
): Promise<DailySynthesisPayload> {
  const res = await authFetch(`/api/v1/dashboard/today/synthesis?date=${encodeURIComponent(date)}`);
  if (!res.ok) throw new Error(await parseError(res, 'Chưa thể mở bài tổng hợp cuối buổi'));
  return (await res.json()) as DailySynthesisPayload;
}

export async function completeDailySynthesis(
  date: string = getLocalDateIso(),
): Promise<DailySynthesisCompleteResult> {
  const res = await authFetch('/api/v1/dashboard/today/synthesis/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi hoàn thành check-in hôm nay'));
  return (await res.json()) as DailySynthesisCompleteResult;
}
