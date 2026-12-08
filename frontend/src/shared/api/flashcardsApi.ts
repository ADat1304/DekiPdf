import type {
  AiProvider,
  AnnotationItem,
  ExportPreset,
  ExtractionApiResponse,
  FlashcardDraft,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export async function runFlaggedExtraction(params: {
  documentId: string;
  documentTitle: string;
  items: AnnotationItem[];
  provider: AiProvider;
  apiKey?: string;
  aiModel?: string;
  preserveEdited?: boolean;
}): Promise<ExtractionApiResponse> {
  const res = await authFetch('/api/v1/extractions/flagged', {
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
  const res = await authFetch(`/api/v1/documents/${docId}/flashcards`, {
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
  const res = await authFetch(`/api/v1/flashcards/${draftId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật thẻ'));
  return (await res.json()) as FlashcardDraft;
}

export async function toggleAllFlashcardsApi(docId: string, isSelected: boolean): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}/flashcards/select-all`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_selected: isSelected }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật chọn tất cả'));
}

export async function deleteFlashcardApi(draftId: string): Promise<void> {
  const res = await authFetch(`/api/v1/flashcards/${draftId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa thẻ'));
}

export async function listPresetsApi(): Promise<ExportPreset[]> {
  const res = await authFetch('/api/v1/presets');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải cấu hình xuất'));
  return (await res.json()) as ExportPreset[];
}

export async function createPresetApi(
  payload: Omit<ExportPreset, 'id' | 'updated_at'>,
): Promise<ExportPreset> {
  const res = await authFetch('/api/v1/presets', {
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
  const res = await authFetch(`/api/v1/presets/${presetId}`, {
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
  const res = await authFetch('/api/v1/exports', {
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
