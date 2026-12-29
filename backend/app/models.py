from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Double,
    Enum as SqlEnum,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    exists,
    false,
)
from sqlalchemy.orm import column_property, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_uuid() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=new_uuid)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=True)
    google_sub = Column(String(255), unique=True, nullable=True, index=True)
    display_name = Column(String(120), nullable=False)
    avatar_url = Column(String(512), nullable=True)
    auth_provider = Column(
        SqlEnum("local", "google", "both", name="auth_provider_enum"),
        nullable=False,
        default="local",
    )
    is_active = Column(Boolean, nullable=False, default=True)
    # gdrive_*: unused since Google Drive was removed, as are the drive_* columns below
    gdrive_refresh_token_enc = Column(Text, nullable=True)
    gdrive_root_folder_id = Column(String(128), nullable=True)
    gdrive_email = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    last_login_at = Column(DateTime, nullable=True)
    notify_enabled = Column(Boolean, nullable=False, default=False, server_default="0")
    notify_morning_time = Column(String(5), nullable=False, default="08:00", server_default="08:00")
    notify_evening_time = Column(String(5), nullable=False, default="21:00", server_default="21:00")
    timezone = Column(String(64), nullable=False, default="Asia/Ho_Chi_Minh", server_default="Asia/Ho_Chi_Minh")
    # How the AI should explain a question; null = the default prompt
    explain_prompt = Column(Text, nullable=True)

    documents = relationship(
        "PdfDocument",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    vocab_folders = relationship(
        "VocabFolder",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    export_presets = relationship(
        "ExportPreset",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    study_sessions = relationship(
        "StudySession",
        back_populates="owner",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ExportPreset(Base):
    __tablename__ = "export_presets"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    name = Column(String(100), nullable=False)
    export_format = Column(SqlEnum("xlsx", "txt", "csv", name="export_format_enum"), nullable=False, default="txt")
    term_def_delimiter = Column(String(16), nullable=False, default="\t")
    card_delimiter = Column(String(16), nullable=False, default="\n")
    include_header = Column(Boolean, nullable=False, default=True)
    escape_strategy = Column(SqlEnum("quote", "replace", "warn_only", name="escape_strategy_enum"), nullable=False, default="quote")
    is_default = Column(Boolean, nullable=False, default=False)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = relationship("User", back_populates="export_presets")


class PdfDocument(Base):
    __tablename__ = "pdf_documents"
    __table_args__ = (
        UniqueConstraint("user_id", "file_hash", name="uq_pdf_user_file_hash"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    file_hash = Column(String(64), nullable=False, index=True)
    file_name = Column(String(255), nullable=False)
    title = Column(String(255), nullable=False)
    file_size_bytes = Column(BigInteger, nullable=False)
    total_pages = Column(Integer, nullable=False, default=1)
    has_text_layer = Column(Boolean, nullable=False, default=True)
    storage_type = Column(SqlEnum("local", "gdrive", "r2", name="storage_type_enum"), nullable=False, default="local")
    storage_ref = Column(String(512), nullable=False)
    # Unused since Google Drive was removed, like the other drive columns; kept so no data is dropped
    owns_drive_file = Column(Boolean, nullable=False, default=True, server_default="1")
    last_export_preset_id = Column(
        String(36),
        ForeignKey("export_presets.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = Column(DateTime, nullable=False, default=utcnow)
    last_opened_at = Column(DateTime, nullable=False, default=utcnow, index=True)

    owner = relationship("User", back_populates="documents")
    annotations = relationship(
        "AnnotationItem",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    batches = relationship(
        "ExtractionBatch",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    drafts = relationship(
        "FlashcardDraft",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    ink_strokes = relationship(
        "PdfInkStroke",
        back_populates="document",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class AnnotationItem(Base):
    __tablename__ = "annotation_items"
    __table_args__ = (
        Index("ix_ann_doc_flagged", "document_id", "is_flagged"),
        Index("ix_ann_doc_page", "document_id", "page_number"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    page_number = Column(Integer, nullable=False)
    item_type = Column(SqlEnum("highlight", "note", name="item_type_enum"), nullable=False)
    selected_text = Column(Text, nullable=True)
    user_input = Column(Text, nullable=True)
    context_text = Column(Text, nullable=True)
    anchor_json = Column(JSON, nullable=False)
    color = Column(String(20), nullable=True)
    is_flagged = Column(Boolean, nullable=False, default=False)
    last_extracted_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    document = relationship("PdfDocument", back_populates="annotations")


class PdfInkStroke(Base):
    __tablename__ = "pdf_ink_strokes"
    __table_args__ = (Index("ix_ink_doc_page", "document_id", "page_number"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    page_number = Column(Integer, nullable=False)
    tool = Column(String(20), nullable=False, default="pencil")
    color = Column(String(20), nullable=False, default="#1c1917")
    stroke_width = Column(Float, nullable=False, default=2.5)
    opacity = Column(Float, nullable=False, default=1.0)
    points_json = Column(JSON, nullable=False)
    text_content = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    document = relationship("PdfDocument", back_populates="ink_strokes")


class Board(Base):
    """A large note page holding several PDFs side by side."""

    __tablename__ = "boards"
    __table_args__ = (Index("ix_board_user_opened", "user_id", "last_opened_at"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(255), nullable=False)
    # Made by opening a PDF; the library hides these until the user makes something of them
    is_auto = Column(Boolean, nullable=False, default=False, server_default=false())
    created_at = Column(DateTime, nullable=False, default=utcnow)
    last_opened_at = Column(DateTime, nullable=False, default=utcnow)


class BoardItem(Base):
    """Where a PDF sits on a board, in PDF points from the top left corner."""

    __tablename__ = "board_items"
    __table_args__ = (UniqueConstraint("board_id", "document_id", name="uq_board_item_document"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    board_id = Column(String(36), ForeignKey("boards.id", ondelete="CASCADE"), nullable=False)
    document_id = Column(
        String(36), ForeignKey("pdf_documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    x = Column(Double, nullable=False)
    y = Column(Double, nullable=False)


class BoardInkStroke(Base):
    """Ink on the empty space of a board; points are fractions of 1,000,000 PDF points."""

    __tablename__ = "board_ink_strokes"

    id = Column(String(36), primary_key=True, default=new_uuid)
    board_id = Column(String(36), ForeignKey("boards.id", ondelete="CASCADE"), nullable=False, index=True)
    tool = Column(String(20), nullable=False, default="pencil")
    color = Column(String(20), nullable=False, default="#1c1917")
    stroke_width = Column(Float, nullable=False, default=2.5)
    opacity = Column(Float, nullable=False, default=1.0)
    points_json = Column(JSON, nullable=False)
    text_content = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)


class ExtractionBatch(Base):
    __tablename__ = "extraction_batches"
    __table_args__ = (Index("ix_batch_doc_created", "document_id", "created_at"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    ai_model = Column(String(100), nullable=False)
    prompt_version = Column(String(32), nullable=True)
    flagged_count = Column(Integer, nullable=False, default=0)
    status = Column(
        SqlEnum("pending", "completed", "partial", "failed", name="batch_status_enum"),
        nullable=False,
        default="pending",
    )
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    completed_at = Column(DateTime, nullable=True)

    document = relationship("PdfDocument", back_populates="batches")


class FlashcardDraft(Base):
    __tablename__ = "flashcard_drafts"
    __table_args__ = (
        Index("ix_draft_doc_review_order", "document_id", "review_status", "sort_order"),
        Index("ix_draft_annotation_id", "annotation_id"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="CASCADE"),
        nullable=False,
    )
    batch_id = Column(
        String(36),
        ForeignKey("extraction_batches.id", ondelete="SET NULL"),
        nullable=True,
    )
    annotation_id = Column(
        String(36),
        ForeignKey("annotation_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    term = Column(Text, nullable=False)
    definition = Column(Text, nullable=False)
    page_number = Column(Integer, nullable=True)
    source_type = Column(
        SqlEnum("highlight", "note", "manual", name="source_type_enum"),
        nullable=False,
        default="highlight",
    )
    is_selected = Column(Boolean, nullable=False, default=True)
    review_status = Column(
        SqlEnum("draft", "edited", "superseded", name="review_status_enum"),
        nullable=False,
        default="draft",
    )
    sort_order = Column(Integer, nullable=False, default=1)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    document = relationship("PdfDocument", back_populates="drafts")
    study_progress = relationship(
        "CardStudyProgress",
        back_populates="card",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class CardStudyProgress(Base):
    __tablename__ = "card_study_progress"
    __table_args__ = (Index("ix_study_next_review", "next_review_at"),)

    card_id = Column(
        String(36),
        ForeignKey("flashcard_drafts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    mastery_level = Column(
        SqlEnum("new", "learning", "mastered", name="mastery_level_enum"),
        nullable=False,
        default="new",
    )
    ease_factor = Column(Float, nullable=False, default=2.5)
    interval_days = Column(Integer, nullable=False, default=0)
    repetitions = Column(Integer, nullable=False, default=0)
    lapses = Column(Integer, nullable=False, default=0)
    last_reviewed_at = Column(DateTime, nullable=True)
    next_review_at = Column(DateTime, nullable=True)

    card = relationship("FlashcardDraft", back_populates="study_progress")


class StudySession(Base):
    __tablename__ = "study_sessions"
    __table_args__ = (Index("ix_study_session_doc", "document_id", "started_at"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="CASCADE"),
        nullable=True,
    )
    mode = Column(
        SqlEnum("flip", "quiz", "write", name="study_mode_enum"),
        nullable=False,
        default="flip",
    )
    total_cards = Column(Integer, nullable=False, default=0)
    known_count = Column(Integer, nullable=False, default=0)
    started_at = Column(DateTime, nullable=False, default=utcnow)
    completed_at = Column(DateTime, nullable=True)

    owner = relationship("User", back_populates="study_sessions")


class VocabFolder(Base):
    __tablename__ = "vocab_folders"

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    drive_folder_id = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    owner = relationship("User", back_populates="vocab_folders")
    files = relationship(
        "VocabFile",
        back_populates="folder",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class VocabFile(Base):
    __tablename__ = "vocab_files"
    __table_args__ = (Index("ix_vocab_file_folder", "folder_id", "updated_at"),)

    id = Column(String(36), primary_key=True, default=new_uuid)
    folder_id = Column(
        String(36),
        ForeignKey("vocab_folders.id", ondelete="CASCADE"),
        nullable=False,
    )
    document_id = Column(
        String(36),
        ForeignKey("pdf_documents.id", ondelete="SET NULL"),
        nullable=True,
    )
    name = Column(String(150), nullable=False)
    drive_file_id = Column(String(255), nullable=True)
    last_synced_at = Column(DateTime, nullable=True)
    last_opened_at = Column(DateTime, nullable=True)
    srs_stage = Column(Integer, nullable=False, default=0)
    next_review_date = Column(Date, nullable=True, index=True)
    last_completed_date = Column(Date, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    folder = relationship("VocabFolder", back_populates="files")
    card_links = relationship(
        "VocabFileCard",
        back_populates="vocab_file",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class VocabFileCard(Base):
    __tablename__ = "vocab_file_cards"
    __table_args__ = (Index("ix_vocab_file_card_order", "vocab_file_id", "sort_order"),)

    vocab_file_id = Column(
        String(36),
        ForeignKey("vocab_files.id", ondelete="CASCADE"),
        primary_key=True,
    )
    card_id = Column(
        String(36),
        ForeignKey("flashcard_drafts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    sort_order = Column(Integer, nullable=False, default=1)
    added_at = Column(DateTime, nullable=False, default=utcnow)

    vocab_file = relationship("VocabFile", back_populates="card_links")


# Worked out on every read, so it follows cards taken out of a deck and deleted decks
AnnotationItem.in_deck = column_property(
    exists()
    .where(
        FlashcardDraft.annotation_id == AnnotationItem.id,
        FlashcardDraft.review_status != "superseded",
        VocabFileCard.card_id == FlashcardDraft.id,
        VocabFile.id == VocabFileCard.vocab_file_id,  # a database without cascades keeps links of deleted decks
    )
    .correlate_except(FlashcardDraft, VocabFileCard, VocabFile)
)


class DailyStudyPlan(Base):
    __tablename__ = "daily_study_plans"
    __table_args__ = (
        UniqueConstraint("user_id", "study_date", name="uq_daily_plan_user_date"),
        Index("ix_daily_plan_user_checked", "user_id", "checked_in_at"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    study_date = Column(Date, nullable=False, index=True)
    deck_ids_json = Column(JSON, nullable=False, default=list)
    had_overdue_srs = Column(Boolean, nullable=False, default=False)
    synthesis_completed_at = Column(DateTime, nullable=True)
    checked_in_at = Column(DateTime, nullable=True)
    streak_after_checkin = Column(Integer, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    card_progress_rows = relationship(
        "DailyCardProgress",
        back_populates="plan",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class DailyCardProgress(Base):
    __tablename__ = "daily_card_progress"
    __table_args__ = (
        UniqueConstraint(
            "plan_id",
            "vocab_file_id",
            "card_id",
            name="uq_daily_card_plan_file_card",
        ),
        Index("ix_daily_card_plan_file", "plan_id", "vocab_file_id"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    plan_id = Column(
        String(36),
        ForeignKey("daily_study_plans.id", ondelete="CASCADE"),
        nullable=False,
    )
    vocab_file_id = Column(
        String(36),
        ForeignKey("vocab_files.id", ondelete="CASCADE"),
        nullable=False,
    )
    card_id = Column(
        String(36),
        ForeignKey("flashcard_drafts.id", ondelete="CASCADE"),
        nullable=False,
    )
    is_easy = Column(Boolean, nullable=False, default=False)
    forgot_count_today = Column(Integer, nullable=False, default=0)
    last_rating = Column(
        SqlEnum("again", "hard", "good", "easy", name="daily_card_rating_enum"),
        nullable=True,
    )
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    plan = relationship("DailyStudyPlan", back_populates="card_progress_rows")


class DeckStudySchedule(Base):
    __tablename__ = "deck_study_schedules"
    __table_args__ = (
        UniqueConstraint(
            "vocab_file_id",
            "scheduled_date",
            "stage_index",
            name="uq_deck_sched_file_date_stage",
        ),
        Index("ix_deck_sched_user_date", "user_id", "scheduled_date"),
        Index("ix_deck_sched_file_status", "vocab_file_id", "status", "scheduled_date"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    vocab_file_id = Column(
        String(36),
        ForeignKey("vocab_files.id", ondelete="CASCADE"),
        nullable=False,
    )
    stage_index = Column(Integer, nullable=False, default=0)
    scheduled_date = Column(Date, nullable=False)
    original_date = Column(Date, nullable=False)
    shifted_from_date = Column(Date, nullable=True)
    shifted_to_date = Column(Date, nullable=True)
    status = Column(
        SqlEnum("scheduled", "completed", "rescheduled", name="deck_schedule_status_enum"),
        nullable=False,
        default="scheduled",
    )
    easy_cards_count = Column(Integer, nullable=False, default=0)
    total_cards_count = Column(Integer, nullable=False, default=0)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class UserDailyUsage(Base):
    __tablename__ = "user_daily_usage"
    __table_args__ = (
        UniqueConstraint("user_id", "usage_date", "metric", name="uq_user_daily_usage"),
        Index("ix_user_daily_usage_lookup", "user_id", "usage_date"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    usage_date = Column(Date, nullable=False)
    metric = Column(String(32), nullable=False)
    count = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class NotificationLog(Base):
    __tablename__ = "notification_logs"
    __table_args__ = (
        UniqueConstraint("user_id", "kind", "local_date", name="uq_notification_user_kind_date"),
    )

    id = Column(String(36), primary_key=True, default=new_uuid)
    user_id = Column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    kind = Column(SqlEnum("morning", "evening", name="notification_kind_enum"), nullable=False)
    local_date = Column(Date, nullable=False)
    status = Column(
        SqlEnum("sent", "skipped", "failed", name="notification_status_enum"),
        nullable=False,
        default="skipped",
    )
    detail = Column(String(255), nullable=True)
    sent_at = Column(DateTime, nullable=False, default=utcnow)
