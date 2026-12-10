# Multi-Day Learning Schedule & Per-Deck Roadmap Design

- **Date:** 2026-12-10
- **Status:** Ready for user approval (builder-checked)
- **Scope:** Full-stack feature — new `deck_study_schedules` DB table & migration, automatic missed-day rollover service, multi-day calendar & day-detail REST APIs, per-deck roadmap & history API, `/study` ↔ `/dashboard` daily sync (`00:00` reset everywhere), interactive Dashboard calendar/day inspector UI, and per-deck Roadmap & History tab inside `DeckPage`.

---

## 1. Intent & Why

Currently, DekiPdf's Daily Dashboard (`/dashboard`) only exposes **today's** deck checklist plus a non-interactive 7-day bar chart, while individual flashcard decks in `/study` have no visibility into their spaced-repetition schedule (`1 → 3 → 7 → 14 → 30 → 60` days) or study history. Furthermore:
1. `vocab_files` only stores a single mutable `next_review_date` and `last_completed_date` — once a deck advances to the next stage, prior completion dates and missed/shifted dates are permanently lost.
2. Studying a deck from `/study` (without `?daily=1`) does not record daily progress or enter the SRS schedule, causing decks studied in `/study` to appear permanently stuck at `100%` across day boundaries instead of resetting cleanly at `00:00`.

This feature introduces a first-class **`deck_study_schedules`** table as the source of truth for every deck's scheduled, completed, and missed/rolled-over study days, powering:
- **Multi-day inspection on `/dashboard`**: interactive calendar & clickable week strip to inspect detailed deck schedules for **past days**, **today**, and **future days** (including pre-scheduling brand-new decks onto future dates).
- **Per-deck Roadmap & History on `/study/file/:fileId`**: full chronological timeline of completed milestones, missed days shifted forward, today's active session, and projected future review dates.
- **Automatic missed-day rollover**: if a scheduled deck is not completed before `00:00` local time, the missed date is preserved in history as `rescheduled` (`Chuyển sang ngày tiếp theo`) and the active milestone automatically shifts to the next day (shifting all projected future milestones cleanly with it).
- **Unified `00:00` daily reset across `/dashboard` and `/study`**: studying any `VocabFile` in Focus Learn Mode syncs with today's daily progress & schedule so progress resets cleanly at local midnight everywhere.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Add `deck_study_schedules` table (compatible with both MySQL and SQLite via `init_db_with_retry()`).
- Record exact per-deck history (`completed` and `rescheduled` rows with card progress snapshots) while dynamically projecting remaining future Ebbinghaus milestones (`1, 3, 7, 14, 30, 60` days).
- Automatically roll over any uncompleted `scheduled` row whose `scheduled_date < today` to `today`, marking the old row `rescheduled` with `shifted_to_date = today` and setting `shifted_from_date` on the new row.
- Let learners click **any date** (past, today, future) on `/dashboard` (via week strip or interactive monthly calendar) to view full per-deck details for that date, and optionally pre-schedule unstarted decks onto future dates.
- Add a **`Lộ trình & Lịch sử`** view tab inside `DeckPage` (`/study/file/:fileId`) showing the deck's full history, active milestone, and projected future review dates, plus a 1-click **"Bắt đầu lộ trình hôm nay"** CTA for unstarted decks.
- Automatically sync Focus Learn reviews on `VocabFile`s launched from `/study` into today's `daily_card_progress` and `deck_study_schedules` (without blocking `/study` with sequential dashboard locks), ensuring `00:00` daily reset works consistently across both tabs.

### Non-Goals
- Manual drag-and-drop rescheduling of individual future SRS milestones (`Mốc 3 ngày`, `Mốc 7 ngày`, etc.).
- Custom user-editable SRS interval arrays (keeps fixed ladder `[1, 3, 7, 14, 30, 60]` days).
- Push notifications, email reminders, or external Google Calendar sync.
- Multi-day editing of past history (past days are strictly read-only).

