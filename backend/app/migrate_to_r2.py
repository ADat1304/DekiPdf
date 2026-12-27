"""Copy PDFs still on Google Drive or local disk to R2: python -m app.migrate_to_r2

Files on Drive are only read, never changed. Safe to run again: moved documents are skipped.
"""
from sqlalchemy.orm import Query, Session

from app.config import get_settings
from app.database import SessionLocal, init_db_with_retry
from app.deps import _get_storage
from app.models import PdfDocument, User


def migrate(db: Session, docs: Query) -> tuple[int, int]:
    moved = failed = 0
    pending = docs.filter(PdfDocument.storage_type != "r2", PdfDocument.storage_ref != "manual")
    for doc in pending.order_by(PdfDocument.created_at).all():
        doc_id, title, old_ref = doc.id, doc.title, doc.storage_ref
        try:
            storage = _get_storage(db.get(User, doc.user_id))
            if doc.storage_type == "gdrive":
                # Straight from Drive: a local cache file may be from before an OCR
                content = storage.download_drive_file(old_ref)[0]
            else:
                content = storage.load_pdf(file_hash=doc.file_hash, storage_type="local", storage_ref=old_ref)
            db.commit()  # no transaction stays open during the upload
            storage_type, storage_ref = storage.save_pdf(file_hash="", file_name="", content=content)
            if storage.load_pdf(file_hash="", storage_type=storage_type, storage_ref=storage_ref) != content:
                raise RuntimeError("the copy on R2 differs from the original")
            # Only if the document still uses the file that was copied
            updated = (
                db.query(PdfDocument)
                .filter(PdfDocument.id == doc_id, PdfDocument.storage_ref == old_ref)
                .update(
                    {
                        "storage_type": storage_type,
                        "storage_ref": storage_ref,
                        "owns_drive_file": True,
                        "file_size_bytes": len(content),
                    }
                )
            )
            db.commit()
            if not updated:
                storage.delete_pdf(
                    file_hash="", storage_type=storage_type, storage_ref=storage_ref, owns_drive_file=True
                )
                raise RuntimeError("the document changed during the copy, run this again")
            moved += 1
            print(f"OK      {title}")
        except Exception as exc:
            db.rollback()
            failed += 1
            print(f"FAILED  {title} ({doc_id}): {exc}")
    return moved, failed


if __name__ == "__main__":
    if get_settings().resolved_storage_mode != "r2":
        raise SystemExit("Set STORAGE_MODE=r2 and the R2_* variables first.")
    init_db_with_retry()
    with SessionLocal() as session:
        print("Moved %d, failed %d." % migrate(session, session.query(PdfDocument)))
