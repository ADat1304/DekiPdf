from datetime import date, datetime, timezone
from typing import Annotated, Any, Literal
from pydantic import BaseModel, ConfigDict, Field, NaiveDatetime, StringConstraints, field_validator

ItemType = Literal["highlight", "note"]
InkTool = Literal["pencil", "highlighter", "rectangle", "typewriter"]
SourceType = Literal["highlight", "note", "manual"]
ExportFormat = Literal["xlsx", "txt", "csv"]
EscapeStrategy = Literal["quote", "replace", "warn_only"]
BatchStatus = Literal["pending", "completed", "partial", "failed"]
ReviewStatus = Literal["draft", "edited", "superseded"]
StorageType = Literal["local", "gdrive", "r2"]


class FlaggedAnnotationIn(BaseModel):
    """Flagged highlight or note sent for AI extraction."""

    id: str = Field(..., min_length=1)
    page_number: int = Field(..., ge=1)
    item_type: ItemType
    selected_text: str | None = None
    user_input: str | None = None
    context_text: str | None = None


class ExtractionRequest(BaseModel):
    """Payload for POST /api/v1/extractions/flagged."""

    document_id: str | None = None
    document_title: str = Field(..., min_length=1)
    ai_model: str | None = None
    provider: Literal["auto", "openai", "gemini", "heuristic"] | None = None
    api_key: str | None = None
    preserve_edited: bool = True
    items: list[FlaggedAnnotationIn] = Field(..., min_length=1)


class FlashcardDraftItemOut(BaseModel):
    """Normalized flashcard draft returned to frontend for Review."""

    annotation_id: str
    term: str
    definition: str
    page_number: int
    source_type: ItemType


class ExtractionResponse(BaseModel):
    """Structured response matching EXTRACTION_BATCH + FLASHCARD_DRAFT."""

    batch_id: str
    ai_model: str
    prompt_version: str
    flagged_count: int
    status: BatchStatus
    error_message: str | None = None
    added_count: int = 0
    skipped_edited_count: int = 0
    drafts: list[FlashcardDraftItemOut]


class ExportDraftIn(BaseModel):
    """Reviewed flashcard selected for export."""

    term: str
    definition: str
    page_number: int | None = None
    source_type: SourceType = "highlight"


class ExportConfigIn(BaseModel):
    """Export preset configuration matching EXPORT_PRESET."""

    export_format: ExportFormat = "xlsx"
    term_def_delimiter: str = "\t"
    card_delimiter: str = "\n"
    include_header: bool = True
    escape_strategy: EscapeStrategy = "quote"


class ExportRequest(BaseModel):
    """Payload for POST /api/v1/exports."""

    document_title: str = "dekipdf-flashcards"
    config: ExportConfigIn = Field(default_factory=ExportConfigIn)
    cards: list[ExportDraftIn] = Field(..., min_length=1)


# --- Persistent CRUD Schemas (MySQL + Google Drive) ---


class PdfDocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    file_hash: str
    file_name: str
    title: str
    file_size_bytes: int
    total_pages: int
    has_text_layer: bool
    storage_type: StorageType
    storage_ref: str
    last_export_preset_id: str | None = None
    created_at: datetime
    last_opened_at: datetime


class DocumentSummaryOut(PdfDocumentOut):
    annotation_count: int = 0
    flagged_count: int = 0
    draft_count: int = 0


class DocumentUploadOut(BaseModel):
    document: PdfDocumentOut
    is_restored: bool
    ocr_applied: bool = False


class DocumentOcrOut(BaseModel):
    document: PdfDocumentOut
    ocr_applied: bool


class DocumentUpdateIn(BaseModel):
    title: str | None = None
    total_pages: int | None = Field(default=None, ge=1)
    has_text_layer: bool | None = None
    last_export_preset_id: str | None = None


class AnnotationCreateIn(BaseModel):
    page_number: int = Field(..., ge=1)
    item_type: ItemType
    selected_text: str | None = None
    user_input: str | None = None
    context_text: str | None = None
    anchor_json: dict[str, Any]
    color: str | None = None
    is_flagged: bool = False


class AnnotationUpdateIn(BaseModel):
    selected_text: str | None = None
    user_input: str | None = None
    color: str | None = None
    is_flagged: bool | None = None


class AnnotationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str
    page_number: int
    item_type: ItemType
    selected_text: str | None = None
    user_input: str | None = None
    context_text: str | None = None
    anchor_json: dict[str, Any]
    color: str | None = None
    is_flagged: bool
    last_extracted_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ExtractionBatchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str
    ai_model: str
    prompt_version: str | None = None
    flagged_count: int
    status: BatchStatus
    error_message: str | None = None
    created_at: datetime
    completed_at: datetime | None = None


class FlashcardDraftOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str
    batch_id: str | None = None
    annotation_id: str | None = None
    term: str
    definition: str
    page_number: int | None = None
    source_type: SourceType
    is_selected: bool
    review_status: ReviewStatus
    sort_order: int
    created_at: datetime
    updated_at: datetime


class ManualFlashcardCreateIn(BaseModel):
    term: str = Field(..., min_length=1)
    definition: str = Field(..., min_length=1)
    page_number: int | None = Field(default=None, ge=1)


class FlashcardUpdateIn(BaseModel):
    term: str | None = None
    definition: str | None = None
    is_selected: bool | None = None
    review_status: ReviewStatus | None = None


class SelectAllFlashcardsIn(BaseModel):
    is_selected: bool


class InkPoint(BaseModel):
    x: float = Field(..., ge=0.0, le=1.0)
    y: float = Field(..., ge=0.0, le=1.0)


class InkStrokeCreateIn(BaseModel):
    page_number: int = Field(..., ge=1)
    tool: InkTool = "pencil"
    color: str = Field(default="#1c1917", min_length=1, max_length=20)
    stroke_width: float = Field(default=2.5, gt=0.0, le=80.0)
    opacity: float = Field(default=1.0, gt=0.0, le=1.0)
    points_json: list[InkPoint] = Field(..., min_length=1)
    text_content: str | None = None


class InkStrokeRestoreIn(InkStrokeCreateIn):
    """A stroke whose id the client chose, so undo can bring it back unchanged."""

    id: str = Field(..., pattern=r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
    created_at: datetime | None = None

    @field_validator("created_at")
    @classmethod
    def _to_naive_utc(cls, value: datetime | None) -> datetime | None:
        return value.astimezone(timezone.utc).replace(tzinfo=None) if value and value.tzinfo else value


class InkStrokesReplaceIn(BaseModel):
    delete_ids: list[str] = Field(default_factory=list, max_length=5000)
    create: list[InkStrokeRestoreIn] = Field(default_factory=list, max_length=5000)


class InkStrokeUpdateIn(BaseModel):
    color: str | None = Field(default=None, min_length=1, max_length=20)
    stroke_width: float | None = Field(default=None, gt=0.0, le=80.0)
    opacity: float | None = Field(default=None, gt=0.0, le=1.0)
    points_json: list[InkPoint] | None = None
    text_content: str | None = None


class InkStrokeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str
    page_number: int
    tool: InkTool
    color: str
    stroke_width: float
    opacity: float
    points_json: list[dict[str, float]]
    text_content: str | None = None
    created_at: datetime


class DocumentWorkspaceOut(BaseModel):
    document: PdfDocumentOut
    annotations: list[AnnotationOut]
    drafts: list[FlashcardDraftOut]
    latest_batch: ExtractionBatchOut | None = None
    ink_strokes: list[InkStrokeOut] = Field(default_factory=list)


BoardTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
BoardCoordinate = Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)]


class BoardTitleIn(BaseModel):
    title: BoardTitle


class BoardOpenIn(BaseModel):
    document_id: str


class BoardItemMoveIn(BaseModel):
    x: BoardCoordinate
    y: BoardCoordinate


class BoardItemCreateIn(BoardItemMoveIn):
    document_id: str


class BoardItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str
    x: float
    y: float


class BoardOut(BaseModel):
    id: str
    title: str
    items: list[BoardItemOut]
    ink_strokes: list[InkStrokeOut]


class BoardSummaryOut(BaseModel):
    id: str
    title: str
    document_count: int
    has_ink: bool
    is_auto: bool
    last_opened_at: datetime


class ExportPresetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    export_format: ExportFormat
    term_def_delimiter: str
    card_delimiter: str
    include_header: bool
    escape_strategy: EscapeStrategy
    is_default: bool
    updated_at: datetime


class ExportPresetCreateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    export_format: ExportFormat = "txt"
    term_def_delimiter: str = "\t"
    card_delimiter: str = "\n"
    include_header: bool = False
    escape_strategy: EscapeStrategy = "quote"
    is_default: bool = False


class ExportPresetUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    export_format: ExportFormat | None = None
    term_def_delimiter: str | None = None
    card_delimiter: str | None = None
    include_header: bool | None = None
    escape_strategy: EscapeStrategy | None = None
    is_default: bool | None = None


# --- Study / Flashcard Memorization (Quizlet-style Phase 1) ---

