# Daily Learning Dashboard & Spaced-Repetition Mastery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `/dashboard` (`Tổng quan`) landing page with a backend-persisted daily spaced-repetition roadmap (`1 → 3 → 7 → 14 → 30 → 60` days), `00:00` local-date reset, sequential 100%-`Dễ` deck unlocking, 1-pass final synthesis check-in & streak tracking, ephemeral daily forgotten-words view, and 7-day forecast.

**Architecture:** Extend `VocabFile` with 3 SRS schedule columns and add `daily_study_plans` + `daily_card_progress` tables in SQLAlchemy (with additive MySQL/SQLite migrations in `database.py`). Centralize all daily plan, `00:00` reset, sequential lock, streak, and forecast logic in `backend/app/services/dashboard_service.py`, exposed via `/api/v1/dashboard/*` endpoints and explicit `?daily=1` opt-in on the existing review/deck endpoints. On the frontend, add `features/dashboard/` (Dashboard page, Add-Deck modal, Synthesis pass), extend `useStudyDeck` / `studyScheduler` for `is_easy_today` daily resume, and promote `/dashboard` (`Tổng quan`) to the default authenticated route in `AppShell` and `AppRouter`.

**Tech Stack:** Python 3, FastAPI, SQLAlchemy 2, Pydantic v2, pytest (SQLite) | React 19, TypeScript (strict), React Router v7, Vite 6, Lucide React, CSS custom properties, `unslop-anything` detector.

**Spec:** `docs/superpowers/specs/2026-12-08-daily-dashboard-design.md`

## Global Constraints

- Database migrations must run safely on both MySQL (production) and SQLite (pytest) using `init_db()` additive migrations in `backend/app/database.py`.
- `00:00` reset and `study_date` (`YYYY-MM-DD`) are driven by client local calendar date validated within ±1 calendar day of UTC (no background cron).
- Lifetime `CardStudyProgress` (`lapses`, `ease_factor`, `repetitions`) must never be erased by `00:00` daily resets.
- `Từ hay quên hôm nay` is strictly an ephemeral virtual list on `/dashboard` for the current `study_date` — never creates a `VocabFile` or `VocabFolder`.
- Daily progress writes (`daily_card_progress`) occur ONLY in explicit daily mode (`study_date` + `vocab_file_id` passed) with backend sequential lock enforcement (`409 Conflict` if locked).
- Existing routes (`/library`, `/reader/:docId`, `/review/:docId`, `/study/*`, `/settings`) must continue working unchanged.
- Frontend must pass `tsc -b && vite build` with zero errors (`strict`, `noUnusedLocals`, `noUnusedParameters`) and pass `unslop-anything` detector review on all new/modified UI files.

## Review Focus

1. **Client submits a forged/stale `date` far outside ±1 day of UTC** → backend rejects with `400 Bad Request` rather than allowing backdated fake streaks. *(Pinned in Task 2 & Task 3)*
2. **User skips an entire scheduled SRS day without ever opening the app** → on the following day, `had_overdue_srs` is detected from `vocab_files.srs_stage >= 1 AND next_review_date < study_date`, resetting current streak to `0` (and next check-in starts at `1`). *(Pinned in Task 2)*
3. **Deck in today's plan has cards deleted mid-day (dropping to 0 active cards or making remaining cards 100% easy)** → empty decks are filtered out safely (no ZeroDivisionError) and progress recomputes from active cards only. *(Pinned in Task 2)*
4. **User reviews a card in `/study` (non-daily) or re-rates a card in an already-completed deck today** → non-daily reviews never touch `daily_card_progress`, and re-visiting a completed deck never drops `is_easy` to `False` or re-locks later decks. *(Pinned in Task 2 & Task 3)*
5. **User adds a brand-new deck after already checking in today, or adds a future-scheduled deck early** → `checked_in_at` / `streak_after_checkin` remain intact; early completion of a future deck (`next_review_date > study_date`) does not advance `srs_stage` or shift `next_review_date`. *(Pinned in Task 2 & Task 3)*

---

## File Structure

