# Multi-Day Learning Schedule & Per-Deck Roadmap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a dedicated `deck_study_schedules` table with automatic missed-day rollover, interactive multi-day calendar & day-detail inspection on `/dashboard`, a per-deck Roadmap & History view in `DeckPage`, and unified `00:00` daily reset across `/dashboard` and `/study`.

**Architecture:** Approach 1 from the approved spec — persist real `completed`, `rescheduled`, and active/pre-scheduled `scheduled` rows in `deck_study_schedules` (at most one active `scheduled` row per `VocabFile`, mirrored to `vocab_files.srs_stage` / `next_review_date`) while projecting remaining Ebbinghaus milestones (`1 → 3 → 7 → 14 → 30 → 60` days) dynamically. On the frontend, extend `/dashboard` with a clickable week strip, interactive month calendar, and dynamic day-detail panel, and extend `DeckPage` with a `Lộ trình & Lịch sử` tab backed by `DeckRoadmapPanel`.

**Tech Stack:** Python 3.14, FastAPI, SQLAlchemy (MySQL 8.0 + SQLite parity), Pydantic v2, pytest | React 19, TypeScript (strict), Vite, React Router, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-10-deck-schedule-roadmap-design.md`

## Global Constraints

- Database models and queries must work identically on MySQL 8.0 (production) and SQLite (pytest) via `init_db_with_retry()` in `backend/app/database.py`.
- All local calendar date boundaries use client-supplied `YYYY-MM-DD` (`getLocalDateIso()`), with `today` validated within `±1` calendar day of UTC and calendar/day inspection dates bounded within `±5` years of `today`.
- `VocabFile` invariant: at most ONE `DeckStudySchedule` row with `status == "scheduled"` per `vocab_file_id`; `vocab_files.next_review_date` and `vocab_files.srs_stage` stay mirrored to it.
- SRS stage ladder: `DECK_SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60]` with `stage_index` `0..6` (`0` = `"Bài mới"`, `1..6` = `"Mốc 1/3/7/14/30/60 ngày"`, `6` repeats `+60d`).
- Frontend strict TypeScript (`noUnusedLocals`, `noUnusedParameters`) must pass `npm run build` (`tsc -b && vite build`) with zero errors and follow Warm Paper & Ink light / `#2B2D31` dark CSS variables.
- Daily `00:00` resets must never erase `CardStudyProgress.lapses`, `ease_factor`, or `repetitions`, and existing `/dashboard` sequential mastery (`?daily=1`), synthesis, forgotten-words, and streak rules must keep passing.

## Review Focus

- **Multi-day absence rollover:** Missing a `stage_index >= 1` deck on Day 1 and returning on Day 4 must produce exactly one `rescheduled` row (`Day 1 → Day 4`), one active row on Day 4, `current_streak == 0`, and zero synthetic rows on Days 2–3 (covered in Task 1).
- **Pre-scheduling guardrails:** `POST /api/v1/dashboard/schedule` must reject past dates (`target_date < today`), empty decks (0 cards), and decks that already have an active `scheduled` row with HTTP `400` rather than creating duplicate active rows (covered in Task 2).
- **Past-day checked-in fallback:** Viewing a past date whose `DailyStudyPlan.checked_in_at` was earned via early practice or pre-migration (no `DeckStudySchedule` row on that date) must render those decks from `DailyStudyPlan` + `DailyCardProgress` rather than an empty checked-in day (covered in Task 2).
- **Invalid calendar / out-of-range dates:** Malformed `month` strings (`2026-13`, `abc`) or inspection dates beyond `±5` years of `today` must return clean HTTP `400` instead of `500` (covered in Task 2).
- **Partial `/study` browsing vs. Dashboard Check-in:** Rating 1 of 3 cards on an unstarted deck from `/study` (`enforce_sequential_lock=False`) must record `is_easy_today` (resetting to `0%` at `00:00`) without adding the unfinished deck to `DailyStudyPlan.deck_ids_json` or blocking today's synthesis/check-in (covered in Task 3).

---

