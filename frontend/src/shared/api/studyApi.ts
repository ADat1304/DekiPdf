import type {
  DocumentStudyDeck,
  FlashcardDraft,
  PronunciationInfo,
  StudyFilter,
  StudyOverview,
  StudyRating,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export async function fetchStudyOverview(): Promise<StudyOverview> {
  const res = await authFetch('/api/v1/study/overview');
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

export async function submitCardReview(cardId: string, rating: StudyRating): Promise<void> {
  const res = await authFetch(`/api/v1/study/cards/${cardId}/review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rating }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu kết quả ôn tập'));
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
