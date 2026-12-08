import type {
  DocumentStudyDeck,
  FlashcardDraft,
  StudyFilter,
  VocabFile,
  VocabFolder,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export async function listVocabFoldersApi(): Promise<VocabFolder[]> {
  const res = await authFetch('/api/v1/vocab/folders');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải danh sách thư mục'));
  return (await res.json()) as VocabFolder[];
}

export async function createVocabFolderApi(payload: {
  name: string;
  description?: string;
}): Promise<VocabFolder> {
  const res = await authFetch('/api/v1/vocab/folders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tạo thư mục'));
  return (await res.json()) as VocabFolder;
}

export async function deleteVocabFolderApi(folderId: string): Promise<void> {
  const res = await authFetch(`/api/v1/vocab/folders/${folderId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa thư mục'));
}

export async function createVocabFileApi(
  folderId: string,
  payload: { name: string; document_id?: string | null },
): Promise<{ file: VocabFile; drive_warning: string | null; imported_count: number }> {
  const res = await authFetch(`/api/v1/vocab/folders/${folderId}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tạo file từ vựng'));
  return (await res.json()) as { file: VocabFile; drive_warning: string | null; imported_count: number };
}

export async function deleteVocabFileApi(fileId: string): Promise<void> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa file từ vựng'));
}

export async function fetchVocabFileStudyDeck(
  fileId: string,
  filter: StudyFilter = 'all',
): Promise<DocumentStudyDeck> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/study-cards?filter=${filter}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải danh sách thẻ của file'));
  return (await res.json()) as DocumentStudyDeck;
}

export async function addCardToVocabFileApi(
  fileId: string,
  payload: { term: string; definition: string; page_number?: number | null },
): Promise<{ card: FlashcardDraft; drive_file_id: string | null; drive_warning: string | null }> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi thêm thẻ vào file'));
  return (await res.json()) as {
    card: FlashcardDraft;
    drive_file_id: string | null;
    drive_warning: string | null;
  };
}

export async function importPdfToVocabFileApi(
  fileId: string,
  docId: string,
): Promise<{ file: VocabFile; drive_warning: string | null; imported_count: number }> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/import-pdf/${docId}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi import thẻ từ PDF'));
  return (await res.json()) as { file: VocabFile; drive_warning: string | null; imported_count: number };
}

export async function removeCardFromVocabFileApi(
  fileId: string,
  cardId: string,
): Promise<{ deleted: boolean; drive_warning: string | null }> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/cards/${cardId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa thẻ khỏi file'));
  return (await res.json()) as { deleted: boolean; drive_warning: string | null };
}

export async function syncVocabFileDriveApi(
  fileId: string,
): Promise<{ file: VocabFile; drive_warning: string | null }> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/sync-drive`, { method: 'POST' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi đồng bộ Google Drive'));
  return (await res.json()) as { file: VocabFile; drive_warning: string | null };
}