### Backend
- Modify: `backend/app/models.py` — add `srs_stage`, `next_review_date`, `last_completed_date` on `VocabFile`; add `DailyStudyPlan`, `DailyCardProgress` models.
- Modify: `backend/app/database.py` — add additive `ALTER TABLE` migrations for `vocab_files` SRS columns and ensure new tables create cleanly on MySQL & SQLite.
- Modify: `backend/app/schemas.py` — extend `CardReviewIn`, `StudyCardOut`, `VocabFileOut`; add Dashboard response/request schemas (`DashboardTodayOut`, `DashboardDeckOut`, `DashboardForgottenWordOut`, `DashboardForecastDayOut`, `DashboardWeekDayOut`, `DailyPlanAddDeckIn`, `DailySynthesisCompleteIn`, `DailySynthesisOut`).
- Create: `backend/app/services/dashboard_service.py` — pure service functions for local date validation, `get_or_sync_daily_plan`, `add_deck_to_daily_plan`, `remove_deck_from_daily_plan`, `record_daily_card_review`, `get_synthesis_cards`, `complete_daily_synthesis`, `build_dashboard_today`.
- Modify: `backend/app/main.py` — wire `/api/v1/dashboard/*` routes; pass `study_date` to `GET /api/v1/study/vocab-files/{file_id}` and `study_date` + `vocab_file_id` to `POST /api/v1/study/cards/{card_id}/review`.
- Create: `backend/tests/test_dashboard.py` — unit + API integration tests covering all SRS, rollover, streak, lock, synthesis, and edge cases.

### Frontend
- Modify: `frontend/src/types/erd.ts` — add `is_easy_today?: boolean | null` on `StudyCard`; add Dashboard TypeScript types.
- Create: `frontend/src/shared/api/dashboardApi.ts` — typed API client functions + `getLocalDateIso()` helper.
- Modify: `frontend/src/shared/api/index.ts` — export `dashboardApi`.
- Modify: `frontend/src/shared/api/studyApi.ts` — pass optional `study_date` / `vocab_file_id` in `fetchVocabFileStudyDeck` and `submitCardReview`.
- Modify: `frontend/src/utils/studyScheduler.ts` — support `dailyMode` flag in `initLearnSession` using `is_easy_today`.
- Modify: `frontend/src/features/study/hooks/useStudyDeck.ts` — accept `dailyDate?: string | null` to load `is_easy_today`, send `study_date` + `vocab_file_id` on review, and handle `409` locked errors.
- Modify: `frontend/src/features/study/pages/DeckPage.tsx` — detect `?daily=1` search param, wire `dailyDate`, guard locked decks back to `/dashboard`, and add a clear CTA back to `/dashboard` when 100% `Dễ` is reached.
- Create: `frontend/src/features/dashboard/DashboardPage.tsx` — main `/dashboard` page (Streak Hero + Weekly Strip, Lộ trình hôm nay, Từ hay quên hôm nay, Lịch ôn 7 ngày tới).
- Create: `frontend/src/features/dashboard/AddDailyDeckModal.tsx` — modal to add a new or early-practice `VocabFile` to today's plan.
- Create: `frontend/src/features/dashboard/DailySynthesisPage.tsx` — `/dashboard/synthesis` 1-pass quick-recall screen reusing DekiPdf card styling + TTS audio.
- Create: `frontend/src/styles/dashboard.css` — Light & Dark themed responsive styles for `/dashboard`, modal, and synthesis view.
- Modify: `frontend/src/styles/index.css` — import `./dashboard.css` (before `mobile-and-focus-learn.css`).
- Modify: `frontend/src/app/AppRouter.tsx` — add `/dashboard` and `/dashboard/synthesis` routes; redirect `/` and `*` to `/dashboard`.
- Modify: `frontend/src/app/AppShell.tsx` & `frontend/src/styles/mobile-and-focus-learn.css` — add `Tổng quan` tab to desktop `SlidingPillTabs` (3 tabs) and mobile bottom nav (4-column grid).

---

### Task 1: Backend Data Model, Migrations & Pydantic Schemas

**Files:**
- Modify: `backend/app/models.py:360-409`
- Modify: `backend/app/database.py:61-95`
- Modify: `backend/app/schemas.py:317-377`
- Test: `backend/tests/test_dashboard.py`

**Interfaces:**
- Produces:
  - `VocabFile.srs_stage: int`, `VocabFile.next_review_date: date | None`, `VocabFile.last_completed_date: date | None`
  - `DailyStudyPlan(id, user_id, study_date, deck_ids_json, had_overdue_srs, synthesis_completed_at, checked_in_at, streak_after_checkin, created_at, updated_at)`
  - `DailyCardProgress(id, plan_id, vocab_file_id, card_id, is_easy, forgot_count_today, last_rating, updated_at)`
  - Extended `CardReviewIn(rating, study_date=None, vocab_file_id=None)` and `StudyCardOut(..., is_easy_today=None)`
  - Schemas: `DashboardWeekDayOut`, `DashboardDeckOut`, `DashboardForgottenWordOut`, `DashboardForecastDayOut`, `DashboardTodayOut`, `DailyPlanAddDeckIn`, `DailySynthesisOut`, `DailySynthesisCompleteIn`, `DailySynthesisCompleteOut`

