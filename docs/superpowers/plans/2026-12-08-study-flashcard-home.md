# Study Flashcard Home (Recent Lessons & SRS Progress) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the `/study` landing page to surface recently opened lessons (across both Vocab Files and PDF decks) and display SRS mastery `%` progress bars for every deck via a single aggregated backend endpoint.

**Architecture:** Add a nullable `last_opened_at` column to `vocab_files` (with safe auto-migration on startup), touch `last_opened_at` whenever a study deck is opened, and compute deck progress in a pure helper inside `study_service.py` consumed by a new batched `GET /api/v1/study/overview` endpoint. The React frontend fetches that single overview payload on `/study` and renders a "Gần đây mới mở" section plus SRS `%` bars on all folder/file and PDF deck cards.

**Tech Stack:** FastAPI, SQLAlchemy (MySQL 8 / SQLite for tests), Pydantic v2, pytest, React 18, TypeScript, Vite.

**Spec:** [2026-12-08-study-flashcard-home-design.md](file:///d:/DekiERD/DekiPdf/docs/superpowers/specs/2026-12-08-study-flashcard-home-design.md)

## Global Constraints
- Progress formula (Cách 1 — SRS): `0` when `total == 0`, else `round(((mastered * 1.0 + learning * 0.5) / total) * 100)` clamped to `0..100`.
- Active cards only: exclude `FlashcardDraft.review_status == "superseded"`.
- No N+1 HTTP calls from frontend: `/study` loads overview data in a single `GET /api/v1/study/overview` call.
- Safe schema upgrade: existing MySQL databases without `vocab_files.last_opened_at` must migrate automatically in `init_db_with_retry()` without data loss.
- Keep existing URL routes working: `/study`, `/study/all`, `/study/file/:fileId`, `/study/doc/:docId`.
- Do not run Docker builds (user runs dev servers directly on terminal).

## Review Focus
1. **Empty deck (`total == 0`):** must return `progress_pct == 0`, `due_count == 0`, `mastered_count == 0` without division-by-zero errors.
2. **Never-opened decks (`last_opened_at is None`):** must NOT appear in `recent_decks`, even if they have cards.
3. **Mixed ordering in `recent_decks`:** opening a Vocab File after a PDF deck must rank the Vocab File ahead of the PDF deck (and cap `recent_decks` at 4 items).
4. **Superseded cards excluded:** cards with `review_status == "superseded"` must not inflate `total`, `mastered_count`, or `due_count`.
5. **Fresh database vs existing database migration:** `init_db_with_retry()` must succeed idempotently whether `vocab_files.last_opened_at` already exists or is missing.

---

### Task 1: `vocab_files.last_opened_at` Schema & Pure SRS Progress Helper

**Files:**
- Modify: `backend/app/models.py:280-308`
- Modify: `backend/app/database.py:42-62`
- Modify: `backend/app/services/study_service.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Produces:
  - `VocabFile.last_opened_at: Column(DateTime, nullable=True)` in `backend/app/models.py`
  - `DeckProgressMetrics(TypedDict)` with keys: `total`, `mastered`, `learning`, `new_count`, `due`, `progress_pct`, `last_reviewed_at`
  - `compute_deck_progress(progress_list: list[CardStudyProgress | None], now: datetime | None = None) -> DeckProgressMetrics` in `backend/app/services/study_service.py`

- [ ] **Step 1: Write failing unit tests for `compute_deck_progress` and idempotent column migration**

Add tests in `backend/tests/test_api.py`:
```python
def test_compute_deck_progress_empty_and_srs_formula():
    from datetime import datetime, timedelta
    from app.models import CardStudyProgress
    from app.services.study_service import compute_deck_progress

    now = datetime(2026, 12, 8, 12, 0, 0)
    empty = compute_deck_progress([], now=now)
    assert empty["total"] == 0
    assert empty["progress_pct"] == 0
    assert empty["due"] == 0

    rows = [
        None,  # new card, never reviewed -> due
        CardStudyProgress(
            card_id="c2",
            mastery_level="learning",
            last_reviewed_at=now - timedelta(hours=2),
            next_review_at=now - timedelta(minutes=5),  # due
        ),
        CardStudyProgress(
            card_id="c3",
            mastery_level="mastered",
            last_reviewed_at=now - timedelta(hours=1),
            next_review_at=now + timedelta(days=5),  # not due
        ),
        CardStudyProgress(
            card_id="c4",
            mastery_level="mastered",
            last_reviewed_at=now - timedelta(days=1),
            next_review_at=now + timedelta(days=10),  # not due
        ),
    ]
    # (2 * 1.0 + 1 * 0.5) / 4 = 62.5 -> round(62.5) or 63/62; check exact int((2.5/4)*100 + 0.5) or round()
    stats = compute_deck_progress(rows, now=now)
    assert stats["total"] == 4
    assert stats["mastered"] == 2
    assert stats["learning"] == 1
    assert stats["new_count"] == 1
    assert stats["due"] == 2
    assert stats["progress_pct"] == round(((2 * 1.0 + 1 * 0.5) / 4) * 100)
    assert stats["last_reviewed_at"] == now - timedelta(hours=1)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `d:\DekiERD\DekiPdf\backend\.venv\Scripts\python.exe -m pytest d:\DekiERD\DekiPdf\backend\tests\test_api.py::test_compute_deck_progress_empty_and_srs_formula -v`  
Expected: FAIL (`ImportError: cannot import name 'compute_deck_progress'`).

- [ ] **Step 3: Implement `VocabFile.last_opened_at`, safe migration in `database.py`, and `compute_deck_progress` in `study_service.py`**

1. In `backend/app/models.py`, add `last_opened_at = Column(DateTime, nullable=True)` on `VocabFile` (right after `last_synced_at`).
2. In `backend/app/database.py`, inside `init_db_with_retry()` right after `Base.metadata.create_all(bind=engine)`, inspect `vocab_files` columns via `sqlalchemy.inspect(engine).get_columns("vocab_files")`; if `"last_opened_at"` is absent, execute `text("ALTER TABLE vocab_files ADD COLUMN last_opened_at DATETIME NULL")` inside `engine.begin()`.
3. In `backend/app/services/study_service.py`, add `DeckProgressMetrics(TypedDict)` and `compute_deck_progress(progress_list: list[CardStudyProgress | None], now: datetime | None = None) -> DeckProgressMetrics` using the spec's SRS formula.

- [ ] **Step 4: Run test to verify it passes**

Run: `d:\DekiERD\DekiPdf\backend\.venv\Scripts\python.exe -m pytest d:\DekiERD\DekiPdf\backend\tests\test_api.py::test_compute_deck_progress_empty_and_srs_formula -v`  
Expected: PASS.

---

### Task 2: Backend `GET /api/v1/study/overview` Endpoint & `last_opened_at` Touch

**Files:**
- Modify: `backend/app/schemas.py:390-443`
- Modify: `backend/app/main.py` (around `get_document_study_cards`, `get_vocab_file_study_cards`, and new `/api/v1/study/overview`)
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Consumes: `VocabFile.last_opened_at`, `compute_deck_progress` from Task 1.
- Produces:
  - Schemas in `backend/app/schemas.py`:
    - `VocabFileOut` gains optional `last_opened_at: datetime | None = None`
    - `StudyDeckProgressOut`: `kind: Literal["vocab_file", "doc"]`, `id: str`, `title: str`, `subtitle: str`, `total_cards: int`, `mastered_count: int`, `learning_count: int`, `new_count: int`, `due_count: int`, `progress_pct: int`, `last_opened_at: datetime | None`, `drive_synced: bool = False`, `folder_id: str | None = None`, `folder_name: str | None = None`
    - `VocabFileProgressOut(VocabFileOut)`: adds `mastered_count: int = 0`, `learning_count: int = 0`, `new_count: int = 0`, `due_count: int = 0`, `progress_pct: int = 0`
    - `VocabFolderWithProgressOut`: `id`, `name`, `description`, `drive_folder_id`, `created_at`, `updated_at`, `files: list[VocabFileProgressOut]`
    - `StudyOverviewOut`: `recent_decks: list[StudyDeckProgressOut]`, `folders: list[VocabFolderWithProgressOut]`, `pdf_decks: list[StudyDeckProgressOut]`, `total_cards: int`, `total_mastered: int`, `total_due: int`
  - Endpoint: `GET /api/v1/study/overview` -> `StudyOverviewOut`

- [ ] **Step 1: Write failing API test for `/api/v1/study/overview` and `last_opened_at` touch**

Add `test_study_overview_recent_decks_and_srs_progress` in `backend/tests/test_api.py` that:
1. Creates a vocab folder and a vocab file with 2 cards; checks `GET /api/v1/study/overview` shows `progress_pct == 0`, `total_cards == 2`, and the unopened vocab file is NOT in `recent_decks` (Review Focus #2).
2. Calls `GET /api/v1/vocab/files/{file_id}/study-cards` (opening the file) and reviews 1 card as `"easy"` (mastered) and 1 card as `"hard"` (learning).
3. Calls `GET /api/v1/study/overview` again: verifies the vocab file now appears first in `recent_decks` with `last_opened_at is not None`, `mastered_count == 1`, `learning_count == 1`, `progress_pct == 75` (`round((1 + 0.5)/2 * 100)`).
4. Creates a second empty vocab file and verifies `progress_pct == 0` without errors (Review Focus #1).
5. Verifies a manual/PDF card deck opened via `GET /api/v1/documents/{doc_id}/study-cards` appears at index 0 of `recent_decks` ahead of the earlier vocab file (Review Focus #3) and that `len(recent_decks) <= 4`.

- [ ] **Step 2: Run test to verify it fails**

Run: `d:\DekiERD\DekiPdf\backend\.venv\Scripts\python.exe -m pytest d:\DekiERD\DekiPdf\backend\tests\test_api.py::test_study_overview_recent_decks_and_srs_progress -v`  
Expected: FAIL (`404 Not Found` on `/api/v1/study/overview`).

- [ ] **Step 3: Implement schemas, `last_opened_at` touch, and `GET /api/v1/study/overview`**

1. Add the Pydantic models above in `backend/app/schemas.py`.
2. In `backend/app/main.py`:
   - In `get_document_study_cards` (`GET /api/v1/documents/{doc_id}/study-cards`): when `doc_id != "all"`, set `doc.last_opened_at = utcnow()` and `db.commit()`.
   - In `get_vocab_file_study_cards` (`GET /api/v1/vocab/files/{file_id}/study-cards`): set `vf.last_opened_at = utcnow()` and `db.commit()`.
   - Add `@app.get("/api/v1/study/overview", response_model=StudyOverviewOut)`:
     - Fetch all active `FlashcardDraft` (`review_status != "superseded"`), all `CardStudyProgress`, all `VocabFolder` + `VocabFile` + `VocabFileCard`, and all `PdfDocument` in 4 flat queries (zero N+1).
     - Compute progress via `compute_deck_progress` for each `VocabFile` and each `PdfDocument`.
     - Build `recent_decks` from all vocab files with `last_opened_at is not None` + PDF docs with `total_cards > 0 and last_opened_at is not None`, sorted descending by `max(last_opened_at, last_reviewed_at)` (falling back to `last_opened_at`), sliced to `[:4]`.
     - Return `StudyOverviewOut` with `total_cards`, `total_mastered`, `total_due` aggregated across all active cards.

- [ ] **Step 4: Run full backend test suite**

Run: `d:\DekiERD\DekiPdf\backend\.venv\Scripts\python.exe -m pytest d:\DekiERD\DekiPdf\backend\tests\test_api.py -v`  
Expected: ALL tests PASS (including existing 6 tests + 2 new tests).

---

### Task 3: Frontend Study Home UI (`/study`) with Recent Lessons & SRS `%` Progress Bars

**Files:**
- Modify: `frontend/src/types/erd.ts`
- Modify: `frontend/src/services/api.ts`
- Modify: `frontend/src/components/StudyFlashcardsView.tsx`
- Modify: `frontend/src/styles.css`

**Interfaces:**
- Consumes: `GET /api/v1/study/overview` (`StudyOverviewOut`) from Task 2.
- Produces:
  - Types `StudyDeckProgress`, `VocabFileWithProgress`, `VocabFolderWithProgress`, `StudyOverview` in `frontend/src/types/erd.ts`
  - `fetchStudyOverview(): Promise<StudyOverview>` in `frontend/src/services/api.ts`
  - Updated `/study` home view in `StudyFlashcardsView.tsx` with:
    - Relative Vietnamese time formatter `formatRelativeTime(iso: string | null): string` (`Vừa xong`, `X phút trước`, `X giờ trước`, `Hôm qua`, `X ngày trước`)
    - **Gần đây mới mở** section (up to 4 cards, rendered when `overview.recent_decks.length > 0`)
    - SRS `%` progress bar (`<div className="study-progress-bar">`) + `progress_pct%` + `X/Y đã thuộc` + due pill `Z cần ôn` on Recent cards, Folder/File cards, and PDF Deck cards.
    - Refreshes `fetchStudyOverview()` whenever navigating back to `/study` or after creating/deleting folders/files.

- [ ] **Step 1: Add TypeScript types and `fetchStudyOverview()` API helper**

Update `frontend/src/types/erd.ts` and `frontend/src/services/api.ts` to match `StudyOverviewOut` exactly.

- [ ] **Step 2: Update `StudyFlashcardsView.tsx` to load and render `StudyOverview`**

1. Fetch `fetchStudyOverview()` via `refreshOverview()` on mount and whenever `selection.kind === 'home'`, and keep `folders` state synchronized from `overview.folders` (so sidebar & home stay consistent with 1 API call).
2. Render **Gần đây mới mở** at the top of `.study-home-container` when `overview && overview.recent_decks.length > 0`.
3. Upgrade Folder/File cards and PDF deck cards to render the progress bar, `progress_pct%`, `mastered_count/total_cards đã thuộc`, and optional `due_count cần ôn` pill.
4. Show total card/mastered summary in the "Ôn tất cả thẻ" button or subtitle.

- [ ] **Step 3: Add Paper & Ink progress bar & recent card CSS in `frontend/src/styles.css`**

Add clean styles for `.study-recent-grid`, `.study-recent-card`, `.study-deck-progress`, `.study-progress-track`, `.study-progress-fill`, `.study-due-badge`, and `.study-time-meta`.

- [ ] **Step 4: Verify TypeScript & production build**

Run: `cd d:\DekiERD\DekiPdf\frontend; npx tsc -b; npm run build`  
Expected: Exit code 0 with zero TypeScript or Vite errors.