### Anti-Goals
- **Silent history loss:** Advancing a deck's `srs_stage` or rolling over a missed day MUST NEVER erase or overwrite the record of past completed or missed dates.
- **Intermediate row bloat on multi-day absence:** If a user is away for 14 days, rollover MUST NOT create 14 synthetic `rescheduled` rows — it marks the single missed `scheduled` row as `rescheduled` (`shifted_to_date = today`) and creates one active row for `today`.
- **Duplicate schedule rows:** Concurrent `/dashboard/today` or `/study` requests MUST NEVER create duplicate `scheduled` rows for the same `(vocab_file_id, scheduled_date, stage_index)`.
- **Breaking existing `/dashboard` sequential mastery & check-in rules:** Today's sequential deck unlock (`?daily=1`), `100% Dễ`, final synthesis pass, ephemeral forgotten words, and Streak reset on missed mandatory SRS (`stage_index >= 1`) MUST remain intact.
- **Erasing lifetime SM-2 stats:** Daily `00:00` resets MUST NOT zero out `CardStudyProgress.lapses`, `ease_factor`, or `repetitions`.

---

## 3. Constraints

- **MySQL + SQLite parity:** All new tables, enums, indexes, and queries must work identically on MySQL 8.0 (production Docker) and SQLite (pytest).
- **Local timezone correctness:** All calendar boundaries (`today`, `scheduled_date`, month grids) use the client's local `YYYY-MM-DD` date (`getLocalDateIso()`), validated on the backend within `±1` calendar day of UTC for `today` (while calendar/day inspection accepts any valid `YYYY-MM-DD` date within a reasonable range, e.g., `±5 years` of `today`).
- **Backward compatibility:** Existing `vocab_files.srs_stage`, `next_review_date`, `last_completed_date` columns remain synchronized with the active `deck_study_schedules` row so all existing queries and tests continue working. Existing rows with `next_review_date IS NOT NULL` and no schedule rows are lazily backfilled on first sync.
- **Strict TypeScript + design system:** Frontend adheres to strict TS (`noUnusedLocals`, `noUnusedParameters`) and Warm Paper & Ink light / `#2B2D31` dark CSS variables.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Approach 1: Event-based `deck_study_schedules` table + dynamic future projection** | Store real `completed`, `rescheduled`, and active/pre-scheduled `scheduled` rows in `deck_study_schedules`; project remaining future Ebbinghaus milestones (`+1, +3, +7, +14, +30, +60`d) dynamically from each deck's active row. | Preserves full history & missed-day shift trail with zero cascade-update bugs; supports pre-scheduling new decks on future dates; tiny O(N decks) projection math for calendar/roadmap views. | **Picked by user** |
| **Approach 2: Materialized future rows (pre-insert all 7 stages in DB)** | Insert all 7 stage rows into DB when a deck begins its roadmap; cascade-shift future rows on every missed/early day. | Trivial future-date SQL queries, but high mutation complexity & stale-row risk during multi-day gaps or deck removals. | Rejected |
| **Approach 3: Reuse `vocab_files.next_review_date` without a new table** | Compute calendar solely from `daily_study_plans` and `vocab_files.next_review_date`. | Cannot record per-deck historical completion dates or missed/shifted days once `next_review_date` is overwritten. | Rejected |

---

## 5. Detailed Design

### 5.1 SRS Stage Indexing Fix (`0..6`)
Keep `DECK_SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60]` (6 intervals).
Define `stage_index` cleanly as `0..6`:
- `0`: `"Bài mới"` → completing schedules `stage_index = 1` at `today + 1 day` (`"Mốc 1 ngày"`)
- `1`: `"Mốc 1 ngày"` → completing schedules `stage_index = 2` at `today + 3 days` (`"Mốc 3 ngày"`)
- `2`: `"Mốc 3 ngày"` → completing schedules `stage_index = 3` at `today + 7 days` (`"Mốc 7 ngày"`)
- `3`: `"Mốc 7 ngày"` → completing schedules `stage_index = 4` at `today + 14 days` (`"Mốc 14 ngày"`)
- `4`: `"Mốc 14 ngày"` → completing schedules `stage_index = 5` at `today + 30 days` (`"Mốc 30 ngày"`)
- `5`: `"Mốc 30 ngày"` → completing schedules `stage_index = 6` at `today + 60 days` (`"Mốc 60 ngày"`)
- `6`: `"Mốc 60 ngày"` → completing schedules `stage_index = 6` at `today + 60 days` (steady-state 60-day maintenance cycle)