- [ ] **Step 1: Write the failing schema/migration smoke test in `backend/tests/test_dashboard.py`**

```python
from datetime import date
from app.database import init_db, SessionLocal
from app.models import DailyStudyPlan, DailyCardProgress, VocabFile


def test_dashboard_models_and_migrations_create_cleanly():
    init_db()
    assert hasattr(VocabFile, "srs_stage")
    assert hasattr(VocabFile, "next_review_date")
    assert hasattr(VocabFile, "last_completed_date")
    assert DailyStudyPlan.__tablename__ == "daily_study_plans"
    assert DailyCardProgress.__tablename__ == "daily_card_progress"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/test_dashboard.py::test_dashboard_models_and_migrations_create_cleanly -v`
Expected: FAIL (`ImportError: cannot import name 'DailyStudyPlan'`)

- [ ] **Step 3: Add models in `backend/app/models.py`, additive migrations in `backend/app/database.py`, and schemas in `backend/app/schemas.py`**

- In `backend/app/models.py`: import `Date` from `sqlalchemy`; add `srs_stage = Column(Integer, nullable=False, default=0)`, `next_review_date = Column(Date, nullable=True, index=True)`, `last_completed_date = Column(Date, nullable=True)` on `VocabFile`; add `DailyStudyPlan` (unique `(user_id, study_date)`) and `DailyCardProgress` (unique `(plan_id, vocab_file_id, card_id)` + index `(plan_id, vocab_file_id)`).
- In `backend/app/database.py`: inside `init_db()`'s `if "vocab_files" in table_names:` block, add safe additive `ALTER TABLE vocab_files ADD COLUMN` checks for `srs_stage INTEGER NOT NULL DEFAULT 0`, `next_review_date DATE NULL`, and `last_completed_date DATE NULL`.
- In `backend/app/schemas.py`: import `date`; add `is_easy_today: bool | None = None` to `StudyCardOut`; add `study_date: date | None = None` and `vocab_file_id: str | None = None` to `CardReviewIn`; add `srs_stage: int = 0`, `next_review_date: date | None = None`, `last_completed_date: date | None = None` to `VocabFileOut`; add all Dashboard Pydantic models (`DashboardWeekDayOut`, `DashboardDeckOut`, `DashboardForgottenWordOut`, `DashboardForecastDayOut`, `DashboardTodayOut`, `DailyPlanAddDeckIn`, `DailySynthesisOut`, `DailySynthesisCompleteIn`, `DailySynthesisCompleteOut`).