### Task 1: `DeckStudySchedule` Model, Stage `0..6` Ladder & Automatic Missed-Day Rollover

**Files:**
- Modify: `backend/app/models.py` (add `DeckStudySchedule` after `DailyCardProgress`)
- Modify: `backend/app/schemas.py` (add `shifted_from_date: date | None = None` to `DashboardDeckOut`)
- Modify: `backend/app/services/dashboard_service.py` (stage `0..6` fix, `sync_user_deck_schedules`, completion/pre-scheduled `stage 0` pull-forward, rollover wiring into `get_or_sync_daily_plan`, `add_deck_to_daily_plan`, `remove_deck_from_daily_plan`, `record_daily_card_review`, `build_dashboard_today`)
- Create: `backend/tests/test_deck_schedules.py`

**Interfaces:**
- Produces:
  - ORM model `DeckStudySchedule` (`__tablename__ = "deck_study_schedules"`) in `backend/app/models.py`
  - `_next_stage_and_interval(stage_index: int) -> tuple[int, int]` in `backend/app/services/dashboard_service.py`
  - `sync_user_deck_schedules(db: Session, user_id: str, today: date, commit: bool = False) -> bool` in `backend/app/services/dashboard_service.py`
  - `DashboardDeckOut.shifted_from_date: date | None = None` in `backend/app/schemas.py`

- [ ] **Step 1: Write failing tests for model, stage `0..6` progression, lazy backfill, multi-day rollover, and `stage 0` early pull-forward**

Create `backend/tests/test_deck_schedules.py` (mirroring the isolated SQLite pattern from `backend/tests/test_dashboard.py`) with:
```python
def test_stage_6_reaches_60_day_label_and_repeats_60d():
    # Complete a deck across stages 0..6: assert stage_label reaches "Mốc 60 ngày" at stage 6
    # and completing stage 6 schedules next stage 6 at +60 days.

def test_missed_day_rollover_single_and_multi_day_absence():
    # Day 1: complete stage 0 -> schedules stage 1 on Day 2.
    # Jump straight to Day 5 (skipping Days 2, 3, 4) -> call build_dashboard_today(..., Day 5).
    # Assert Day 2 row is status=="rescheduled", shifted_to_date==Day 5.
    # Assert exactly ONE active status=="scheduled" row on Day 5 with shifted_from_date==Day 2, original_date==Day 2.
    # Assert ZERO rows exist for Days 3 and 4.
    # Assert dashboard.had_overdue_srs is True, dashboard.current_streak == 0,
    # and dashboard.decks[0].shifted_from_date == Day 2.
    # Calling build_dashboard_today again on Day 5 is idempotent (no duplicate rows).

def test_lazy_backfill_seeds_schedule_from_legacy_vocab_file():
    # VocabFile with srs_stage=2, next_review_date=Day 1, zero DeckStudySchedule rows.
    # Call build_dashboard_today(..., Day 2) -> backfills Day 1 row, rolls it to Day 2 as rescheduled->scheduled,
    # and preserves srs_stage=2.

def test_prescheduled_stage_0_completed_early_pulls_forward():
    # DeckStudySchedule(stage_index=0, scheduled_date=Day 4, original_date=Day 4, status="scheduled").
    # User adds deck to Day 1 and completes 100% easy -> stage 0 row becomes completed on Day 1,
    # and stage 1 row is scheduled on Day 2 (today + 1d).
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t1.db ./.venv/bin/python -m pytest tests/test_deck_schedules.py -v`
Expected: FAIL (`ImportError: cannot import name 'DeckStudySchedule'` / missing functions).

- [ ] **Step 3: Add `DeckStudySchedule` model in `backend/app/models.py` and `shifted_from_date` in `backend/app/schemas.py`**

Implement `DeckStudySchedule` with columns, `UniqueConstraint("vocab_file_id", "scheduled_date", "stage_index", name="uq_deck_sched_file_date_stage")`, and indexes `ix_deck_sched_user_date`, `ix_deck_sched_file_status` per Spec §5.2. Add `shifted_from_date: date | None = None` to `DashboardDeckOut`.