Helper `_next_stage_and_interval(stage_index)`:
- `interval_days = DECK_SRS_INTERVALS_DAYS[min(stage_index, len(DECK_SRS_INTERVALS_DAYS) - 1)]`
- `next_stage = min(stage_index + 1, len(DECK_SRS_INTERVALS_DAYS))` (so `5 -> 6`, `6 -> 6`)

Helper `_stage_label(stage_index, is_early_practice=False)`:
- `is_early_practice` → `"Ôn sớm"`
- `stage_index <= 0` → `"Bài mới"`
- else → `f"Mốc {DECK_SRS_INTERVALS_DAYS[min(stage_index - 1, len(DECK_SRS_INTERVALS_DAYS) - 1)]} ngày"` (`1→1d, 2→3d, 3→7d, 4→14d, 5→30d, 6→60d`).

### 5.2 New Database Table: `deck_study_schedules`

SQLAlchemy model `DeckStudySchedule` in `backend/app/models.py`:
- `id: String(36)` PK (`default=new_uuid`)
- `user_id: String(36)` FK → `users.id` (`ON DELETE CASCADE`), `nullable=False`
- `vocab_file_id: String(36)` FK → `vocab_files.id` (`ON DELETE CASCADE`), `nullable=False`
- `stage_index: Integer, nullable=False, default=0`
- `scheduled_date: Date, nullable=False`
- `original_date: Date, nullable=False` — initial date for this stage before any missed-day shifts
- `shifted_from_date: Date, nullable=True` — previous date this row rolled over from (null if not shifted)
- `shifted_to_date: Date, nullable=True` — set on `rescheduled` rows to indicate which date this milestone moved to
- `status: SqlEnum("scheduled", "completed", "rescheduled", name="deck_schedule_status_enum"), nullable=False, default="scheduled"`
- `easy_cards_count: Integer, nullable=False, default=0`
- `total_cards_count: Integer, nullable=False, default=0`
- `completed_at: DateTime, nullable=True`
- `created_at: DateTime, nullable=False, default=utcnow`
- `updated_at: DateTime, nullable=False, default=utcnow, onupdate=utcnow`

Constraints & Indexes:
- `UniqueConstraint("vocab_file_id", "scheduled_date", "stage_index", name="uq_deck_sched_file_date_stage")`
- `Index("ix_deck_sched_user_date", "user_id", "scheduled_date")`
- `Index("ix_deck_sched_file_status", "vocab_file_id", "status", "scheduled_date")`

Invariants:
- At any moment, a `VocabFile` has **at most ONE** row with `status == "scheduled"`.
- `VocabFile.next_review_date` always mirrors that single active `scheduled` row's `scheduled_date` (or `NULL` if none exists).
- `VocabFile.srs_stage` always mirrors that active `scheduled` row's `stage_index` (or `0` if none exists).

### 5.3 Lazy Backfill & Automatic Missed-Day Rollover

Function `sync_user_deck_schedules(db: Session, user_id: str, today: date) -> bool` (returns `had_missed_mandatory_srs: bool`):
1. **Lazy backfill for pre-existing decks:**
   - Find user's `VocabFile`s (with ≥ 1 active card) that have `next_review_date IS NOT NULL` but zero `DeckStudySchedule` rows with `status == "scheduled"`.
   - Create `DeckStudySchedule(user_id=user_id, vocab_file_id=vf.id, stage_index=vf.srs_stage or 0, scheduled_date=vf.next_review_date, original_date=vf.next_review_date, status="scheduled", total_cards_count=cnt)`.
