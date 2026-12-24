import type {
  AnnotationItem,
  DocumentSummary,
  ExtractionBatch,
  FlashcardDraft,
  InkStroke,
  PdfDocument,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export interface DocumentWorkspaceData {
  document: PdfDocument;
  annotations: AnnotationItem[];
  drafts: FlashcardDraft[];
  latest_batch: ExtractionBatch | null;
  ink_strokes?: InkStroke[];
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const res = await authFetch('/api/v1/documents');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải danh sách tài liệu'));
  return (await res.json()) as DocumentSummary[];
}

export async function uploadDocument(params: {
  buffer: ArrayBuffer;
  fileName: string;
  totalPages: number;
  hasTextLayer: boolean;
  autoOcr?: boolean;
}): Promise<{ document: PdfDocument; is_restored: boolean; ocr_applied: boolean }> {
  const form = new FormData();
  form.append('file', new Blob([params.buffer], { type: 'application/pdf' }), params.fileName);
  form.append('total_pages', String(params.totalPages));
  form.append('has_text_layer', String(params.hasTextLayer));
  form.append('auto_ocr', String(params.autoOcr ?? true));

  const res = await authFetch('/api/v1/documents/upload', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi upload PDF'));
  return (await res.json()) as { document: PdfDocument; is_restored: boolean; ocr_applied: boolean };
}

export async function runDocumentOcr(
  docId: string,
): Promise<{ document: PdfDocument; ocr_applied: boolean }> {
  const res = await authFetch(`/api/v1/documents/${docId}/ocr`, { method: 'POST' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi chạy OCR cho PDF'));
  return (await res.json()) as { document: PdfDocument; ocr_applied: boolean };
}

export async function fetchDocumentWorkspace(docId: string): Promise<DocumentWorkspaceData> {
  const res = await authFetch(`/api/v1/documents/${docId}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải dữ liệu tài liệu'));
  return (await res.json()) as DocumentWorkspaceData;
}

export async function fetchDocumentPdfBuffer(docId: string): Promise<ArrayBuffer> {
  const res = await authFetch(`/api/v1/documents/${docId}/file`);
  if (!res.ok) throw new Error(await parseError(res, 'Không thể tải file PDF từ server/Drive'));
  return await res.arrayBuffer();
}

export async function updateDocument(
  docId: string,
  patch: Partial<Pick<PdfDocument, 'title' | 'total_pages' | 'has_text_layer' | 'last_export_preset_id'>>,
): Promise<PdfDocument> {
  const res = await authFetch(`/api/v1/documents/${docId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật tài liệu'));
  return (await res.json()) as PdfDocument;
}

/** Replace the PDF after inserting or dropping pages. pageMap: old page number per new page, null = new. */
export async function replaceDocumentPages(
  doc: Pick<PdfDocument, 'id' | 'file_hash'>,
  bytes: Uint8Array,
  pageMap: (number | null)[],
  hasTextLayer: boolean,
): Promise<PdfDocument> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), 'notebook.pdf');
  form.append('base_hash', doc.file_hash);
  form.append('page_map', JSON.stringify(pageMap));
  form.append('has_text_layer', String(hasTextLayer));
  const res = await authFetch(`/api/v1/documents/${doc.id}/pages`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật trang'));
  return (await res.json()) as PdfDocument;
}

export async function deleteDocument(docId: string): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa tài liệu'));
}

export async function saveAnnotatedPdfToDriveApi(
  docId: string,
  bytes: Uint8Array,
  fileName: string,
): Promise<{ drive_file_id: string; file_name: string; drive_url: string }> {
  const form = new FormData();
  const safeBytes = new Uint8Array(bytes);
  form.append('file', new Blob([safeBytes], { type: 'application/pdf' }), fileName);
  const res = await authFetch(`/api/v1/documents/${docId}/save-annotated-drive`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Không thể lưu PDF có Highlight lên Google Drive'));
  return (await res.json()) as { drive_file_id: string; file_name: string; drive_url: string };
}