- [ ] **Step 4: Run test to verify it passes**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/test_dashboard.py::test_dashboard_models_and_migrations_create_cleanly -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backend/app/models.py backend/app/database.py backend/app/schemas.py backend/tests/test_dashboard.py
git commit -m "feat(backend): add daily dashboard models, migrations, and schemas"
```

---

### Task 2: Backend Daily SRS, `00:00` Reset, Lock & Streak Service

**Files:**
- Create: `backend/app/services/dashboard_service.py`
- Test: `backend/tests/test_dashboard.py`

**Interfaces:**
- Consumes: Task 1 models (`VocabFile`, `DailyStudyPlan`, `DailyCardProgress`, `FlashcardDraft`, `VocabFileCard`, `VocabFolder`, `CardStudyProgress`, `AnnotationItem`) and schemas.
- Produces in `backend/app/services/dashboard_service.py`:
  - `DECK_SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60]`
  - `validate_study_date(study_date: date, now_utc: datetime | None = None) -> date` (raises `HTTPException(400)` if outside UTC ± 1 day)
  - `get_or_sync_daily_plan(db: Session, user_id: str, study_date: date) -> DailyStudyPlan`
  - `add_deck_to_daily_plan(db: Session, user_id: str, study_date: date, vocab_file_id: str) -> DailyStudyPlan`
  - `remove_deck_from_daily_plan(db: Session, user_id: str, study_date: date, vocab_file_id: str) -> DailyStudyPlan`
  - `record_daily_card_review(db: Session, user_id: str, study_date: date, vocab_file_id: str, card_id: str, rating: StudyRating) -> None` (raises `HTTPException(409)` if deck is locked)
  - `get_synthesis_cards(db: Session, user_id: str, study_date: date) -> DailySynthesisOut`
  - `complete_daily_synthesis(db: Session, user_id: str, study_date: date) -> DailySynthesisCompleteOut`
  - `build_dashboard_today(db: Session, user_id: str, study_date: date) -> DashboardTodayOut`
  - `get_daily_easy_map(db: Session, user_id: str, study_date: date, vocab_file_id: str) -> dict[str, bool]`

- [ ] **Step 1: Write failing unit tests in `backend/tests/test_dashboard.py` covering all spec & Review Focus rules**

Tests to add:
1. `test_validate_study_date_rejects_far_dates` — asserts ±2 days from UTC raises `HTTPException(400)`.
2. `test_daily_plan_sequential_lock_and_100pct_easy_unlock` — Deck 1 + Deck 2 due today: Deck 2 starts `locked`, `record_daily_card_review` on Deck 2 raises `409`; rating Deck 1's cards `again`/`hard` increments `forgot_count_today` and keeps Deck 2 locked; rating all Deck 1 cards `easy` unlocks Deck 2 and advances Deck 1 to `srs_stage=1`, `next_review_date=today+1d`.
3. `test_midnight_reset_preserves_lapses_and_clears_daily_easy` — Deck 1 completed on Day 1 (`mastery_level="mastered"`); on Day 2 (`next_review_date == Day 2`), `build_dashboard_today` shows `easy_today_count == 0` (reset to `null`/0%) and empty `forgotten_today`, while `CardStudyProgress.lapses` remains intact.
4. `test_first_time_deck_rollover_vs_mandatory_srs_streak_break` —
   - Day 1: complete Deck 1 (`srs_stage=0 -> 1`, `next_review_date=Day 2`) + synthesis → `current_streak == 1`.
   - Day 2: complete Deck 1 (`srs_stage=1 -> 2`, `next_review_date=Day 5`) + synthesis → `current_streak == 2`.
   - Day 3 (gap day): add new Deck 2 (`srs_stage=0`), leave unfinished at 50% → on Day 4, Deck 2 rolls over at `0%` AND `current_streak` is STILL `2` (`had_overdue_srs == False`).
   - Skip Day 5 completely (no plan row created for Day 5) → on Day 6, `had_overdue_srs == True` and `current_streak == 0`; finishing Day 6 synthesis sets `streak_after_checkin == 1`.
5. `test_early_completion_does_not_advance_srs_and_post_checkin_add_keeps_streak` —
   - Adding a future-scheduled deck (`next_review_date > today`) and completing it does NOT change `srs_stage` or `next_review_date`.
   - Adding a new deck *after* checking in today keeps `checked_in_at` and `streak_after_checkin`, only resetting `synthesis_completed_at`.
6. `test_completed_deck_revisit_never_relocks_and_empty_deck_filtered` —
   - Re-rating a card `again` in an already-completed deck today keeps `is_easy=True` (does not re-lock Deck 2).
   - Deleting all cards from a deck in today's plan filters it cleanly with no division-by-zero.

- [ ] **Step 2: Run tests to verify they fail**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/test_dashboard.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'app.services.dashboard_service'`)

- [ ] **Step 3: Implement `backend/app/services/dashboard_service.py`**

Key implementation rules:
- `get_or_sync_daily_plan`:
  - Query active `VocabFile`s (having ≥ 1 non-superseded `FlashcardDraft` via `VocabFileCard`) owned by `user_id` where `next_review_date IS NOT NULL AND next_review_date <= study_date`, ordered by `next_review_date ASC, created_at ASC`.
  - Compute `overdue_srs_exists`: any active owned `VocabFile` with `srs_stage >= 1 AND next_review_date IS NOT NULL AND next_review_date < study_date`.
  - When creating a new plan row, set `had_overdue_srs = overdue_srs_exists` and `deck_ids_json = due_ids`.
  - When updating an existing plan row, prune deleted/empty deck IDs and append any newly due deck IDs not already in `deck_ids_json`.