2. **Missed-day rollover:**
   - Query all `DeckStudySchedule` rows for `user_id` where `status == "scheduled"` AND `scheduled_date < today`.
   - Track `missed_mandatory = False`.
   - For each overdue row `old` (ignoring decks whose active card count dropped to 0 — if 0 cards, delete/clear it instead):
     - If `old.stage_index >= 1`: set `missed_mandatory = True`.
     - Freeze `old.status = "rescheduled"`, `old.shifted_to_date = today`, `old.updated_at = utcnow()`. (Its `easy_cards_count` and `total_cards_count` already reflect whatever progress was made on `old.scheduled_date`.)
     - Create a new active row for `today` (catching `IntegrityError` idempotently in case of concurrent requests):
       - `stage_index = old.stage_index`
       - `scheduled_date = today`
       - `original_date = old.original_date`
       - `shifted_from_date = old.scheduled_date`
       - `status = "scheduled"`
       - `easy_cards_count = 0`
       - `total_cards_count = active_card_count`
     - Update `vf.next_review_date = today` and `vf.srs_stage = old.stage_index`.
3. Commit (or flush when called inside `get_or_sync_daily_plan`) and return `missed_mandatory`.

**Integration with `get_or_sync_daily_plan(db, user_id, today)`:**
- Calls `missed_mandatory = sync_user_deck_schedules(db, user_id, today)` BEFORE computing `due_files` and creating/updating `DailyStudyPlan` for `today`.
- When creating today's `DailyStudyPlan`: sets `had_overdue_srs = missed_mandatory or _has_overdue_mandatory_srs(...)`.
- If today's `DailyStudyPlan` already exists and `missed_mandatory` is `True` (e.g., if a deck was somehow overdue): sets `plan.had_overdue_srs = True`.
- All decks with an active `DeckStudySchedule` where `scheduled_date == today` are guaranteed to be in `plan.deck_ids_json`.

**On deck completion (`100% Dễ` reached on `today`):**
- Find the deck's active `DeckStudySchedule` row where `status == "scheduled"`.
- If `active_row` exists AND `active_row.scheduled_date == today`:
  - Mark `active_row.status = "completed"`, `active_row.easy_cards_count = total`, `active_row.total_cards_count = total`, `active_row.completed_at = utcnow()`.
  - Compute `next_stage, interval_days = _next_stage_and_interval(active_row.stage_index)`.
  - Compute `next_date = today + timedelta(days=interval_days)`.
  - Create the next active `DeckStudySchedule(stage_index=next_stage, scheduled_date=next_date, original_date=next_date, status="scheduled", easy_cards_count=0, total_cards_count=total)`.
  - Update `vf.last_completed_date = today`, `vf.srs_stage = next_stage`, `vf.next_review_date = next_date`.
- If `active_row` exists AND `active_row.scheduled_date > today`:
  - **Pre-scheduled brand-new deck (`active_row.stage_index == 0`):** Completing `100% Dễ` pulls its start date forward to `today` — update `active_row` to `scheduled_date = today`, `status = "completed"`, `easy_cards_count = total`, `total_cards_count = total`, `completed_at = utcnow()`, and create `stage_index = 1` (`Mốc 1 ngày`) at `today + 1 day`. (Ebbinghaus spacing starts from the actual day the learner mastered the deck.)
  - **Future SRS milestone (`active_row.stage_index >= 1`, early bonus practice):** Do NOT advance `active_row` or `vf.srs_stage` (preserving Ebbinghaus spacing). Progress still counts for today's `DailyStudyPlan` synthesis.
- During partial reviews on `today` (not yet 100%):
  - Update `active_row.easy_cards_count = len(easy_now)` and `active_row.total_cards_count = len(active_cards)` so if the user stops mid-way and misses the day, the `rescheduled` history row preserves the exact snapshot (e.g. `4/9 Dễ`).

