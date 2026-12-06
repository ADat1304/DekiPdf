from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Enum as SqlEnum,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_uuid() -> str:
    return str(uuid.uuid4())


class ExportPreset(Base):
    __tablename__ = "export_presets"

    id = Column(String(36), primary_key=True, default=new_uuid)
    name = Column(String(100), nullable=False)
    export_format = Column(SqlEnum("xlsx", "txt", "csv", name="export_format_enum"), nullable=False, default="txt")
    term_def_delimiter = Column(String(16), nullable=False, default="\t")
    card_delimiter = Column(String(16), nullable=False, default="\n")
    include_header = Column(Boolean, nullable=False, default=True)
    escape_strategy = Column(SqlEnum("quote", "replace", "warn_only", name="escape_strategy_enum"), nullable=False, default="quote")
    is_default = Column(Boolean, nullable=False, default=False)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class PdfDocument(Base):
    __tablename__ = "pdf_documents"

    id = Column(String(36), primary_key=True, default=new_uuid)
    file_hash = Column(String(64), unique=True, nullable=False, index=True)
    file_name = Column(String(255), nullable=False)
    title = Column(String(255), nullable=False)
    file_size_bytes = Column(BigInteger, nullable=False)
    total_pages = Column(Integer, nullable=False, default=1)
    has_text_layer = Column(Boolean, nullable=False, default=True)
    storage_type = Column(SqlEnum("local", "gdrive", name="storage_type_enum"), nullable=False, default="local")
    storage_ref = Column(String(512), nullable=False)
    last_export_preset_id = Column(
        String(36),
        ForeignKey("export_presets.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = Column(DateTime, nullable=False, default=utcnow)
    last_opened_at = Column(DateTime, nullable=False, default=utcnow, index=True)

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