- `add_deck_to_daily_plan`: validate deck ownership & ≥ 1 active card; append to `deck_ids_json`; if `vf.srs_stage == 0 and vf.next_review_date is None`, set `vf.next_review_date = study_date` (enabling `00:00` rollover); if `plan.synthesis_completed_at` was set, reset `plan.synthesis_completed_at = None` (preserving `checked_in_at` & `streak_after_checkin`).
- `remove_deck_from_daily_plan`: allow only if deck is not completed today AND (`(vf.srs_stage == 0 and vf.last_completed_date is None)` OR `(vf.next_review_date is not None and vf.next_review_date > study_date)`); remove from `deck_ids_json`, delete its `daily_card_progress` rows for `plan.id`, and if `vf.srs_stage == 0 and vf.last_completed_date is None`, restore `vf.next_review_date = None`.
- `record_daily_card_review`: check `vocab_file_id` is in `plan.deck_ids_json` and unlocked (`all(prev_done)`); if locked raise `HTTPException(409, detail="Vui lòng hoàn thành bài trước đó.")`. Check if deck was already completed today (`easy_count >= total_active`); upsert `DailyCardProgress` (`forgot_count_today += 1` when `rating in ("again", "hard")`; set `is_easy = True` if `rating == "easy"` or `was_already_completed` else `False`). Re-check completion: if now `easy_count >= total_active` and `vf.last_completed_date != study_date` and (`vf.next_review_date is None or vf.next_review_date <= study_date`), advance `srs_stage`, `next_review_date`, `last_completed_date`.
- `build_dashboard_today`: compute sequential deck statuses (`completed` | `active` | `locked`), `synthesis_unlocked`, `forgotten_today` (virtual query on `DailyCardProgress.forgot_count_today >= 1`, limit 20, NEVER creates any `VocabFile`), `current_streak` / `best_streak`, `week_days` (Mon–Sun), and `forecast_7d` (`study_date + 1`..`study_date + 7`).

- [ ] **Step 4: Run unit tests to verify all pass**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/test_dashboard.py -v`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add backend/app/services/dashboard_service.py backend/tests/test_dashboard.py
git commit -m "feat(backend): implement daily dashboard SRS, rollover, lock, and streak service"
```

---

### Task 3: Backend Dashboard REST Endpoints & Study Route Integration

**Files:**
- Modify: `backend/app/main.py:1541-1565` and `backend/app/main.py:1825-1880` (VocabFile study deck endpoint) + add `/api/v1/dashboard/*` endpoints
- Test: `backend/tests/test_dashboard.py`

**Interfaces:**
- Consumes: Task 2 `dashboard_service.py` functions and Task 1 schemas.
- Produces HTTP API:
  - `GET /api/v1/dashboard/today?date=YYYY-MM-DD` → `DashboardTodayOut`
  - `POST /api/v1/dashboard/today/decks` (`DailyPlanAddDeckIn`) → `DashboardTodayOut`
  - `DELETE /api/v1/dashboard/today/decks/{vocab_file_id}?date=YYYY-MM-DD` → `DashboardTodayOut`
  - `GET /api/v1/dashboard/today/synthesis?date=YYYY-MM-DD` → `DailySynthesisOut`
  - `POST /api/v1/dashboard/today/synthesis/complete` (`DailySynthesisCompleteIn`) → `DailySynthesisCompleteOut`
  - `GET /api/v1/study/vocab-files/{file_id}?filter=all&study_date=YYYY-MM-DD` → `DocumentStudyDeckOut` (with `is_easy_today` populated when `study_date` is provided)
  - `POST /api/v1/study/cards/{card_id}/review` (`CardReviewIn`) → updates `daily_card_progress` ONLY when `study_date` and `vocab_file_id` are both provided.

- [ ] **Step 1: Write failing FastAPI integration tests in `backend/tests/test_dashboard.py`**

Tests using FastAPI `TestClient` (following `backend/tests/test_api.py` auth setup):
1. `test_dashboard_api_full_daily_loop`: register/login → create folder + 2 decks (`TOEIC 1` with 2 cards, `TOEIC 2` with 1 card) → `POST /today/decks` for both → verify `GET /today` shows `TOEIC 1` active and `TOEIC 2` locked → verify `POST /study/cards/{t2_card}/review` with `study_date` + `vocab_file_id` returns `409` → verify reviewing `TOEIC 1` card WITHOUT `study_date` does NOT affect `easy_today_count` → rate `TOEIC 1` card `again` then `easy` (and 2nd card `easy`) → verify `TOEIC 2` unlocks and `forgotten_today` contains the forgotten card with `forgot_count_today == 1` while `VocabFile` count in DB is unchanged (still 2 — no phantom file!) → rate `TOEIC 2` card `easy` → verify `synthesis_unlocked == True` → `GET /today/synthesis` returns all 3 deduplicated cards → `POST /today/synthesis/complete` returns `checked_in == True` and `current_streak == 1`.
2. `test_dashboard_api_rejects_out_of_range_date`: `GET /api/v1/dashboard/today?date=2020-01-01` returns `400`.
3. `test_dashboard_api_delete_manual_deck`: `DELETE /api/v1/dashboard/today/decks/{id}?date=...` removes uncompleted new deck and restores `next_review_date = None`.