### 5.3.1 Past-Day Fallback & Early-Practice History
- When `/dashboard/day` or `/dashboard/calendar` queries a past date `d < today`:
  - Primary source: `deck_study_schedules` rows where `scheduled_date == d`.
  - Union/fallback: if a `DailyStudyPlan` exists for `d`, any `vocab_file_id` in `plan.deck_ids_json` lacking a `deck_study_schedules` row on `d` (e.g., pre-migration history or early-practice-only check-ins) is appended using `DailyCardProgress` for that `plan_id` (labeled `"Ôn sớm"` / `"Đã học"`). This guarantees a checked-in past day never appears empty.

### 5.4 Dynamic Future Projection Helper
Given any `VocabFile` with an active `DeckStudySchedule` row `(stage_index=s, scheduled_date=d_0)` (where `d_0 >= today` after rollover):
- Produce projected milestones up to `stage 6` (or up to a requested `horizon_date` for monthly calendars, including repeating `+60d` cycles if the user navigates months ahead):
  - The active row itself is NOT projected — it is a real `status="scheduled"` row on `d_0`.
  - Starting from `(curr_stage = s, curr_date = d_0)`:
    - While `curr_stage < 6` (or `curr_date <= horizon_date` for calendar range):
      - `next_stage, interval = _next_stage_and_interval(curr_stage)`
      - `next_date = curr_date + timedelta(days=interval)`
      - Emit projected milestone `(stage_index=next_stage, projected_date=next_date, stage_label=_stage_label(next_stage))`
      - `curr_stage = next_stage`, `curr_date = next_date`
      - For per-deck roadmap: emit until `stage 6` is included once (at most 6 projected steps).
      - For monthly calendar: stop once `curr_date > month_end`.

### 5.5 Unified `/study` ↔ `/dashboard` Daily Sync (`00:00` Reset Everywhere)
1. **Extend `CardReviewIn`:**
   - Existing fields: `rating`, `study_date: date | None = None`, `vocab_file_id: str | None = None`.
   - New optional field: `enforce_sequential_lock: bool = True` (defaults `True` for backward compatibility with existing `?daily=1` tests and callers).