- [ ] **Step 4: Implement stage `0..6`, `sync_user_deck_schedules`, and schedule lifecycle wiring in `backend/app/services/dashboard_service.py`**

- Add `_next_stage_and_interval(stage_index: int) -> tuple[int, int]` (using `next_stage = min(stage_index + 1, len(DECK_SRS_INTERVALS_DAYS))`).
- Implement `sync_user_deck_schedules(db, user_id, today, commit=False) -> bool` (lazy backfill + single-transition rollover with `IntegrityError` guard + zero-card cleanup).
- Update `get_or_sync_daily_plan` to call `sync_user_deck_schedules` before resolving `due_files` and persist `had_overdue_srs`.
- Update `add_deck_to_daily_plan` (create `stage 0` `scheduled` row for brand-new decks) and `remove_deck_from_daily_plan` (delete `stage 0` `scheduled` row when removing an uncompleted first-time deck).
- Update `record_daily_card_review` & `_advance_deck_srs_if_due` to keep `active_row.easy_cards_count` / `total_cards_count` updated on partial reviews, mark `completed` + create next `scheduled` row on `100% Dễ`, and pull pre-scheduled `stage 0` rows forward when completed early.
- Update `build_dashboard_today` to attach `shifted_from_date` on `DashboardDeckOut` and determine week-strip `missed` status from `DeckStudySchedule` (`status == "rescheduled"` and `stage_index >= 1`) as well as overdue files.

