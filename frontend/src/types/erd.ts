export type ItemType = 'highlight' | 'note';
export type InkTool = 'pencil' | 'highlighter' | 'rectangle' | 'typewriter';
export type ActiveDrawTool = 'select' | InkTool | 'eraser' | 'lasso' | 'note';
export type SourceType = 'highlight' | 'note' | 'manual';
export type BatchStatus = 'pending' | 'completed' | 'partial' | 'failed';
export type ReviewStatus = 'draft' | 'edited' | 'superseded';
export type ExportFormat = 'xlsx' | 'txt' | 'csv';
export type EscapeStrategy = 'quote' | 'replace' | 'warn_only';
export type AiProvider = 'auto' | 'openai' | 'gemini' | 'heuristic';
export type StorageType = 'local' | 'gdrive' | 'r2';
export type MasteryLevel = 'new' | 'learning' | 'mastered';
export type StudyRating = 'again' | 'hard' | 'good' | 'easy';
export type StudyFilter = 'all' | 'due' | 'learning' | 'mastered';

export interface StudyCard {
  id: string;
  document_id: string;
  term: string;
  definition: string;
  page_number: number | null;
  source_type: SourceType;
  context_text: string | null;
  mastery_level: MasteryLevel;
  ease_factor: number;
  interval_days: number;
  repetitions: number;
  lapses: number;
  last_reviewed_at: string | null;
  next_review_at: string | null;
  is_due: boolean;
  is_easy_today?: boolean | null;
}

export interface StudySummary {
  total: number;
  due: number;
  new_count: number;
  learning: number;
  mastered: number;
}

export interface DocumentStudyDeck {
  document_id: string;
  summary: StudySummary;
  cards: StudyCard[];
}

export interface PronunciationInfo {
  term: string;
  ipa_uk: string | null;
  ipa_us: string | null;
  audio_uk: string | null;
  audio_us: string | null;
  source: 'dictionaryapi' | 'browser_tts';
}

export interface VocabFile {
  id: string;
  folder_id: string;
  document_id: string | null;
  name: string;
  drive_file_id: string | null;
  last_synced_at: string | null;
  srs_stage?: number;
  next_review_date?: string | null;
  last_completed_date?: string | null;
  created_at: string;
  updated_at: string;
  card_count: number;
}

export interface VocabFolder {
  id: string;
  name: string;
  description: string | null;
  drive_folder_id: string | null;
  created_at: string;
  updated_at: string;
  files: VocabFile[];
  drive_warning?: string | null;
}

export interface StudyDeckProgress {
  kind: 'vocab_file' | 'doc';
  id: string;
  title: string;
  subtitle: string;
  total_cards: number;
  mastered_count: number;
  learning_count: number;
  new_count: number;
  due_count: number;
  progress_pct: number;
  last_opened_at: string | null;
  drive_synced: boolean;
  folder_id: string | null;
  folder_name: string | null;
  srs_stage?: number;
  stage_label?: string | null;
  next_review_date?: string | null;
  easy_today_count?: number;
  daily_progress_pct?: number | null;
}

export interface VocabFileWithProgress extends VocabFile {
  last_opened_at?: string | null;
  mastered_count: number;
  learning_count: number;
  new_count: number;
  due_count: number;
  progress_pct: number;
  stage_label?: string | null;
  easy_today_count?: number;
  daily_progress_pct?: number | null;
}

export interface VocabFolderWithProgress extends Omit<VocabFolder, 'files'> {
  files: VocabFileWithProgress[];
}

export interface StudyOverview {
  recent_decks: StudyDeckProgress[];
  folders: VocabFolderWithProgress[];
  pdf_decks: StudyDeckProgress[];
  total_cards: number;
  total_mastered: number;
  total_due: number;
}