2. **Backend `record_daily_card_review`:**
   - When `enforce_sequential_lock` is `False` (called from `/study/file/:fileId/learn` without `?daily=1`):
     - Skip the `409 Conflict` sequential-lock check.
     - Always record `DailyCardProgress` (`is_easy`, `forgot_count_today`, `last_rating`) under today's `plan_id` so `/study` tracks today's `is_easy_today` cleanly and resets at `00:00`.
     - If `vf` ALREADY has an active `DeckStudySchedule` due today (`scheduled_date == study_date`): update `active_row.easy_cards_count` (and advance SRS upon reaching `100% Dễ`), keeping `/dashboard` 100% in sync.
     - If `vf` is **brand-new / unstarted** (no active `DeckStudySchedule` yet):
       - Partial reviews (`< 100% Dễ`) do **NOT** auto-insert `vf` into `plan.deck_ids_json` (so casually browsing 1 card of a new deck in `/study` never blocks today's Dashboard Synthesis & Check-in!).
       - Upon reaching **`100% Dễ`**, automatically create `DeckStudySchedule(stage_index=0, scheduled_date=study_date, original_date=study_date, status="completed", completed_at=utcnow())`, schedule `stage_index=1` (`Mốc 1 ngày`) for `study_date + 1 day`, update `vf.srs_stage=1` / `vf.next_review_date=study_date + 1 day` / `vf.last_completed_date=study_date`, and append `vf.id` to `plan.deck_ids_json` (preserving `checked_in_at` if already checked in).
     - If `vf` has a pre-scheduled `stage_index == 0` row in the future (`scheduled_date > study_date`): partial reviews record `DailyCardProgress` only; reaching `100% Dễ` pulls `stage 0` completion forward to `study_date` per Section 5.3.
     - If `vf` has a future SRS milestone (`stage_index >= 1`, `scheduled_date > study_date`): record `DailyCardProgress` for today without adding to `plan.deck_ids_json` or shifting its future SRS date.
3. **Frontend `DeckPage` & `useStudyDeck`:**
   - For `kind === 'vocab_file'` in Learn Mode: ALWAYS pass `studyDate = getLocalDateIso()` to both `fetchVocabFileStudyDeck` and `submitCardReview`, with `enforceSequentialLock = isDailyMode` (`true` when `?daily=1`, `false` when launched from `/study`).
   - `initLearnSession`: for `vocab_file` learn sessions, always use `is_easy_today === true` (today's status) instead of lifetime `mastery_level === 'mastered'` — guaranteeing that every deck cleanly resets to `0%` at `00:00` local time regardless of whether the user opens it from `/dashboard` or `/study`!
   - `DeckPage` non-Learn browse/list mode (`Lật thẻ` / `Danh sách` filter pills `Tất cả / Cần ôn / Chưa thuộc / Đã thuộc` and table mastery pills) stays on lifetime SM-2 `CardStudyProgress` so per-card SRS filtering remains useful.
4. **Frontend `/study` overview & library (`GET /api/v1/study/overview?study_date=YYYY-MM-DD`):**
   - Accept optional `study_date: date | None = None`.
   - Attach SRS metadata (`srs_stage`, `stage_label`, `next_review_date`, `easy_today_count`, `daily_progress_pct`) to each `VocabFile` deck.
   - Display rules on `StudyHomePage` ("Tiếp tục học") and `StudyLibraryPage` rows:
     - **Due today (`next_review_date <= today`)**: display today's progress (`daily_progress_pct`, `easy_today_count / total` — cleanly resets to `0%` at `00:00`) + stage badge (`Mốc 1 ngày`, etc.).
     - **Completed & waiting for future SRS review (`next_review_date > today`)**: display `100%` (completed pill) + `Hẹn ôn DD/MM` so completed decks don't falsely look forgotten before their scheduled review date.
     - **Unstarted (`next_review_date IS NULL`)**: display today's progress (`daily_progress_pct`, `0%` at `00:00` until studied today) + `"Chưa lên lộ trình"` label — solving the stale-`100%` issue on `/study`.

### 5.6 API Endpoints

| Method & Path | Purpose |
|---|---|
| `GET /api/v1/dashboard/today?date=YYYY-MM-DD` *(updated)* | Runs `sync_user_deck_schedules` (backfill + rollover), returns today's dashboard payload including `shifted_from_date` on `DashboardDeckOut`. |
| `GET /api/v1/dashboard/calendar?month=YYYY-MM&today=YYYY-MM-DD` *(new)* | Returns `DashboardCalendarOut` with per-day status & counts (`completed_count`, `scheduled_count`, `rescheduled_count`, `projected_count`, `checked_in`) for every day in `month`. |
| `GET /api/v1/dashboard/day?date=YYYY-MM-DD&today=YYYY-MM-DD` *(new)* | Returns `DashboardDayDetailOut` for any past, current, or future `date`: check-in state + full list of decks for that day (completed, active/locked, rescheduled with `shifted_to_date`, pre-scheduled, or projected future milestones). |
| `POST /api/v1/dashboard/schedule` *(new)* | Body `{ vocab_file_id, target_date, today }` — schedules an unstarted deck (`stage 0`, no active schedule) onto `target_date >= today`. Returns updated `DashboardDayDetailOut`. |
| `DELETE /api/v1/dashboard/schedule/{schedule_id}?today=YYYY-MM-DD` *(new)* | Cancels an uncompleted `stage_index == 0` scheduled row (future or today), clearing `VocabFile.next_review_date = None`. |
| `GET /api/v1/study/vocab-files/{file_id}/roadmap?today=YYYY-MM-DD` *(new)* | Returns `DeckRoadmapOut`: current SRS stage, next review date, `history` (past `completed` & `rescheduled` rows), `active` (current `scheduled` row with live today progress), and `upcoming` (projected remaining milestones through `Mốc 60 ngày`). |
| `POST /api/v1/study/cards/{card_id}/review` *(updated)* | Accepts optional `enforce_sequential_lock: bool = True` so `/study` reviews sync with today's schedule & reset at `00:00`. |

### 5.7 Frontend UX Architecture

1. **Dashboard (`/dashboard`):**
   - **Clickable Week Strip (`T2 → CN`)**: Clicking any day selects that date (`selectedDate`), highlighting the selected pill.
   - **Interactive Month Calendar Card** (replaces static 7-day bar card in the secondary grid, or sits cleanly alongside `Từ hay quên hôm nay`):
     - Month header with `‹` / `›` navigation and a quick **"Hôm nay"** button when viewing another month or date.
     - 7-column Mon–Sun calendar grid showing subtle status dots per date:
       - Green dot: checked-in / completed
       - Amber/orange dot: missed / rescheduled
       - Primary accent dot: scheduled / due decks
       - Soft hollow/muted dot: projected future SRS reviews
     - Clicking any date updates `selectedDate` and loads `/api/v1/dashboard/day?date=...&today=...`.
   - **Primary Panel — Dynamic Day Detail:**
     - When `selectedDate === todayDate`: renders the full interactive **Lộ trình hôm nay** (existing deck checklist, sequential locks, `Dời từ DD/MM` pill on rolled-over decks, `Vào học`, `Tổng hợp cuối buổi`).
     - When `selectedDate < todayDate` (Past Day): renders **Lịch học ngày DD/MM/YYYY** + `"← Về hôm nay"` button:
       - Shows Check-in status pill (`Đã check-in` / `Chưa check-in`).
       - Lists every deck from that day:
         - `completed`: green ✓, stage pill, `X/Y Dễ (100%)`, timestamp.
         - `rescheduled`: amber ↷, stage pill, `X/Y Dễ · Chưa hoàn thành → Chuyển sang DD/MM`.
       - Clicking a deck name opens `/study/file/:id?tab=roadmap` to inspect its full deck history.
     - When `selectedDate > todayDate` (Future Day): renders **Kế hoạch ngày DD/MM/YYYY** + `"← Về hôm nay"` + **`+ Lên lịch bài mới`** button:
       - Lists both **Đã lên lịch** (`scheduled`, removable if `stage 0`) and **Dự kiến theo SRS** (`projected`, labeled with its projected stage e.g. `Mốc 3 ngày · Dự kiến`).
       - Clicking **`+ Lên lịch bài mới`** opens `AddDailyDeckModal` (filtered to unstarted decks without an active schedule) to pre-schedule a deck onto `selectedDate`.

2. **Per-Deck Roadmap & History inside `DeckPage` (`/study/file/:fileId`):**
   - In the vocab file banner: show a compact clickable SRS status pill (e.g., `Mốc 1 ngày · Ôn tiếp 11/12` or `Chưa lên lộ trình`) that switches to the Roadmap tab.
   - In `SlidingPillTabs<ViewMode>`: extend `ViewMode` for `vocab_file` decks to `'flip' | 'list' | 'roadmap'` (`Lật thẻ` | `Danh sách` | `Lộ trình & Lịch sử`), supporting `?tab=roadmap` query param so deep links from Dashboard land right on it.
   - Inside **`DeckRoadmapPanel`** (`frontend/src/features/study/components/DeckRoadmapPanel.tsx`):
     - **Summary Header:** Current stage badge, next review date, count of completed milestones & missed/shifted days, plus contextual action button:
       - Not started → **`Bắt đầu lộ trình hôm nay`** (calls `POST /api/v1/dashboard/schedule` for `today`, reloads roadmap).
       - Due today & not completed → **`Vào học hôm nay`** (navigates to `/study/file/:fileId/learn` — unlocked Focus Learn Mode synced to today's schedule, matching the top `"Vào học"` CTA without bouncing the user back to `/dashboard`).
       - Completed today / scheduled in future → displays next review date clearly (`Lần ôn tiếp theo: DD/MM/YYYY`).
     - **Chronological Timeline:**
       - Past `completed` entries: green node, date, stage label, `9/9 Dễ`.
       - Past `rescheduled` entries: amber node, date, stage label, `4/9 Dễ · Chưa xong → Chuyển sang DD/MM`.
       - Active `scheduled` entry: highlighted primary node (`Hôm nay` or scheduled date), live progress bar (`easy_cards_count / total_cards`), `Dời từ DD/MM` badge if shifted.
       - Projected `upcoming` entries: dashed muted nodes showing projected dates for remaining milestones (`Mốc 3 ngày`, `Mốc 7 ngày`, `Mốc 14 ngày`, `Mốc 30 ngày`, `Mốc 60 ngày`) with note *"Ngày dự kiến — tự động cập nhật nếu bạn dời lịch"*.

---

## 6. Decisions Made vs. Left to the Builder

### Decided by user (fixed)
- **Approach 1:** Dedicated `deck_study_schedules` DB table storing actual completed, active/pre-scheduled, and missed/rescheduled rows, with dynamic projection of remaining future SRS milestones.
- **Dashboard multi-day inspection:** Can view today AND click into any other date (past or future) to see detailed deck lists and statuses; future dates support both viewing projected SRS reviews and pre-scheduling new decks.
- **Per-deck Roadmap & History:** Added directly inside each deck's page (`/study/file/:fileId`), showing completed/missed history and upcoming plan.
- **Automatic missed-day rollover:** If a scheduled deck is not finished on its scheduled date, it automatically shifts to the next day (preserving the missed day in history as rescheduled and shifting subsequent projected milestones).
- **Streak & `/study` sync:** Missed mandatory SRS days still mark history as shifted and reset Streak to `0`; studying a deck from `/study` syncs into today's schedule and resets cleanly at `00:00`.

### My calls (for user review when reading)
- Fixed `srs_stage` range to `0..6` so `Mốc 60 ngày` displays accurately instead of being capped at `Mốc 30 ngày`.
- Multi-day absence creates **one** `rescheduled` transition (`old_date → today`) rather than N empty intermediate rows.
- Studying from `/study` directly sets `enforce_sequential_lock = false` so learners can freely study any deck in `/study` without hitting Dashboard's sequential lock `409`; partial reviews of an unstarted deck record today's progress (`00:00` reset) without hijacking/blocking Dashboard Check-in, while finishing `100% Dễ` auto-starts its SRS roadmap.
- Completing a pre-scheduled future `stage_index == 0` deck early pulls its completion to `today` and schedules `Mốc 1 ngày` for tomorrow (while `stage_index >= 1` early practice still preserves Ebbinghaus intervals).
- Past-day queries in `/dashboard/day` and `/dashboard/calendar` union `deck_study_schedules` with legacy/early-practice `DailyStudyPlan` records so checked-in past days never render empty.
- On `/study` overview/library: due & unstarted decks show today's `00:00`-reset progress (`0%` on a new day), while already-completed future-scheduled decks show `100% · Hẹn ôn DD/MM`; `DeckPage` browse/list filters retain lifetime SM-2 statuses.
- `DeckRoadmapPanel`'s `"Vào học hôm nay"` links to unlocked `/study/file/:fileId/learn` (synced to today's schedule) so learners already inside `/study` are not bounced back to `/dashboard` by sequential locks.
- Lazy backfill creates a `scheduled` row for any existing `VocabFile` with `next_review_date IS NOT NULL` on first sync.

### Left to the builder
- Exact CSS classes, calendar dot colors, mobile responsiveness breakpoints, and animations (consistent with existing `dashboard.css` & `study-core.css` design tokens).
- Component decomposition for `DashboardCalendarCard`, `DashboardDayDetail`, and `DeckRoadmapPanel`.
- Backend service helper layout (extending `dashboard_service.py` or extracting `schedule_service.py`) and pytest test organization.
