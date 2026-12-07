import type {
  AiProvider,
  AnchorJson,
  AnnotationItem,
  AuthConfig,
  AuthTokenResponse,
  AuthUser,
  DocumentStudyDeck,
  DocumentSummary,
  ExportPreset,
  ExtractionApiResponse,
  ExtractionBatch,
  FlashcardDraft,
  InkPoint,
  InkStroke,
  InkTool,
  ItemType,
  PdfDocument,
  PronunciationInfo,
  StudyFilter,
  StudyOverview,
  StudyRating,
  VocabFile,
  VocabFolder,
} from '../types/erd';

export interface HealthStatus {
  status: string;
  default_provider: string;
  db_dialect?: string;
  storage_mode?: string;
  ocr_available?: boolean;
}

export interface DocumentWorkspaceData {
  document: PdfDocument;
  annotations: AnnotationItem[];
  drafts: FlashcardDraft[];
  latest_batch: ExtractionBatch | null;
  ink_strokes?: InkStroke[];
}

const AUTH_TOKEN_KEY = 'dekipdf_access_token';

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

async function authFetch(input: string, init?: RequestInit): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && !input.startsWith('/api/v1/auth/')) {
    clearAuthToken();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('dekipdf:unauthorized'));
    }
  }
  return res;
}

export async function fetchAuthConfig(): Promise<AuthConfig> {
  try {
    const res = await authFetch('/api/v1/auth/config');
    if (!res.ok) return { google_client_id: null, google_enabled: false };
    return (await res.json()) as AuthConfig;
  } catch {
    return { google_client_id: null, google_enabled: false };
  }
}

export async function registerApi(payload: {
  email: string;
  password: string;
  display_name: string;
}): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng ký thất bại'));
  return (await res.json()) as AuthTokenResponse;
}

export async function loginApi(payload: {
  email: string;
  password: string;
}): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng nhập thất bại'));
  return (await res.json()) as AuthTokenResponse;
}

export async function googleAuthApi(idToken: string): Promise<AuthTokenResponse> {
  const res = await authFetch('/api/v1/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id_token: idToken }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Đăng nhập Google thất bại'));
  return (await res.json()) as AuthTokenResponse;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const token = getAuthToken();
  if (!token) return null;
  try {
    const res = await authFetch('/api/v1/auth/me');
    if (!res.ok) {
      if (res.status === 401) clearAuthToken();
      return null;
    }
    return (await res.json()) as AuthUser;
  } catch {
    return null;
  }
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
    const res = await authFetch('/api/v1/health');
    if (!res.ok) return null;
    return (await res.json()) as HealthStatus;
  } catch {
    return null;
  }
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

export async function deleteDocument(docId: string): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}`, { method: 'DELETE' });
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
  const res = await authFetch(`/api/v1/documents/${docId}/annotations`, {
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
  const res = await authFetch(`/api/v1/annotations/${annId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật mục đánh dấu'));
  return (await res.json()) as AnnotationItem;
}

export async function deleteAnnotationApi(annId: string): Promise<void> {
  const res = await authFetch(`/api/v1/annotations/${annId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa mục đánh dấu'));
}

export async function createInkStrokeApi(
  docId: string,
  payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  },
): Promise<InkStroke> {
  const res = await authFetch(`/api/v1/documents/${docId}/ink-strokes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu nét vẽ'));
  return (await res.json()) as InkStroke;
}

export async function updateInkStrokeApi(
  strokeId: string,
  patch: Partial<Pick<InkStroke, 'color' | 'stroke_width' | 'opacity' | 'points_json' | 'text_content'>>,
): Promise<InkStroke> {
  const res = await authFetch(`/api/v1/ink-strokes/${strokeId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật nét vẽ'));
  return (await res.json()) as InkStroke;
}

export async function deleteInkStrokeApi(strokeId: string): Promise<void> {
  const res = await authFetch(`/api/v1/ink-strokes/${strokeId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa nét vẽ'));
}

export async function clearPageInkStrokesApi(docId: string, pageNumber: number): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}/pages/${pageNumber}/ink-strokes`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa nét vẽ của trang'));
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

export async function fetchStudyDeck(
  docId: string,
  filter: StudyFilter = 'all',
): Promise<DocumentStudyDeck> {
  const url =
    docId === 'all'
      ? `/api/v1/study/cards?filter=${filter}`
      : `/api/v1/documents/${docId}/study-cards?filter=${filter}`;
  const res = await fetch(url);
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

// --- Vocab Folders & Files (MySQL + Google Drive JSON Sync) ---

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

export async function fetchStudyOverview(): Promise<StudyOverview> {
  const res = await authFetch('/api/v1/study/overview');
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi tải tổng quan học Flashcard'));
  return (await res.json()) as StudyOverview;
}
