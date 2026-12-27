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
  studyDate?: string | null,
): Promise<DocumentStudyDeck> {
  const qs = new URLSearchParams({ filter });
  if (studyDate) qs.set('study_date', studyDate);
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/study-cards?${qs.toString()}`);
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

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeFileStem(name: string, fallback: string): string {
  return (
    name
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-') || fallback
  );
}

export async function downloadVocabExcelTemplateApi(deckName?: string): Promise<void> {
  const cleanName = deckName?.trim() || '';
  const query = cleanName ? `?deck_name=${encodeURIComponent(cleanName)}` : '';
  const res = await authFetch(`/api/v1/vocab/excel-template${query}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải file Excel mẫu'));
  const filename = cleanName
    ? `${safeFileStem(cleanName, 'dekipdf-vocab')}-template.xlsx`
    : 'dekipdf-vocab-template.xlsx';
  triggerBlobDownload(await res.blob(), filename);
}

export type VocabExcelExportMode = 'with_cards' | 'template';

export async function exportVocabFileExcelApi(
  fileId: string,
  fileName: string,
  mode: VocabExcelExportMode = 'with_cards',
): Promise<void> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/export-excel?mode=${mode}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xuất file Excel'));
  const stem = safeFileStem(fileName, 'dekipdf-flashcards');
  const filename = mode === 'template' ? `${stem}-template.xlsx` : `${stem}.xlsx`;
  triggerBlobDownload(await res.blob(), filename);
}

export async function importExcelToVocabFileApi(
  fileId: string,
  file: File,
): Promise<{
  file: VocabFile;
  drive_warning: string | null;
  imported_count: number;
  skipped_count: number;
}> {
  const form = new FormData();
  form.append('file', file);
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/import-excel`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi nhập từ vựng từ Excel'));
  return (await res.json()) as {
    file: VocabFile;
    drive_warning: string | null;
    imported_count: number;
    skipped_count: number;
  };
}

export async function exportVocabFileZipApi(fileId: string, fileName: string): Promise<void> {
  const res = await authFetch(`/api/v1/vocab/files/${fileId}/export-zip`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xuất bộ thẻ'));
  triggerBlobDownload(await res.blob(), `${safeFileStem(fileName, 'dekipdf-deck')}.zip`);
}

export async function importVocabFileZipApi(
  folderId: string,
  file: File,
): Promise<{ file: VocabFile; drive_warning: string | null; imported_count: number }> {
  const form = new FormData();
  form.append('file', file);
  const res = await authFetch(`/api/v1/vocab/folders/${folderId}/import-zip`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi nhập bộ thẻ từ file .zip'));
  return (await res.json()) as { file: VocabFile; drive_warning: string | null; imported_count: number };
}
