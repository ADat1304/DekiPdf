import type {
  DocumentStudyDeck,
  FlashcardDraft,
  PronunciationInfo,
  StudyFilter,
  StudyOverview,
  StudyRating,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export async function fetchStudyOverview(studyDate?: string | null): Promise<StudyOverview> {
  const q = studyDate ? `?study_date=${encodeURIComponent(studyDate)}` : '';
  const res = await authFetch(`/api/v1/study/overview${q}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải tổng quan học Flashcard'));
  return (await res.json()) as StudyOverview;
}

export async function fetchStudyDeck(
  docId: string,
  filter: StudyFilter = 'all',
): Promise<DocumentStudyDeck> {
  const url =
    docId === 'all'
      ? `/api/v1/study/cards?filter=${filter}`
      : `/api/v1/documents/${docId}/study-cards?filter=${filter}`;
  const res = await authFetch(url);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải bộ thẻ ôn tập'));
  return (await res.json()) as DocumentStudyDeck;
}

export class LockedDeckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LockedDeckError';
  }
}

export async function submitCardReview(
  cardId: string,
  rating: StudyRating,
  dailyContext?: {
    studyDate: string;
    vocabFileId: string;
    enforceSequentialLock?: boolean;
  } | null,
): Promise<void> {
  const payload = dailyContext
    ? {
        rating,
        study_date: dailyContext.studyDate,
        vocab_file_id: dailyContext.vocabFileId,
        enforce_sequential_lock: dailyContext.enforceSequentialLock ?? true,
      }
    : { rating };
  const res = await authFetch(`/api/v1/study/cards/${cardId}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const msg = await parseError(res, 'Lỗi lưu kết quả ôn tập');
    if (res.status === 409) throw new LockedDeckError(msg);
    throw new Error(msg);
  }
}

export async function createStudyCardApi(payload: {
  document_id?: string | null;
  term: string;
  definition: string;
  page_number?: number | null;
}): Promise<FlashcardDraft> {
  const res = await authFetch('/api/v1/study/cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tạo thẻ bổ sung'));
  return (await res.json()) as FlashcardDraft;
}

export async function logStudySession(params: {
  documentId: string | null;
  mode: 'flip' | 'quiz' | 'write';
  totalCards: number;
  knownCount: number;
}): Promise<void> {
  try {
    await authFetch('/api/v1/study/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        document_id: params.documentId,
        mode: params.mode,
        total_cards: params.totalCards,
        known_count: params.knownCount,
      }),
    });
  } catch {
    // non-critical telemetry
  }
}

export async function fetchPronunciation(term: string): Promise<PronunciationInfo> {
  const res = await authFetch(`/api/v1/study/pronounce?term=${encodeURIComponent(term)}`);
  if (!res.ok) {
    return {
      term,
      ipa_uk: null,
      ipa_us: null,
      audio_uk: null,
      audio_us: null,
      source: 'browser_tts',
    };
  }
  return (await res.json()) as PronunciationInfo;
}
