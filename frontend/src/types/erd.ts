export type ItemType = 'highlight' | 'note';
export type SourceType = 'highlight' | 'note' | 'manual';
export type BatchStatus = 'pending' | 'completed' | 'partial' | 'failed';
export type ReviewStatus = 'draft' | 'edited' | 'superseded';
export type ExportFormat = 'xlsx' | 'txt' | 'csv';
export type EscapeStrategy = 'quote' | 'replace' | 'warn_only';
export type AiProvider = 'auto' | 'openai' | 'gemini' | 'heuristic';
export type StorageType = 'local' | 'gdrive';

export interface NormalizedRect {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
  width: number; // 0..1
  height: number; // 0..1
}

export interface AnchorJson {
  rects: NormalizedRect[];
  notePosition?: { x: number; y: number };
}

export interface PdfDocument {
  id: string;
  file_hash: string;
  file_name: string;
  title: string;
  file_size_bytes: number;
  total_pages: number;
  has_text_layer: boolean;
  storage_type?: StorageType;
  storage_ref?: string;
  last_export_preset_id: string | null;
  created_at: string;
  last_opened_at: string;
}

export interface DocumentSummary extends PdfDocument {
  annotation_count: number;
  flagged_count: number;
  draft_count: number;
}

export interface AnnotationItem {
  id: string;
  document_id: string;
  page_number: number;
  item_type: ItemType;
  selected_text: string | null;
  user_input: string | null;
  context_text: string | null;
  anchor_json: AnchorJson;
  color: string | null;
  is_flagged: boolean;
  last_extracted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractionBatch {
  id: string;
  document_id: string;
  ai_model: string;
  prompt_version: string | null;
  flagged_count: number;
  status: BatchStatus;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface FlashcardDraft {
  id: string;
  document_id: string;
  batch_id: string | null;
  annotation_id: string | null;
  term: string;
  definition: string;
  page_number: number | null;
  source_type: SourceType;
  is_selected: boolean;
  review_status: ReviewStatus;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ExportPreset {
  id: string;
  name: string;
  export_format: ExportFormat;
  term_def_delimiter: string;
  card_delimiter: string;
  include_header: boolean;
  escape_strategy: EscapeStrategy;
  is_default: boolean;
  updated_at: string;
}

export interface AiRuntimeSettings {
  provider: AiProvider;
  apiKey: string;
  aiModel: string;
  preserveEditedOnRescan: boolean;
}

export interface ExtractionApiResponse {
  batch_id: string;
  ai_model: string;
  prompt_version: string;
  flagged_count: number;
  status: 'completed' | 'partial' | 'failed';
  error_message: string | null;
  added_count: number;
  skipped_edited_count: number;
  drafts: Array<{
    annotation_id: string;
    term: string;
    definition: string;
    page_number: number;
    source_type: ItemType;
  }>;
}