- [ ] **Step 2: Run integration tests to verify they fail**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/test_dashboard.py -k "api" -v`
Expected: FAIL (`404 Not Found`)

- [ ] **Step 3: Wire routes in `backend/app/main.py`**

- Import `dashboard_service` helpers and Dashboard schemas.
- Add the 5 `/api/v1/dashboard/*` routes using `Depends(get_db)` and `Depends(get_current_user)` with `validate_study_date`.
- In `review_study_card`: after `apply_sm2_review(prog, payload.rating)`, if `payload.study_date is not None and payload.vocab_file_id`: validate date and call `record_daily_card_review(db, current_user.id, payload.study_date, payload.vocab_file_id, card_id, payload.rating)` before `db.commit()`.
- In `get_vocab_file_study_cards`: accept optional `study_date: date | None = None`; when present, validate date, fetch `easy_map = get_daily_easy_map(...)`, and attach `is_easy_today=easy_map.get(card.id, False)` to each `StudyCardOut`.

- [ ] **Step 4: Run full backend test suite (`test_dashboard.py` + `test_api.py`)**

Run: `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/ -q`
Expected: ALL PASS (existing + new dashboard tests)

- [ ] **Step 5: Commit**

```bash
git add backend/app/main.py backend/tests/test_dashboard.py
git commit -m "feat(backend): expose daily dashboard API and daily study review hooks"
```

---

### Task 4: Frontend Types, Dashboard API Client & Daily Learn Mode Integration

**Files:**
- Modify: `frontend/src/types/erd.ts`
- Create: `frontend/src/shared/api/dashboardApi.ts`
- Modify: `frontend/src/shared/api/index.ts`
- Modify: `frontend/src/shared/api/studyApi.ts`
- Modify: `frontend/src/utils/studyScheduler.ts`
- Modify: `frontend/src/features/study/hooks/useStudyDeck.ts`
- Modify: `frontend/src/features/study/pages/DeckPage.tsx`

**Interfaces:**
- Consumes: Task 3 backend REST endpoints.
- Produces:
  - `getLocalDateIso(d?: Date): string` (returns local `YYYY-MM-DD`, never UTC `.toISOString().slice(0, 10)`)
  - `fetchDashboardToday(date?: string): Promise<DashboardToday>`
  - `addDeckToDailyPlan(vocabFileId: string, date?: string): Promise<DashboardToday>`
  - `removeDeckFromDailyPlan(vocabFileId: string, date?: string): Promise<DashboardToday>`
  - `fetchDailySynthesis(date?: string): Promise<DailySynthesisPayload>`
  - `completeDailySynthesis(date?: string): Promise<DailySynthesisCompleteResult>`
  - `initLearnSession(cards: StudyCard[], forceAll?: boolean, dailyMode?: boolean): LearnSessionInit`
  - `/study/file/:fileId/learn?daily=1` resumes `is_easy_today` cards, sends `study_date` + `vocab_file_id` on rating, redirects locked (`409`) back to `/dashboard`, and shows a primary **"Quay về Lộ trình hôm nay"** button when the deck hits 100% `Dễ`.

- [ ] **Step 1: Add Dashboard interfaces and `is_easy_today?: boolean | null` on `StudyCard` in `frontend/src/types/erd.ts`**

Match backend Pydantic fields 1-to-1 (`DashboardToday`, `DashboardDeck`, `DashboardForgottenWord`, `DashboardForecastDay`, `DashboardWeekDay`, `DailySynthesisPayload`, `DailySynthesisCompleteResult`).

- [ ] **Step 2: Create `frontend/src/shared/api/dashboardApi.ts`, re-export in `index.ts`, and extend `studyApi.ts`**

- Implement `getLocalDateIso()` using `getFullYear()`, `getMonth() + 1`, `getDate()` zero-padded (local timezone).
- Implement all 5 dashboard API calls using `apiFetch`.
- Update `fetchVocabFileStudyDeck(fileId, filter, studyDate?)` to pass `study_date` query param when provided.
- Update `submitCardReview(cardId, rating, dailyContext?: { studyDate: string; vocabFileId: string })` to include `study_date` and `vocab_file_id` in the POST body when provided.

- [ ] **Step 3: Update `studyScheduler.ts`, `useStudyDeck.ts`, and `DeckPage.tsx` for `?daily=1` mode**

- In `studyScheduler.ts`: add `dailyMode = false` parameter to `initLearnSession`; when `dailyMode` is true, treat `c.is_easy_today === true` (instead of `c.mastery_level === 'mastered'`) as graduated.
- In `useStudyDeck.ts`: accept optional `dailyDate?: string | null`; pass `dailyDate` to `fetchVocabFileStudyDeck`, pass `Boolean(dailyDate)` to `initLearnSession`, pass `{ studyDate: dailyDate, vocabFileId: targetId }` to `submitCardReview`, and accept optional `onLockedError?: (msg: string) => void` for `409` handling.
- In `DeckPage.tsx`: read `const isDailyMode = isLearnMode && kind === 'vocab_file' && searchParams.get('daily') === '1'`; when `isDailyMode` is true, pass `dailyDate: getLocalDateIso()`, navigate back to `/dashboard` on exit or `409` lock error, and show a primary **"Quay về Lộ trình hôm nay"** CTA on the completion screen.

- [ ] **Step 4: Run frontend build to verify zero TypeScript errors**

Run: `npm run build --prefix frontend`
Expected: Exit code 0, 0 TypeScript errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/types/erd.ts frontend/src/shared/api/ frontend/src/utils/studyScheduler.ts frontend/src/features/study/
git commit -m "feat(frontend): wire dashboard API client and daily learn mode resume"
```

---

### Task 5: Frontend Dashboard Page, Add-Deck Modal, Synthesis Page & Navigation

**Files:**
- Create: `frontend/src/features/dashboard/DashboardPage.tsx`
- Create: `frontend/src/features/dashboard/AddDailyDeckModal.tsx`
- Create: `frontend/src/features/dashboard/DailySynthesisPage.tsx`
- Create: `frontend/src/styles/dashboard.css`
- Modify: `frontend/src/styles/index.css`
- Modify: `frontend/src/app/AppRouter.tsx`
- Modify: `frontend/src/app/AppShell.tsx`
- Modify: `frontend/src/styles/mobile-and-focus-learn.css`

**Interfaces:**
- Consumes: Task 4 `dashboardApi.ts`, `useStudyDeck` / `studyApi` TTS helpers, `AppShell`, `SlidingPillTabs`, `useToast`.
- Produces:
  - Route `/dashboard` (default authenticated landing route) rendering `DashboardPage`
  - Route `/dashboard/synthesis` rendering `DailySynthesisPage` (focus-mode shell without top/bottom chrome, same as `/study/.../learn`)
  - Desktop nav (`SlidingPillTabs`): `Tổng quan` | `Đọc PDF & Đánh dấu` | `Học Flashcard`
  - Mobile bottom nav (4 columns): `Tổng quan` | `Đọc PDF` | `Flashcard` | `Cài đặt`

- [ ] **Step 1: Implement `frontend/src/features/dashboard/AddDailyDeckModal.tsx`**

Modal fetching `fetchVocabFolders()` when opened, listing user's folders & `VocabFile`s (≥ 1 card) not yet in `todayDeckIds`:
- Shows deck title, card count, and status badge (`Bài mới` if `next_review_date === null`, or `Lịch: DD/MM · Ôn sớm` if scheduled in the future).
- Search input to filter by name; click adds deck via `onAddDeck(vocabFileId)` and closes cleanly; supports `Esc` and backdrop click.

- [ ] **Step 2: Implement `frontend/src/features/dashboard/DashboardPage.tsx`**

Sections matching the approved spec (clean typography, Warm Paper & Ink light + `#2B2D31` dark tokens, keyboard-accessible buttons, zero fake check-in buttons):
1. **Streak & Weekly Check-in Hero:** Flame icon + `Chuỗi N ngày` + `Kỷ lục M ngày`, Monday–Sunday check-in pills (`checked_in`, `today_pending`, `missed`, `rest`, `future`), today's overall progress bar (`X/Y bài xong` + Check-in badge), warning note if `had_overdue_srs` reset streak today.
2. **Lộ trình hôm nay:** Header + `+ Thêm bài mới` button; ordered deck rows with step number, title, folder subtitle, SRS stage pill (`Bài mới` / `Mốc 1 ngày` / `Mốc 3 ngày`...), `easy_today / total` progress bar, optional remove button for removable uncompleted manual decks, and CTA (`Học ngay` / `Học tiếp` / `Đã xong` / locked indicator). Final row: **Tổng hợp cuối buổi** (locked until all decks are 100% `Dễ`; links to `/dashboard/synthesis` when unlocked; shows `Đã Check-in` when complete). Clean empty state when 0 decks are scheduled today with `+ Chọn bài học hôm nay` button.
3. **Secondary 2-Column Grid (1 column on mobile):**
   - **Từ hay quên hôm nay** (ephemeral daily list — shows `term`, `definition`, `Quên N lần`, source deck name, UK/US audio button; NO create-file action; clear empty state).
   - **Lịch ôn 7 ngày tới** (7-day bars/pills showing date label, deck count, card count, and hover/title deck list).

- [ ] **Step 3: Implement `frontend/src/features/dashboard/DailySynthesisPage.tsx`**

Focus-mode 1-pass quick recall screen (`/dashboard/synthesis`):
- Loads `fetchDailySynthesis()` on mount; redirects to `/dashboard` with toast if not unlocked or empty.
- Displays progress (`k / N từ`), flat crisp flashcard (no permanent 3D blur!), tap/Space to reveal definition, UK/US TTS pronunciation buttons, and single primary action **"Đã nhớ · Tiếp theo"** (`Enter`/`→`).
- Finishing last card calls `completeDailySynthesis()`, shows check-in + streak celebration state with **"Về Tổng quan"** button.

- [ ] **Step 4: Style in `frontend/src/styles/dashboard.css`, import in `index.css`, and wire `AppRouter.tsx` + `AppShell.tsx` + `mobile-and-focus-learn.css`**

- In `AppRouter.tsx`: lazy-load `DashboardPage` and `DailySynthesisPage`; add `<Route path="/dashboard" ... />` and `<Route path="/dashboard/synthesis" ... />`; change fallback `<Route path="*" element={<Navigate to="/dashboard" replace />} />`.
- In `AppShell.tsx`: include `dashboard` in `AppTab`, add `isDashboardSynthesis = location.pathname === '/dashboard/synthesis'` to `isFocusMode` (hiding header/bottom nav like learn mode), add `Tổng quan` tab to desktop `SlidingPillTabs` and mobile bottom nav (`grid-template-columns: repeat(4, 1fr)` in `mobile-and-focus-learn.css`), and keep `/dashboard` out of `sub-back-bar` (top-level route).

- [ ] **Step 5: Run frontend build to verify zero TypeScript/Vite errors**

Run: `npm run build --prefix frontend`
Expected: Exit code 0, 0 errors, 0 warnings.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/features/dashboard/ frontend/src/styles/dashboard.css frontend/src/styles/index.css frontend/src/styles/mobile-and-focus-learn.css frontend/src/app/AppRouter.tsx frontend/src/app/AppShell.tsx
git commit -m "feat(frontend): build daily dashboard page, synthesis flow, and navigation"
```

---

### Task 6: UI Anti-Slop Audit (`/unslop-anything`) & Full End-to-End Verification

**Files:**
- Inspect & polish: `frontend/src/features/dashboard/DashboardPage.tsx`, `AddDailyDeckModal.tsx`, `DailySynthesisPage.tsx`, `frontend/src/styles/dashboard.css`, `frontend/src/app/AppShell.tsx`
- Record visit: `.unslop-anything/visits/2026-12-08-*-daily-dashboard.md`

**Interfaces:**
- Consumes: Task 5 UI files + `.agents/skills/unslop-anything/scripts/detect.js`.
- Produces: Clean `detect.js` report, verified fixes for any critical/noticeable UI tells (focus rings, touch targets, light/dark contrast, responsive mobile fit, no layout shift / no 3D text blur), passing backend pytest + frontend production build.

- [ ] **Step 1: Run `unslop-anything` detector on all new/modified Dashboard UI files**

Run: `node .agents/skills/unslop-anything/scripts/detect.js frontend/src/features/dashboard frontend/src/styles/dashboard.css frontend/src/app/AppShell.tsx --platform web --json`
Expected: Review every hit in context.

- [ ] **Step 2: Fix any genuine findings from `detect.js` & manual visual/accessibility check**

Verify:
- Every hover-styled button has `:focus-visible` ring.
- All mobile touch targets ≥ 40px height, 4-tab bottom nav fits cleanly on 360px–414px without wrapping.
- Both Light (`Warm Paper & Ink`) and Dark (`#2B2D31`) themes have strong contrast using CSS variables (no hardcoded dark-only or light-only text colors).
- Synthesis flashcard renders crisp 2D text (zero GPU `preserve-3d` blur).

- [ ] **Step 3: Re-run `detect.js`, backend pytest, and frontend build**

Run:
1. `node .agents/skills/unslop-anything/scripts/detect.js frontend/src/features/dashboard frontend/src/styles/dashboard.css --platform web --json`
2. `DATABASE_URL=sqlite:////tmp/dekipdf_dash_test.db backend/.venv/bin/python -m pytest backend/tests/ -q`
3. `npm run build --prefix frontend`
Expected: 0 critical/noticeable detector findings, all pytest tests PASS, `tsc -b && vite build` exit 0.

- [ ] **Step 4: Save `/unslop-anything` visit report & commit polish**

```bash
git add frontend/ .unslop-anything/visits/
git commit -m "polish(dashboard): pass unslop-anything UI audit and final verification"
```
