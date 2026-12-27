import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import validate_production_settings
from app.database import engine, init_db_with_retry
from app.services.ocr_service import is_ocr_available
from app.services.notification_service import reminder_loop, should_start_reminder_loop
from app.deps import logger, settings
from app.routers import auth, boards, gdrive, documents, flashcards, study, dashboard, vocab, notifications

@asynccontextmanager
async def lifespan(_: FastAPI):
    for warn in validate_production_settings(settings):
        logger.warning(warn)
    init_db_with_retry()
    reminder_task = None
    if should_start_reminder_loop(settings):
        reminder_task = asyncio.create_task(reminder_loop())
    elif settings.app_env != "test":
        logger.warning("OneSignal chưa cấu hình: tắt thông báo nhắc học.")
    yield
    if reminder_task:
        reminder_task.cancel()
        with suppress(asyncio.CancelledError):
            await reminder_task


app = FastAPI(
    title="DekiPdf API — MySQL & Google Drive",
    version="0.2.0",
    description="Persistent MySQL + Google Drive / Local PDF Storage + AI extraction & flashcard export service for DekiPdf.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Delimiter-Conflicts"],
)

app.include_router(auth.router)
app.include_router(gdrive.router)


@app.get("/api/v1/health")
def health_check() -> dict[str, object]:
    configured_provider = "heuristic"
    if settings.openai_api_key.strip():
        configured_provider = "openai"
    elif settings.gemini_api_key.strip():
        configured_provider = "gemini"
    return {
        "status": "ok",
        "default_provider": configured_provider,
        "db_dialect": engine.dialect.name,
        "storage_mode": settings.resolved_storage_mode,
        "ocr_available": is_ocr_available(),
        "max_pdf_upload_mb": settings.max_pdf_upload_mb,
    }


app.include_router(documents.router)
app.include_router(boards.router)
app.include_router(flashcards.router)
app.include_router(study.router)
app.include_router(dashboard.router)
app.include_router(vocab.router)
app.include_router(notifications.router)

