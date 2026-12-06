import type {
  AiProvider,
  AnchorJson,
  AnnotationItem,
  DocumentSummary,
  ExportPreset,
  ExtractionApiResponse,
  ExtractionBatch,
  FlashcardDraft,
  ItemType,
  PdfDocument,
} from '../types/erd';

export interface HealthStatus {
  status: string;
  default_provider: string;
  db_dialect?: string;
  storage_mode?: string;
}

export interface DocumentWorkspaceData {
  document: PdfDocument;
  annotations: AnnotationItem[];
  drafts: FlashcardDraft[];
  latest_batch: ExtractionBatch | null;
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { detail?: string };
    if (data?.detail) return data.detail;
  } catch {
    // ignore
  }
  return `${fallback} (${res.status})`;
}

export async function checkBackendHealth(): Promise<HealthStatus | null> {
  try {
    const res = await fetch('/api/v1/health');
    if (!res.ok) return null;
    return (await res.json()) as HealthStatus;
  } catch {
    return null;
  }
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const res = await fetch('/api/v1/documents');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải danh sách tài liệu'));
  return (await res.json()) as DocumentSummary[];
}

export async function uploadDocument(params: {
  buffer: ArrayBuffer;
  fileName: string;
  totalPages: number;
  hasTextLayer: boolean;
}): Promise<{ document: PdfDocument; is_restored: boolean }> {
  const form = new FormData();
  form.append('file', new Blob([params.buffer], { type: 'application/pdf' }), params.fileName);
  form.append('total_pages', String(params.totalPages));
  form.append('has_text_layer', String(params.hasTextLayer));

  const res = await fetch('/api/v1/documents/upload', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi upload PDF'));
  return (await res.json()) as { document: PdfDocument; is_restored: boolean };
}

export async function fetchDocumentWorkspace(docId: string): Promise<DocumentWorkspaceData> {
  const res = await fetch(`/api/v1/documents/${docId}`);
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải dữ liệu tài liệu'));
  return (await res.json()) as DocumentWorkspaceData;
}

export async function fetchDocumentPdfBuffer(docId: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/v1/documents/${docId}/file`);
  if (!res.ok) throw new Error(await parseError(res, 'Không thể tải file PDF từ server/Drive'));
  return await res.arrayBuffer();
}

export async function updateDocument(
  docId: string,
  patch: Partial<Pick<PdfDocument, 'title' | 'total_pages' | 'has_text_layer' | 'last_export_preset_id'>>,
): Promise<PdfDocument> {
  const res = await fetch(`/api/v1/documents/${docId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật tài liệu'));
  return (await res.json()) as PdfDocument;
}

export async function deleteDocument(docId: string): Promise<void> {
  const res = await fetch(`/api/v1/documents/${docId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa tài liệu'));
}

export async function createAnnotationApi(
  docId: string,
  payload: {
    page_number: number;
    item_type: ItemType;
    selected_text: string | null;
    user_input: string | null;
    context_text: string | null;
    anchor_json: AnchorJson;
    color: string | null;
    is_flagged: boolean;
  },
): Promise<AnnotationItem> {
  const res = await fetch(`/api/v1/documents/${docId}/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu mục đánh dấu'));
  return (await res.json()) as AnnotationItem;
}

export async function updateAnnotationApi(
  annId: string,
  patch: Partial<Pick<AnnotationItem, 'user_input' | 'color' | 'is_flagged'>>,
): Promise<AnnotationItem> {
  const res = await fetch(`/api/v1/annotations/${annId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật mục đánh dấu'));
  return (await res.json()) as AnnotationItem;
}

export async function deleteAnnotationApi(annId: string): Promise<void> {
  const res = await fetch(`/api/v1/annotations/${annId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa mục đánh dấu'));
}

export async function runFlaggedExtraction(params: {
  documentId: string;
  documentTitle: string;
  items: AnnotationItem[];
  provider: AiProvider;
  apiKey?: string;
  aiModel?: string;
  preserveEdited?: boolean;
}): Promise<ExtractionApiResponse> {
  const res = await fetch('/api/v1/extractions/flagged', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      document_id: params.documentId,
      document_title: params.documentTitle,
      provider: params.provider,
      api_key: params.apiKey?.trim() || null,
      ai_model: params.aiModel?.trim() || null,
      preserve_edited: params.preserveEdited ?? true,
      items: params.items.map((item) => ({
        id: item.id,
        page_number: item.page_number,
        item_type: item.item_type,
        selected_text: item.selected_text,
        user_input: item.user_input,
        context_text: item.context_text,
      })),
    }),
  });

  if (!res.ok) {
    throw new Error(await parseError(res, 'API extraction lỗi'));
  }
  return (await res.json()) as ExtractionApiResponse;
}

export async function createManualFlashcardApi(
  docId: string,
  payload: { term: string; definition: string; page_number: number | null },
): Promise<FlashcardDraft> {
  const res = await fetch(`/api/v1/documents/${docId}/flashcards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi thêm thẻ thủ công'));
  return (await res.json()) as FlashcardDraft;
}

export async function updateFlashcardApi(
  draftId: string,
  patch: Partial<Pick<FlashcardDraft, 'term' | 'definition' | 'is_selected' | 'review_status'>>,
): Promise<FlashcardDraft> {
  const res = await fetch(`/api/v1/flashcards/${draftId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật thẻ'));
  return (await res.json()) as FlashcardDraft;
}

export async function toggleAllFlashcardsApi(docId: string, isSelected: boolean): Promise<void> {
  const res = await fetch(`/api/v1/documents/${docId}/flashcards/select-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_selected: isSelected }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật chọn tất cả'));
}

export async function deleteFlashcardApi(draftId: string): Promise<void> {
  const res = await fetch(`/api/v1/flashcards/${draftId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa thẻ'));
}

export async function listPresetsApi(): Promise<ExportPreset[]> {
  const res = await fetch('/api/v1/presets');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải cấu hình xuất'));
  return (await res.json()) as ExportPreset[];
}

export async function createPresetApi(
  payload: Omit<ExportPreset, 'id' | 'updated_at'>,
): Promise<ExportPreset> {
  const res = await fetch('/api/v1/presets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tạo preset'));
  return (await res.json()) as ExportPreset;
}

export async function updatePresetApi(
  presetId: string,
  patch: Partial<Omit<ExportPreset, 'id' | 'updated_at'>>,
): Promise<ExportPreset> {
  const res = await fetch(`/api/v1/presets/${presetId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật preset'));
  return (await res.json()) as ExportPreset;
}

export async function downloadExportFile(params: {
  documentTitle: string;
  preset: ExportPreset;
  cards: FlashcardDraft[];
}): Promise<{ conflictsHeader: string | null }> {
  const res = await fetch('/api/v1/exports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      document_title: params.documentTitle,
      config: {
        export_format: params.preset.export_format,
        term_def_delimiter: params.preset.term_def_delimiter,
        card_delimiter: params.preset.card_delimiter,
        include_header: params.preset.include_header,
        escape_strategy: params.preset.escape_strategy,
      },
      cards: params.cards.map((c) => ({
        term: c.term,
        definition: c.definition,
        page_number: c.page_number,
        source_type: c.source_type,
      })),
    }),
  });

  if (!res.ok) {
    throw new Error(await parseError(res, 'Export lỗi'));
  }

  const conflictsHeader = res.headers.get('X-Delimiter-Conflicts');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeStem =
    params.documentTitle
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'dekipdf-flashcards';
  a.href = url;
  a.download = `${safeStem}.${params.preset.export_format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  return { conflictsHeader };
}