- [ ] **Step 5: Run full backend test suite**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t1.db GOOGLE_DRIVE_FOLDER_ID="" GOOGLE_REFRESH_TOKEN="" ./.venv/bin/python -m pytest -v && rm -f /tmp/dekipdf_t1.db`
Expected: ALL tests in `test_deck_schedules.py`, `test_dashboard.py`, and `test_api.py` PASS.

- [ ] **Step 6: Commit Task 1**

```bash
git add backend/app/models.py backend/app/schemas.py backend/app/services/dashboard_service.py backend/tests/test_deck_schedules.py
git commit -m "feat(backend): add deck_study_schedules table and missed-day rollover"
```

---

### Task 2: Multi-Day Calendar, Day Detail, Future Pre-Scheduling & Per-Deck Roadmap APIs

**Files:**
- Modify: `backend/app/schemas.py` (add `DashboardCalendarDayOut`, `DashboardCalendarOut`, `DayScheduleItemOut`, `DashboardDayDetailOut`, `DeckScheduleCreateIn`, `DeckRoadmapEntryOut`, `DeckRoadmapUpcomingOut`, `DeckRoadmapOut`)
- Modify: `backend/app/services/dashboard_service.py` (add `validate_inspection_date`, `project_future_milestones`, `build_dashboard_calendar`, `build_dashboard_day_detail`, `schedule_deck_for_date`, `delete_deck_schedule`, `build_deck_roadmap`)
- Modify: `backend/app/main.py` (mount 5 new endpoints under `/api/v1/dashboard/*` and `/api/v1/study/vocab-files/{file_id}/roadmap`)
- Modify: `backend/tests/test_deck_schedules.py`

**Interfaces:**
- Consumes: `DeckStudySchedule`, `sync_user_deck_schedules`, `_next_stage_and_interval`, `_stage_label` from Task 1
- Produces:
  - `GET /api/v1/dashboard/calendar?month=YYYY-MM&today=YYYY-MM-DD` → `DashboardCalendarOut`
  - `GET /api/v1/dashboard/day?date=YYYY-MM-DD&today=YYYY-MM-DD` → `DashboardDayDetailOut`
  - `POST /api/v1/dashboard/schedule` (`DeckScheduleCreateIn`) → `DashboardDayDetailOut`
  - `DELETE /api/v1/dashboard/schedule/{schedule_id}?today=YYYY-MM-DD` → `DashboardDayDetailOut`
  - `GET /api/v1/study/vocab-files/{file_id}/roadmap?today=YYYY-MM-DD` → `DeckRoadmapOut`

- [ ] **Step 1: Write failing API & service tests covering calendar, past/today/future day detail, fallback union, pre-scheduling guardrails, invalid dates, and per-deck roadmap**

Add to `backend/tests/test_deck_schedules.py`:
```python
def test_calendar_and_day_detail_across_past_today_future():
    # Day 1 completed stage 0; Day 2 missed -> rolled to Day 3.
    # GET /api/v1/dashboard/calendar?month=YYYY-MM&today=Day3:
    #   assert Day 1 has completed_count>=1, Day 2 has rescheduled_count==1 & day_status=="missed",
    #   Day 3 has scheduled_count==1, future projected dates (+3d, +7d, ...) have projected_count>=1.
    # GET /api/v1/dashboard/day?date=Day2&today=Day3:
    #   assert relation=="past", item.status=="rescheduled", item.shifted_to_date==Day3.
    # GET /api/v1/dashboard/day?date=Day3+3d&today=Day3:
    #   assert relation=="future", item.status=="projected", item.is_projected is True.

def test_past_day_fallback_renders_early_practice_checked_in_plan():
    # Past DailyStudyPlan with checked_in_at set and a deck in deck_ids_json with DailyCardProgress
    # but zero DeckStudySchedule rows on that past date.
    # GET /api/v1/dashboard/day?date=past&today=today -> returns checked_in=True and non-empty items list.

def test_preschedule_future_deck_and_guardrails():
    # POST /api/v1/dashboard/schedule for unstarted deck on today+3d -> 200, status=="scheduled", can_remove=True.
    # Duplicate POST for same deck -> 400.
    # POST with target_date < today -> 400.
    # POST for empty deck (0 cards) -> 400.
    # DELETE /api/v1/dashboard/schedule/{id}?today=today -> 200, restores vf.next_review_date is None.

def test_calendar_rejects_invalid_month_and_far_dates():
    # month="2026-13" -> 400; date 10 years in future -> 400.

def test_deck_roadmap_endpoint_returns_history_active_and_upcoming():
    # Deck completed stage 0 on Day 1, missed stage 1 on Day 2 (rolled to Day 3).
    # GET /api/v1/study/vocab-files/{file_id}/roadmap?today=Day3:
    #   assert has_started is True, len(history)==2 (completed Day 1, rescheduled Day 2),
    #   active.scheduled_date==Day 3, active.shifted_from_date==Day 2,
    #   upcoming stages are [2, 3, 4, 5, 6] with projected dates matching +3, +7, +14, +30, +60 chain.
```

- [ ] **Step 2: Run new tests to verify they fail**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t2.db ./.venv/bin/python -m pytest tests/test_deck_schedules.py -v`
Expected: FAIL (404 / missing functions).

- [ ] **Step 3: Add Pydantic schemas in `backend/app/schemas.py`**

Define `DashboardCalendarDayStatus`, `DashboardCalendarDayOut`, `DashboardCalendarOut`, `DayRelation`, `DayScheduleItemStatus`, `DayScheduleItemOut`, `DashboardDayDetailOut`, `DeckScheduleCreateIn`, `DeckRoadmapEntryOut`, `DeckRoadmapUpcomingOut`, `DeckRoadmapOut` matching Spec §5.6.

- [ ] **Step 4: Implement projection, calendar, day-detail, pre-schedule, and roadmap service functions in `backend/app/services/dashboard_service.py` and mount routes in `backend/app/main.py`**

- Implement `validate_inspection_date(target_date: date, ref_today: date) -> date` (`abs((target_date - ref_today).days) <= 366 * 5`) and strict `YYYY-MM` month parsing (`calendar.monthrange`).
- Implement `project_future_milestones(stage_index: int, anchor_date: date, *, max_date: date | None = None, stop_at_stage_6: bool = True) -> list[tuple[int, date]]`.
- Implement `build_dashboard_calendar`, `build_dashboard_day_detail` (including §5.3.1 past-day union/fallback with `DailyStudyPlan` + `DailyCardProgress`), `schedule_deck_for_date`, `delete_deck_schedule`, and `build_deck_roadmap`.
- Mount all 5 endpoints in `backend/app/main.py` behind `Depends(get_current_user)`.

- [ ] **Step 5: Run full backend test suite**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t2.db GOOGLE_DRIVE_FOLDER_ID="" GOOGLE_REFRESH_TOKEN="" ./.venv/bin/python -m pytest -v && rm -f /tmp/dekipdf_t2.db`
Expected: ALL backend tests PASS.

- [ ] **Step 6: Commit Task 2**

```bash
git add backend/app/schemas.py backend/app/services/dashboard_service.py backend/app/main.py backend/tests/test_deck_schedules.py
git commit -m "feat(backend): add multi-day calendar, day detail, pre-schedule and deck roadmap APIs"
```

---

### Task 3: Unified `/study` ↔ `/dashboard` Daily Sync & `00:00` Reset (Backend)

**Files:**
- Modify: `backend/app/schemas.py` (`CardReviewIn.enforce_sequential_lock: bool = True`, add `srs_stage`, `stage_label`, `next_review_date`, `easy_today_count`, `daily_progress_pct` to `StudyDeckProgressOut` and `VocabFileProgressOut`)
- Modify: `backend/app/services/dashboard_service.py` (update `record_daily_card_review` with `enforce_sequential_lock: bool = True` and `/study` enrollment rules per Spec §5.5)
- Modify: `backend/app/main.py` (pass `enforce_sequential_lock` in `review_study_card`; accept optional `study_date: date_type | None = None` on `GET /api/v1/study/overview` and populate daily/SRS fields)
- Modify: `backend/tests/test_deck_schedules.py`

**Interfaces:**
- Consumes: `DeckStudySchedule`, `sync_user_deck_schedules` from Task 1
- Produces:
  - `POST /api/v1/study/cards/{card_id}/review` accepting `{ rating, study_date?, vocab_file_id?, enforce_sequential_lock?: bool }`
  - `GET /api/v1/study/overview?study_date=YYYY-MM-DD` returning `StudyOverviewOut` with `srs_stage`, `stage_label`, `next_review_date`, `easy_today_count`, `daily_progress_pct` on `VocabFileProgressOut` and `StudyDeckProgressOut`

- [ ] **Step 1: Write failing tests for unlocked `/study` sync, partial browsing not blocking Check-in, `100% Dễ` auto-enrollment, and `study/overview` `00:00` daily reset**

Add to `backend/tests/test_deck_schedules.py`:
```python
def test_study_unlocked_partial_review_does_not_block_dashboard_checkin():
    # Deck A is in today's plan (100% easy). Deck B is unstarted (3 cards).
    # Review 1 card of Deck B with study_date=today, vocab_file_id=B, enforce_sequential_lock=False.
    # Assert Deck B is NOT added to today's DailyStudyPlan.deck_ids_json,
    # Dashboard synthesis & check-in still succeed for Deck A,
    # and GET /api/v1/vocab/files/{B}/study-cards?study_date=today shows 1 card is_easy_today=True,
    # while on tomorrow (today+1) it resets to 0 cards is_easy_today=True.

def test_study_unlocked_100pct_easy_auto_enrolls_new_deck_into_srs():
    # Unstarted Deck B (2 cards): review both cards "easy" with enforce_sequential_lock=False.
    # Assert DeckStudySchedule(stage 0, completed on today) and DeckStudySchedule(stage 1, scheduled on tomorrow) exist,
    # and vf.srs_stage == 1, vf.next_review_date == tomorrow.

def test_study_overview_with_study_date_resets_daily_progress_at_midnight():
    # Deck A completed today (next_review_date = tomorrow): overview on today shows daily_progress_pct=100;
    # overview on tomorrow shows daily_progress_pct=0, easy_today_count=0, next_review_date=tomorrow.
    # Unstarted Deck B reviewed 1/2 easy today: overview on today shows daily_progress_pct=50;
    # overview on tomorrow shows daily_progress_pct=0.
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t3.db ./.venv/bin/python -m pytest tests/test_deck_schedules.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement backend `/study` sync and `/study/overview?study_date=...` updates**

- Update `CardReviewIn`, `StudyDeckProgressOut`, `VocabFileProgressOut` in `backend/app/schemas.py`.
- Update `record_daily_card_review` in `backend/app/services/dashboard_service.py` to honor `enforce_sequential_lock` per Spec §5.5(2) (preserving lifetime `CardStudyProgress` SM-2 behavior).
- Update `review_study_card` and `get_study_overview` in `backend/app/main.py` (when `study_date` is passed to `get_study_overview`, call `sync_user_deck_schedules` and query today's `DailyCardProgress` in a single batched query).

- [ ] **Step 4: Run full backend test suite**

Run: `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_t3.db GOOGLE_DRIVE_FOLDER_ID="" GOOGLE_REFRESH_TOKEN="" ./.venv/bin/python -m pytest -v && rm -f /tmp/dekipdf_t3.db`
Expected: ALL backend tests PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add backend/app/schemas.py backend/app/services/dashboard_service.py backend/app/main.py backend/tests/test_deck_schedules.py
git commit -m "feat(backend): sync /study reviews with daily schedule and 00:00 reset"
```

---

### Task 4: Frontend Types, API Clients & Unified `/study` Daily Reset

**Files:**
- Modify: `frontend/src/types/erd.ts` (add calendar, day-detail, schedule, roadmap types; add `shifted_from_date` to `DashboardDeck`; add `srs_stage`, `stage_label`, `next_review_date`, `easy_today_count`, `daily_progress_pct` to `VocabFileProgress` & `StudyDeckProgress`)
- Modify: `frontend/src/shared/api/dashboardApi.ts` (add `fetchDashboardCalendar`, `fetchDashboardDay`, `scheduleDeckForDate`, `deleteDeckSchedule`, `fetchDeckRoadmap`)
- Modify: `frontend/src/shared/api/studyApi.ts` (pass optional `studyDate` to `fetchStudyOverview`; add `enforceSequentialLock` option on `submitCardReview`)
- Modify: `frontend/src/shared/api/index.ts` (re-export new API functions)
- Modify: `frontend/src/features/study/StudyLayout.tsx` (pass `getLocalDateIso()` to `fetchStudyOverview`)
- Modify: `frontend/src/features/study/hooks/useStudyDeck.ts` (pass `dailyDate` & `enforceSequentialLock` for all `vocab_file` learn sessions so `initLearnSession` resets at `00:00`)
- Modify: `frontend/src/features/study/pages/DeckPage.tsx` (compute `studyDate = getLocalDateIso()` for `vocab_file` Learn Mode while keeping `isDailyMode` strictly for `?daily=1` sequential-lock guard & exit URL)
- Modify: `frontend/src/features/study/pages/StudyHomePage.tsx` & `frontend/src/features/study/pages/StudyLibraryPage.tsx` (render daily reset progress vs `100% · Hẹn ôn DD/MM` vs `Chưa lên lộ trình` per Spec §5.5(4))

**Interfaces:**
- Consumes: Backend APIs from Tasks 1–3
- Produces:
  - Types: `DashboardCalendar`, `DashboardCalendarDay`, `DashboardDayDetail`, `DayScheduleItem`, `DeckRoadmap`, `DeckRoadmapEntry`, `DeckRoadmapUpcoming` in `frontend/src/types/erd.ts`
  - API helpers: `fetchDashboardCalendar`, `fetchDashboardDay`, `scheduleDeckForDate`, `deleteDeckSchedule`, `fetchDeckRoadmap` in `frontend/src/shared/api`

- [ ] **Step 1: Add TypeScript types in `frontend/src/types/erd.ts` and API functions in `dashboardApi.ts`, `studyApi.ts`, `index.ts`**

Match exact JSON shapes from Tasks 1–3.

- [ ] **Step 2: Wire `studyDate` and `00:00` reset into `StudyLayout.tsx`, `useStudyDeck.ts`, `DeckPage.tsx`, `StudyHomePage.tsx`, and `StudyLibraryPage.tsx`**

- In `DeckPage.tsx` + `useStudyDeck.ts`: pass `studyDate = kind === 'vocab_file' && isLearnMode ? getLocalDateIso() : null` and `enforceSequentialLock = isDailyMode`. Keep `DeckPage` browse/list filters on lifetime SM-2.
- In `StudyHomePage.tsx` & `StudyLibraryPage.tsx`: apply the 3-state display rule from Spec §5.5(4) (due today → `daily_progress_pct` + stage pill; future SRS → `100% · Hẹn ôn DD/MM`; unstarted → `daily_progress_pct` + `Chưa lên lộ trình`).

- [ ] **Step 3: Verify strict TypeScript & Vite production build**

Run: `cd frontend && npm run build`
Expected: `tsc -b && vite build` exits 0 with zero errors.

- [ ] **Step 4: Commit Task 4**

```bash
git add frontend/src/types/erd.ts frontend/src/shared/api/ frontend/src/features/study/
git commit -m "feat(frontend): wire schedule APIs and unified 00:00 daily reset in /study"
```

---

### Task 5: Interactive Multi-Day Calendar & Day-Detail UI on `/dashboard`

**Files:**
- Create: `frontend/src/features/dashboard/DashboardCalendarCard.tsx`
- Create: `frontend/src/features/dashboard/DashboardDayDetail.tsx`
- Modify: `frontend/src/features/dashboard/AddDailyDeckModal.tsx` (accept optional `targetDate` & `onlyUnstarted` props so the same modal handles both adding to today and pre-scheduling unstarted decks onto future dates)
- Modify: `frontend/src/features/dashboard/DashboardPage.tsx` (integrate `selectedDate`, clickable week strip, `DashboardCalendarCard`, `DashboardDayDetail`, `"Dời từ DD/MM"` badge on today's rolled-over decks, and future pre-scheduling actions)
- Modify: `frontend/src/styles/dashboard.css` (calendar grid, status dots, selected date ring, day-detail badges & shifted pills, light/dark token parity & mobile layout)

**Interfaces:**
- Consumes: `fetchDashboardCalendar`, `fetchDashboardDay`, `scheduleDeckForDate`, `deleteDeckSchedule`, `DashboardCalendar`, `DashboardDayDetail` from Task 4
- Produces: Interactive multi-day `/dashboard` allowing inspection of any past/today/future date and pre-scheduling of unstarted decks on future dates

- [ ] **Step 1: Create `DashboardCalendarCard.tsx` and `DashboardDayDetail.tsx`**

- `DashboardCalendarCard`: renders Mon–Sun month calendar with `‹` / `›` month navigation, `"Hôm nay"` reset button, selected date highlight, and status dots (`checked_in` / `completed` green, `missed` amber, `scheduled` / `today_pending` primary accent, `projected` muted hollow dot).
- `DashboardDayDetail`: renders read-only past-day detail (check-in badge, completed ✓ and rescheduled ↷ rows with `"Chuyển sang DD/MM"`, clickable deck links to `/study/file/:id?tab=roadmap`) OR future-day plan (persisted `scheduled` rows with remove action for `stage 0`, projected SRS rows labeled `"Dự kiến"`, and `"+ Lên lịch bài mới"` button).

- [ ] **Step 2: Update `AddDailyDeckModal.tsx`, `DashboardPage.tsx`, and `dashboard.css`**

- Make every day cell in `DashboardPage`'s week strip clickable (`button` with `aria-pressed`) to select that date.
- Replace the static 7-day forecast card with `DashboardCalendarCard`.
- When `selectedDate === todayDate`, show today's interactive roadmap (with `"Dời từ DD/MM"` pill when `deck.shifted_from_date` is set); when `selectedDate !== todayDate`, show `DashboardDayDetail` with `"← Quay về hôm nay"`.
- Refresh both `today` dashboard and active calendar `month` whenever a deck is added, pre-scheduled, or removed.

- [ ] **Step 3: Verify strict TypeScript & Vite production build**

Run: `cd frontend && npm run build`
Expected: `tsc -b && vite build` exits 0 with zero errors.

- [ ] **Step 4: Commit Task 5**

```bash
git add frontend/src/features/dashboard/ frontend/src/styles/dashboard.css
git commit -m "feat(dashboard): add interactive monthly calendar and multi-day detail inspector"
```

---

### Task 6: Per-Deck Roadmap & History UI (`DeckRoadmapPanel` in `DeckPage`)

**Files:**
- Create: `frontend/src/features/study/components/DeckRoadmapPanel.tsx`
- Modify: `frontend/src/features/study/pages/DeckPage.tsx` (extend `ViewMode` to `'flip' | 'list' | 'roadmap'`, read `?tab=roadmap`, add clickable SRS status pill in vocab file banner, render `DeckRoadmapPanel`)
- Modify: `frontend/src/styles/dashboard.css` (vertical roadmap timeline styles, summary strip, node colors for `completed` / `rescheduled` / `active` / `projected`, dark/light & mobile support)

**Interfaces:**
- Consumes: `fetchDeckRoadmap`, `scheduleDeckForDate`, `DeckRoadmap` from Task 4
- Produces: Complete per-deck history & future plan view accessible from both `/study/file/:fileId` and Dashboard day-detail deep links (`/study/file/:fileId?tab=roadmap`)

- [ ] **Step 1: Create `DeckRoadmapPanel.tsx`**

- Fetches `fetchDeckRoadmap(vocabFileId, getLocalDateIso())`.
- Renders summary header (current stage pill, next review date, completed count, missed/shifted count) + contextual CTA:
  - Not started → `"Bắt đầu lộ trình hôm nay"` (`scheduleDeckForDate(vocabFileId, today, today)` → reload roadmap & notify parent).
  - Active & due today (`active.scheduled_date === today`) → `"Vào học hôm nay"` (navigates to `/study/file/${vocabFileId}/learn` unlocked).
  - Scheduled in future → displays `"Lần ôn tiếp theo: DD/MM/YYYY"`.
- Renders chronological vertical timeline: `history` (`completed` green ✓, `rescheduled` amber ↷ `"Chưa xong → Chuyển sang DD/MM"`), `active` (primary node with live progress bar + `"Dời từ DD/MM"` badge if shifted), and `upcoming` (dashed muted nodes through `Mốc 60 ngày` with caption *"Ngày dự kiến — tự động cập nhật nếu bạn dời lịch"*).

- [ ] **Step 2: Wire `DeckRoadmapPanel` and `?tab=roadmap` into `DeckPage.tsx` and add timeline CSS in `dashboard.css`**

- Extend `ViewMode` for `kind === 'vocab_file'` to include `'roadmap'` (`Lộ trình & Lịch sử`) in `SlidingPillTabs`.
- Initialize `viewMode` to `'roadmap'` when `searchParams.get('tab') === 'roadmap'`.
- Show a clickable SRS status pill in `.vocab-sync-meta` inside the deck banner so users immediately see the deck's stage/next review date and can jump to the Roadmap tab in 1 click.

- [ ] **Step 3: Full end-to-end verification (Backend pytest + Frontend build)**

Run:
1. `cd backend && DATABASE_URL=sqlite:////tmp/dekipdf_final.db GOOGLE_DRIVE_FOLDER_ID="" GOOGLE_REFRESH_TOKEN="" ./.venv/bin/python -m pytest -v && rm -f /tmp/dekipdf_final.db`
2. `cd frontend && npm run build`
Expected: All backend tests PASS and frontend production build exits 0 with zero errors.

- [ ] **Step 4: Commit Task 6**

```bash
git add frontend/src/features/study/components/DeckRoadmapPanel.tsx frontend/src/features/study/pages/DeckPage.tsx frontend/src/styles/dashboard.css
git commit -m "feat(study): add per-deck Roadmap and History timeline tab in DeckPage"
```