MasteryLevel = Literal["new", "learning", "mastered"]
StudyRating = Literal["again", "hard", "good", "easy"]
StudyMode = Literal["flip", "quiz", "write"]


class CardStudyProgressOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    card_id: str
    mastery_level: MasteryLevel
    ease_factor: float
    interval_days: int
    repetitions: int
    lapses: int
    last_reviewed_at: datetime | None = None
    next_review_at: datetime | None = None


class StudyCardOut(BaseModel):
    id: str
    document_id: str
    term: str
    definition: str
    page_number: int | None = None
    source_type: SourceType
    context_text: str | None = None
    mastery_level: MasteryLevel = "new"
    ease_factor: float = 2.5
    interval_days: int = 0
    repetitions: int = 0
    lapses: int = 0
    last_reviewed_at: datetime | None = None
    next_review_at: datetime | None = None
    is_due: bool = True
    is_easy_today: bool | None = None


class StudySummaryOut(BaseModel):
    total: int
    due: int
    new_count: int
    learning: int
    mastered: int


class DocumentStudyDeckOut(BaseModel):
    document_id: str
    summary: StudySummaryOut
    cards: list[StudyCardOut]


class CardReviewIn(BaseModel):
    rating: StudyRating
    study_date: date | None = None
    vocab_file_id: str | None = None
    enforce_sequential_lock: bool = True


class StudyCardCreateIn(BaseModel):
    document_id: str | None = None
    term: str = Field(..., min_length=1)
    definition: str = Field(..., min_length=1)
    page_number: int | None = Field(default=None, ge=1)


class StudySessionCreateIn(BaseModel):
    document_id: str | None = None
    mode: StudyMode = "flip"
    total_cards: int = Field(..., ge=0)
    known_count: int = Field(..., ge=0)


class StudySessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    document_id: str | None = None
    mode: StudyMode
    total_cards: int
    known_count: int
    started_at: datetime
    completed_at: datetime | None = None


class PronunciationOut(BaseModel):
    term: str
    ipa_uk: str | None = None
    ipa_us: str | None = None
    audio_uk: str | None = None
    audio_us: str | None = None
    source: Literal["dictionaryapi", "browser_tts"] = "browser_tts"


# --- Vocab Folders & Files (MySQL + Google Drive JSON Sync) ---


class VocabFileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    folder_id: str
    document_id: str | None = None
    name: str
    drive_file_id: str | None = None
    last_synced_at: datetime | None = None
    last_opened_at: datetime | None = None
    srs_stage: int = 0
    next_review_date: date | None = None
    last_completed_date: date | None = None
    created_at: datetime
    updated_at: datetime
    card_count: int = 0


class VocabFolderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str | None = None
    drive_folder_id: str | None = None
    created_at: datetime
    updated_at: datetime
    files: list[VocabFileOut] = Field(default_factory=list)
    drive_warning: str | None = None


class VocabFolderCreateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str | None = None


class VocabFileCreateIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=150)
    document_id: str | None = None


class VocabFileActionOut(BaseModel):
    file: VocabFileOut
    drive_warning: str | None = None
    imported_count: int = 0
    skipped_count: int = 0