export interface AuthConfig {
  google_client_id: string | null;
  google_enabled: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  auth_provider: 'local' | 'google' | 'both';
  created_at: string;
  last_login_at: string | null;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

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

export interface InkPoint {
  x: number; // 0..1 relative to page width
  y: number; // 0..1 relative to page height
}

export interface InkStroke {
  id: string;
  document_id: string;
  page_number: number;
  tool: InkTool;
  color: string;
  stroke_width: number;
  opacity: number;
  points_json: InkPoint[];
  text_content: string | null;
  created_at: string;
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

export type DashboardWeekStatus = 'checked_in' | 'today_pending' | 'missed' | 'rest' | 'future';
export type DashboardDeckStatus = 'completed' | 'active' | 'locked';

export interface DashboardWeekDay {
  date: string;
  label: string;
  status: DashboardWeekStatus;
}

export interface DashboardDeck {
  vocab_file_id: string;
  folder_id: string;
  folder_name: string;
  name: string;
  srs_stage: number;
  stage_label: string;
  is_first_time: boolean;
  is_early_practice: boolean;
  can_remove: boolean;
  total_cards: number;
  easy_today_count: number;
  progress_pct: number;
  status: DashboardDeckStatus;
  next_review_date: string | null;
  shifted_from_date?: string | null;
}

export interface DashboardForgottenWord {
  card_id: string;
  term: string;
  definition: string;
  forgot_count_today: number;
  vocab_file_id: string;
  deck_name: string;
}

export interface DashboardForecastDay {
  date: string;
  label: string;
  deck_count: number;
  card_count: number;
  deck_names: string[];
}

export interface DashboardToday {
  study_date: string;
  current_streak: number;
  best_streak: number;
  checked_in_today: boolean;
  checked_in_at: string | null;
  had_overdue_srs: boolean;
  week_days: DashboardWeekDay[];
  decks: DashboardDeck[];
  completed_decks_count: number;
  total_decks_count: number;
  total_cards_today: number;
  synthesis_unlocked: boolean;
  synthesis_completed: boolean;
  forgotten_today: DashboardForgottenWord[];
  forecast_7d: DashboardForecastDay[];
}

export interface DailySynthesisCard {
  id: string;
  term: string;
  definition: string;
  vocab_file_id: string;
  deck_name: string;
}

export interface DailySynthesisPayload {
  study_date: string;
  total_cards: number;
  cards: DailySynthesisCard[];
  already_completed: boolean;
}

export interface DailySynthesisCompleteResult {
  study_date: string;
  checked_in_today: boolean;
  checked_in_at: string;
  current_streak: number;
  best_streak: number;
  synthesis_completed: boolean;
}

export type DashboardCalendarDayStatus =
  | 'checked_in'
  | 'completed'
  | 'today_pending'
  | 'missed'
  | 'scheduled'
  | 'projected'
  | 'rest';

export type DayRelation = 'past' | 'today' | 'future';

export type DayScheduleItemStatus =
  | 'completed'
  | 'active'
  | 'locked'
  | 'rescheduled'
  | 'scheduled'
  | 'projected';

export interface DashboardCalendarDay {
  date: string;
  is_today: boolean;
  is_past: boolean;
  is_future: boolean;
  checked_in: boolean;
  day_status: DashboardCalendarDayStatus;
  completed_count: number;
  scheduled_count: number;
  rescheduled_count: number;
  projected_count: number;
  deck_count: number;
}

export interface DashboardCalendar {
  month: string;
  today: string;
  days: DashboardCalendarDay[];
}

export interface DayScheduleItem {
  schedule_id: string | null;
  vocab_file_id: string;
  folder_id: string;
  folder_name: string;
  deck_name: string;
  stage_index: number;
  stage_label: string;
  status: DayScheduleItemStatus;
  is_projected: boolean;
  original_date: string | null;
  shifted_from_date: string | null;
  shifted_to_date: string | null;
  total_cards: number;
  easy_cards_count: number;
  progress_pct: number;
  completed_at: string | null;
  can_remove: boolean;
}

export interface DashboardDayDetail {
  date: string;
  today: string;
  relation: DayRelation;
  checked_in: boolean;
  checked_in_at: string | null;
  synthesis_completed: boolean;
  had_overdue_srs: boolean;
  items: DayScheduleItem[];
}

export interface DeckRoadmapEntry {
  schedule_id: string;
  stage_index: number;
  stage_label: string;
  scheduled_date: string;
  original_date: string;
  shifted_from_date: string | null;
  shifted_to_date: string | null;
  status: 'scheduled' | 'completed' | 'rescheduled';
  easy_cards_count: number;
  total_cards_count: number;
  progress_pct: number;
  completed_at: string | null;
}

export interface DeckRoadmapUpcoming {
  stage_index: number;
  stage_label: string;
  projected_date: string;
}

export interface DeckRoadmap {
  vocab_file_id: string;
  deck_name: string;
  folder_id: string;
  folder_name: string;
  total_cards: number;
  has_started: boolean;
  current_stage: number;
  current_stage_label: string;
  next_review_date: string | null;
  completed_count: number;
  rescheduled_count: number;
  history: DeckRoadmapEntry[];
  active: DeckRoadmapEntry | null;
  upcoming: DeckRoadmapUpcoming[];
}
