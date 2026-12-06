from datetime import datetime
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field

ItemType = Literal["highlight", "note"]
SourceType = Literal["highlight", "note", "manual"]
ExportFormat = Literal["xlsx", "txt", "csv"]
EscapeStrategy = Literal["quote", "replace", "warn_only"]
BatchStatus = Literal["pending", "completed", "partial", "failed"]
ReviewStatus = Literal["draft", "edited", "superseded"]
StorageType = Literal["local", "gdrive"]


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


class DocumentWorkspaceOut(BaseModel):
    document: PdfDocumentOut
    annotations: list[AnnotationOut]
    drafts: list[FlashcardDraftOut]
    latest_batch: ExtractionBatchOut | None = None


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