class DeckZipProgress(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    mastery_level: Literal["new", "learning", "mastered"] = "new"
    ease_factor: float = Field(default=2.5, ge=1, le=10)
    interval_days: int = Field(default=0, ge=0, le=3_000_000)
    repetitions: int = Field(default=0, ge=0, le=1_000_000)
    lapses: int = Field(default=0, ge=0, le=1_000_000)
    last_reviewed_at: NaiveDatetime | None = None
    next_review_at: NaiveDatetime | None = None


class DeckZipCard(BaseModel):
    term: str
    definition: str
    progress: DeckZipProgress | None = None


class DeckZip(BaseModel):
    """deck.json inside an exported deck .zip."""

    format: Literal["dekipdf-deck"] = "dekipdf-deck"
    version: Literal[1] = 1
    name: str = Field(..., min_length=1, max_length=150)
    cards: list[DeckZipCard]


class VocabFileCardCreateIn(BaseModel):
    term: str = Field(..., min_length=1)
    definition: str = Field(..., min_length=1)
    page_number: int | None = Field(default=None, ge=1)


class VocabFileCardCreateOut(BaseModel):
    card: FlashcardDraftOut
    drive_file_id: str | None = None
    drive_warning: str | None = None


class StudyDeckProgressOut(BaseModel):
    kind: Literal["vocab_file", "doc"]
    id: str
    title: str
    subtitle: str
    total_cards: int = 0
    mastered_count: int = 0
    learning_count: int = 0
    new_count: int = 0
    due_count: int = 0
    progress_pct: int = 0
    last_opened_at: datetime | None = None
    drive_synced: bool = False
    folder_id: str | None = None
    folder_name: str | None = None
    srs_stage: int = 0
    stage_label: str | None = None
    next_review_date: date | None = None
    easy_today_count: int = 0
    daily_progress_pct: int | None = None


class VocabFileProgressOut(VocabFileOut):
    mastered_count: int = 0
    learning_count: int = 0
    new_count: int = 0
    due_count: int = 0
    progress_pct: int = 0
    stage_label: str | None = None
    easy_today_count: int = 0
    daily_progress_pct: int | None = None


class VocabFolderWithProgressOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str | None = None
    drive_folder_id: str | None = None
    created_at: datetime
    updated_at: datetime
    files: list[VocabFileProgressOut] = Field(default_factory=list)


class StudyOverviewOut(BaseModel):
    recent_decks: list[StudyDeckProgressOut] = Field(default_factory=list)
    folders: list[VocabFolderWithProgressOut] = Field(default_factory=list)
    pdf_decks: list[StudyDeckProgressOut] = Field(default_factory=list)
    total_cards: int = 0
    total_mastered: int = 0
    total_due: int = 0


# --- Authentication & Multi-User ---


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    display_name: str
    avatar_url: str | None = None
    auth_provider: Literal["local", "google", "both"] = "local"
    created_at: datetime
    last_login_at: datetime | None = None


class AuthRegisterIn(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = Field(..., min_length=1, max_length=120)


class AuthLoginIn(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)


class ForgotPasswordIn(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)


class ResetPasswordIn(BaseModel):
    token: str = Field(..., min_length=10, max_length=1024)
    password: str = Field(..., min_length=6, max_length=128)


class AuthTokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class GdriveStatusOut(BaseModel):
    oauth_configured: bool = False
    picker_configured: bool = False
    connected: bool = False
    drive_email: str | None = None
    root_folder_id: str | None = None
    root_folder_url: str | None = None


class GdriveAuthorizeOut(BaseModel):
    auth_url: str


class GdrivePickerTokenOut(BaseModel):
    access_token: str
    developer_key: str
    app_id: str
    root_folder_id: str | None = None


class GdriveRootFolderUpdateIn(BaseModel):
    folder_id: str = Field(..., min_length=1, max_length=128)


class GdriveImportPdfsIn(BaseModel):
    file_ids: list[str] = Field(default_factory=list)
    folder_id: str | None = None
    auto_ocr: bool = True


class GdriveImportPdfsOut(BaseModel):
    documents: list[PdfDocumentOut] = Field(default_factory=list)
    imported_count: int = 0
    restored_count: int = 0
    skipped_count: int = 0
    imported_vocab_files: int = 0
    imported_vocab_cards: int = 0
    warnings: list[str] = Field(default_factory=list)


# --- Daily Learning Dashboard & Spaced-Repetition Plan ---


DashboardWeekStatus = Literal["checked_in", "today_pending", "missed", "rest", "future"]
DashboardDeckStatus = Literal["completed", "active", "locked"]


class DashboardWeekDayOut(BaseModel):
    date: date
    label: str
    status: DashboardWeekStatus


class DashboardDeckOut(BaseModel):
    vocab_file_id: str
    folder_id: str
    folder_name: str
    name: str
    srs_stage: int = 0
    stage_label: str
    is_first_time: bool = True
    is_early_practice: bool = False
    can_remove: bool = False
    total_cards: int = 0
    easy_today_count: int = 0
    progress_pct: int = 0
    status: DashboardDeckStatus
    next_review_date: date | None = None
    shifted_from_date: date | None = None


class DashboardForgottenWordOut(BaseModel):
    card_id: str
    term: str
    definition: str
    forgot_count_today: int
    vocab_file_id: str
    deck_name: str


class DashboardForecastDayOut(BaseModel):
    date: date
    label: str
    deck_count: int = 0
    card_count: int = 0
    deck_names: list[str] = Field(default_factory=list)


class DashboardTodayOut(BaseModel):
    study_date: date
    current_streak: int = 0
    best_streak: int = 0
    checked_in_today: bool = False
    checked_in_at: datetime | None = None
    had_overdue_srs: bool = False
    week_days: list[DashboardWeekDayOut] = Field(default_factory=list)
    decks: list[DashboardDeckOut] = Field(default_factory=list)
    completed_decks_count: int = 0
    total_decks_count: int = 0
    total_cards_today: int = 0
    synthesis_unlocked: bool = False
    synthesis_completed: bool = False
    forgotten_today: list[DashboardForgottenWordOut] = Field(default_factory=list)
    forecast_7d: list[DashboardForecastDayOut] = Field(default_factory=list)


class DailyPlanAddDeckIn(BaseModel):
    date: date
    vocab_file_id: str = Field(..., min_length=1)


class DailySynthesisCardOut(BaseModel):
    id: str
    term: str
    definition: str
    vocab_file_id: str
    deck_name: str


class DailySynthesisOut(BaseModel):
    study_date: date
    total_cards: int = 0
    cards: list[DailySynthesisCardOut] = Field(default_factory=list)
    already_completed: bool = False


class DailySynthesisCompleteIn(BaseModel):
    date: date


class DailySynthesisCompleteOut(BaseModel):
    study_date: date
    checked_in_today: bool = True
    checked_in_at: datetime
    current_streak: int = 1
    best_streak: int = 1
    synthesis_completed: bool = True


DashboardCalendarDayStatus = Literal[
    "checked_in",
    "completed",
    "today_pending",
    "missed",
    "scheduled",
    "projected",
    "rest",
]
DayRelation = Literal["past", "today", "future"]
DayScheduleItemStatus = Literal[
    "completed",
    "active",
    "locked",
    "rescheduled",
    "scheduled",
    "projected",
]


class DashboardCalendarDayOut(BaseModel):
    date: date
    is_today: bool = False
    is_past: bool = False
    is_future: bool = False
    checked_in: bool = False
    day_status: DashboardCalendarDayStatus
    completed_count: int = 0
    scheduled_count: int = 0
    rescheduled_count: int = 0
    projected_count: int = 0
    deck_count: int = 0


class DashboardCalendarOut(BaseModel):
    month: str
    today: date
    days: list[DashboardCalendarDayOut] = Field(default_factory=list)


class DayScheduleItemOut(BaseModel):
    schedule_id: str | None = None
    vocab_file_id: str
    folder_id: str
    folder_name: str
    deck_name: str
    stage_index: int = 0
    stage_label: str
    status: DayScheduleItemStatus
    is_projected: bool = False
    original_date: date | None = None
    shifted_from_date: date | None = None
    shifted_to_date: date | None = None
    total_cards: int = 0
    easy_cards_count: int = 0
    progress_pct: int = 0
    completed_at: datetime | None = None
    can_remove: bool = False


class DashboardDayDetailOut(BaseModel):
    date: date
    today: date
    relation: DayRelation
    checked_in: bool = False
    checked_in_at: datetime | None = None
    synthesis_completed: bool = False
    had_overdue_srs: bool = False
    items: list[DayScheduleItemOut] = Field(default_factory=list)


class DeckScheduleCreateIn(BaseModel):
    vocab_file_id: str = Field(..., min_length=1)
    target_date: date
    today: date | None = None


class DeckRoadmapEntryOut(BaseModel):
    schedule_id: str
    stage_index: int
    stage_label: str
    scheduled_date: date
    original_date: date
    shifted_from_date: date | None = None
    shifted_to_date: date | None = None
    status: Literal["scheduled", "completed", "rescheduled"]
    easy_cards_count: int = 0
    total_cards_count: int = 0
    progress_pct: int = 0
    completed_at: datetime | None = None


class DeckRoadmapUpcomingOut(BaseModel):
    stage_index: int
    stage_label: str
    projected_date: date


class DeckRoadmapOut(BaseModel):
    vocab_file_id: str
    deck_name: str
    folder_id: str
    folder_name: str
    total_cards: int = 0
    has_started: bool = False
    current_stage: int = 0
    current_stage_label: str
    next_review_date: date | None = None
    completed_count: int = 0
    rescheduled_count: int = 0
    history: list[DeckRoadmapEntryOut] = Field(default_factory=list)
    active: DeckRoadmapEntryOut | None = None
    upcoming: list[DeckRoadmapUpcomingOut] = Field(default_factory=list)


class NotificationSettingsIn(BaseModel):
    enabled: bool
    morning_time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    evening_time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    timezone: str = Field(max_length=64)

    @field_validator("timezone")
    @classmethod
    def _valid_timezone(cls, value: str) -> str:
        from zoneinfo import ZoneInfo

        try:
            ZoneInfo(value)
        except Exception as exc:
            raise ValueError("Múi giờ không hợp lệ") from exc
        return value


class NotificationSettingsOut(BaseModel):
    enabled: bool
    morning_time: str
    evening_time: str
    timezone: str
    push_configured: bool
