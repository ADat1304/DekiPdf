# Daily Learning Dashboard & Spaced-Repetition Mastery Design

- **Date:** 2026-12-08
- **Status:** Ready for user approval (builder-checked)
- **Scope:** Full-stack feature (Backend DB models, migrations, service, REST API + Frontend `/dashboard` page, daily synthesis study flow, ephemeral daily forgotten-words list, navigation updates)

---

## 1. Intent & Why

DekiPdf already turns PDF highlights/notes into flashcards (`VocabFile`) and runs per-card SM-2 ratings (`again`, `hard`, `good`, `easy`), but learners currently land on the PDF Library (`/library`) with no daily structure, no habit loop, and no clear answer to *"What decks do I need to finish today?"*.

This feature introduces a dedicated **Tổng quan (`/dashboard`)** landing screen built around a strict, satisfying **daily mastery loop**:
1. Spaced-repetition decks due today (`1 → 3 → 7 → 14 → 30 → 60` days) appear in **Lộ trình hôm nay**, plus any new deck the learner adds for today.
2. Each deck in today's plan must reach **100% `Dễ` (`easy`) during today's session** sequentially (finish Deck 1 → unlock Deck 2 → ...).
3. At `00:00` local time on any scheduled review day, a deck's daily mastery status resets cleanly to `null` (0%) while retaining lifetime `lapses` history.
4. Once every deck in today's plan hits 100% `Dễ`, **Bước cuối: Tổng hợp cuối buổi** unlocks — combining all words from today's decks for a single quick-recall pass (no need to re-rate 100% `Dễ`).
5. Completing the synthesis pass automatically records **Check-in hôm nay** and increments the learner's **Streak**.
6. A dedicated **Từ hay quên nhất hôm nay** panel displays the cards the learner struggled with during that day (`Quên` / `Khó`) as a **read-only / ephemeral on-screen list for that day only** — never creating a new `VocabFile` in the user's library.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Make `/dashboard` (`Tổng quan`) the default authenticated landing route on both desktop and mobile.
- Enforce deck-level Ebbinghaus spaced repetition (`1, 3, 7, 14, 30, 60` days) where multiple decks can naturally overlap on the same calendar day.
- Guarantee clean `00:00` local-date daily reset with zero background cron jobs (driven by `study_date = YYYY-MM-DD` in user's local timezone).
- Persist daily plan, per-deck daily `Dễ` completion, synthesis completion, check-ins, and streak in the backend DB so desktop and mobile stay 100% synced.
- Reuse DekiPdf's existing Focus Learn Mode (`DeckPage` / `useStudyDeck` / `studyScheduler`) rather than duplicating flashcard UI.
- Surface today's most-forgotten cards dynamically on `/dashboard` for the user to inspect **without creating any `VocabFile`**, alongside a 7-day upcoming deck review forecast.

### Non-Goals
- Social leaderboards, XP coins, push notifications, or email reminders.
- Streak Freeze tokens or paid gamification mechanics (deferred until core streak loop proves itself).
- Rewriting or replacing existing `/study` folder/deck browsing or per-card SM-2 `apply_sm2_review` behavior outside daily plans.
- Custom user-editable SRS interval formulas (fixed `[1, 3, 7, 14, 30, 60]` day ladder for v1).

### Anti-Goals
- **Stale mastery false-positives:** A deck mastered 3 days ago MUST NEVER show as 100% done when it returns on its scheduled review day.
- **Erasing forgetting history on reset:** Resetting daily progress at `00:00` MUST NOT reset `CardStudyProgress.lapses`, `ease_factor`, or `repetitions`.
- **No phantom files:** Displaying **Từ hay quên nhất** MUST NEVER create a `VocabFile` or folder entry in the user's library; it is strictly a virtual per-day view on `/dashboard`.
- **Fake check-ins:** Users cannot manually click a "Check-in" button without completing today's decks and the final synthesis pass.
- **Mobile navigation overflow:** Adding `Tổng quan` must fit cleanly in both desktop top tabs and the mobile bottom nav without wrapping or clipping.

---

## 3. Constraints

- **Database compatibility:** Must work identically on both **MySQL** (production) and **SQLite** (pytest test suite) using DekiPdf's existing additive migration pattern in `backend/app/database.py` (`init_db()`).
- **Timezone correctness:** `00:00` reset and `study_date` (`YYYY-MM-DD`) must align with the user's local calendar day, not UTC midnight (especially critical for Vietnam UTC+7 where UTC midnight is 07:00 AM).
- **Existing routes preserved:** `/library`, `/reader/:docId`, `/review/:docId`, `/study/*`, and `/settings` must continue working without breaking links or bookmarks.
- **Empty decks / deleted cards:** If a deck in today's plan has 0 active cards, or cards are deleted/added mid-day, percentage calculation must stay safe (no divide-by-zero; deck is skipped or recomputed cleanly).
- **Strict TypeScript + existing design tokens:** Frontend uses strict TS (`noUnusedLocals`, `noUnusedParameters`), Warm Paper & Ink light / `#2B2D31` dark tokens, and `SlidingPillTabs`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **Approach 1: Dedicated `/dashboard` tab + Backend Daily Plan & Deck SRS** | Add `Tổng quan` as default landing tab; add 3 SRS columns on `vocab_files` + 2 new tables (`daily_study_plans`, `daily_card_progress`) keyed by user's local `study_date`. | Requires small additive DB migration & new API module; delivers full mobile↔desktop sync, exact `00:00` local reset without cron, and immediate daily visibility on launch. | **Picked by user** |
| **Approach 2: Dashboard embedded inside `/study` + Backend storage** | Same backend model, but keep 2 desktop / 3 mobile nav items by placing Dashboard above deck list on `/study`. | Avoids nav changes, but app still lands on `/library` (hiding daily tasks/streak) and makes `/study` overly long on mobile. | Rejected |
| **Approach 3: Frontend `localStorage` daily plan** | No DB changes; store daily plan, `is_easy_today`, and streak in browser storage. | Fastest to prototype, but loses all progress/streak across devices or cache clears. | Rejected |

---

## 5. Detailed Design

### 5.1 Deck-Level Spaced Repetition Ladder

Constants:
```python
DECK_SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60]
```

Additive columns on `vocab_files` (`VocabFile` model):
- `srs_stage: Integer, nullable=False, default=0` — index of the next interval after completion (`0` = never completed in SRS yet; after 1st completion becomes `1` and schedules `+1d`, after 2nd becomes `2` and schedules `+3d`, ..., capped at last interval `60` days).
- `next_review_date: Date, nullable=True, index=True` — local calendar date (`YYYY-MM-DD`) when this deck next appears in **Lộ trình hôm nay**. `NULL` means the deck has not entered the SRS cycle yet (available via `+ Thêm bài mới hôm nay`).
- `last_completed_date: Date, nullable=True` — most recent local date on which this deck reached 100% `Dễ`.

**Scheduling transition when a deck hits 100% `Dễ` on `study_date`:**
- Only advances **once per `study_date`** AND only when the deck was actually due (`next_review_date is None or next_review_date <= study_date`) with guard `last_completed_date != study_date`.
- If a user manually adds a deck whose `next_review_date > study_date` (early bonus practice), finishing it still counts toward today's plan & synthesis, but does **not** advance `srs_stage` or shift `next_review_date` (preventing Ebbinghaus interval skipping).
- Interval picked: `interval = DECK_SRS_INTERVALS_DAYS[min(srs_stage, len(DECK_SRS_INTERVALS_DAYS) - 1)]`.
- Update:
  - `last_completed_date = study_date`
  - `next_review_date = study_date + timedelta(days=interval)`
  - `srs_stage = min(srs_stage + 1, len(DECK_SRS_INTERVALS_DAYS) - 1)`
- *Builder note:* If a deck is overdue (e.g., `next_review_date` was 2 days ago) and completed today, the next review is scheduled from `study_date` (today), not the missed date.

### 5.2 Daily Study Plan & `00:00` Local Reset

Two new tables:

1. **`daily_study_plans`**
   - `id: String(36)` PK
   - `user_id: String(36)` FK → `users.id` (`ON DELETE CASCADE`)
   - `study_date: Date` (`YYYY-MM-DD`, local date sent by client and validated against UTC ± 14h window)
   - `deck_ids_json: JSON` (ordered list of `vocab_file.id` strings representing today's sequential queue, e.g. `["vf-1", "vf-2"]`)
   - `had_overdue_srs: Boolean, nullable=False, default=False` (captured when the plan is created: `True` if any `VocabFile` with `srs_stage >= 1` had `next_review_date < study_date`, meaning a mandatory scheduled review day was missed before today)
   - `synthesis_completed_at: DateTime, nullable=True`
   - `checked_in_at: DateTime, nullable=True`
   - `streak_after_checkin: Integer, nullable=True` (computed and stored atomically upon check-in: `1` if `had_overdue_srs` is `True` or no prior check-in exists, otherwise `previous_checked_in_plan.streak_after_checkin + 1`)
   - `created_at: DateTime`, `updated_at: DateTime`
   - `UniqueConstraint("user_id", "study_date", name="uq_daily_plan_user_date")`

2. **`daily_card_progress`**
   - `id: String(36)` PK
   - `plan_id: String(36)` FK → `daily_study_plans.id` (`ON DELETE CASCADE`)
   - `vocab_file_id: String(36)` FK → `vocab_files.id` (`ON DELETE CASCADE`)
   - `card_id: String(36)` FK → `flashcard_drafts.id` (`ON DELETE CASCADE`)
   - `is_easy: Boolean, nullable=False, default=False`
   - `forgot_count_today: Integer, nullable=False, default=0` (incremented on each `again` or `hard` rating in today's daily study)
   - `last_rating: SqlEnum("again", "hard", "good", "easy"), nullable=True`
   - `updated_at: DateTime`
   - `UniqueConstraint("plan_id", "vocab_file_id", "card_id", name="uq_daily_card_plan_file_card")`
   - `Index("ix_daily_card_plan_file", "plan_id", "vocab_file_id")`

**How `00:00` reset works without cron:**
- The frontend passes the user's local date `date=YYYY-MM-DD` (computed via browser local clock; backend validates it is within ±1 day of UTC to prevent abuse/tampering).
- When `GET /api/v1/dashboard/today?date=YYYY-MM-DD` is called:
  1. Look up `daily_study_plans` for `(user_id, study_date)`.
  2. Query all user's `VocabFile`s with at least 1 active card (`review_status != 'superseded'`) where `next_review_date IS NOT NULL AND next_review_date <= study_date` (ordered by `next_review_date ASC, created_at ASC`).
  3. If no plan exists yet for `study_date`: create one with `deck_ids_json` populated from those due `VocabFile` IDs. Because `daily_card_progress` has **zero rows** for this new `plan_id`, every card's daily status starts cleanly at `null` (`0% Dễ`) at `00:00`!
  4. If a plan already exists for `study_date`: merge in any newly due decks not already in `deck_ids_json` (without reordering existing entries), and filter out any `vocab_file_id` that was deleted or now has 0 active cards.
- **Adding a new deck today (`POST /api/v1/dashboard/today/decks`) & rollover at `00:00`:**
  - User picks any `VocabFile` (having ≥ 1 active card) not already in today's plan (typically a brand-new deck with `next_review_date IS NULL`, or a deck they want to study early).
  - Appends `vocab_file_id` to `plan.deck_ids_json`.
  - **Automatic rollover for unfinished new decks (as decided):** If the added deck is brand-new (`srs_stage == 0` and `next_review_date IS NULL`), immediately set `next_review_date = study_date`. If the learner does not finish it before `00:00`, tomorrow's due query (`next_review_date <= tomorrow`) automatically carries it into tomorrow's plan (with daily `is_easy` reset to `0%`) until completed or removed.
  - **Removing a manually-added unfinished deck (`DELETE /api/v1/dashboard/today/decks/{vocab_file_id}?date=YYYY-MM-DD`):** Allowed when the deck is not completed today AND either was never completed in SRS (`srs_stage == 0` and `last_completed_date IS NULL` — restores `next_review_date = NULL`) or is a future early-practice deck (`next_review_date > study_date`).
  - If `plan.synthesis_completed_at` was already set earlier today and the user adds another deck afterward: `checked_in_at` stays preserved (today's streak is never revoked!), while `synthesis_completed_at` resets to `NULL` so they can optionally run synthesis again after finishing the newly added deck.

### 5.3 Sequential Deck Unlocking & Daily Rating Sync

- Today's decks are ordered by `plan.deck_ids_json` (`index 0, 1, 2, ...`).
- For each deck `i`:
  - `total_cards` = count of active cards currently linked to that `VocabFile`.
  - `easy_today_count` = count of `daily_card_progress` rows for `(plan_id, vocab_file_id)` where `is_easy == True` and `card_id` is in active cards.
  - `is_completed = (total_cards > 0 and easy_today_count >= total_cards)`.
  - **Sequential lock rule (as decided):**
    - Deck `0` is always `unlocked` (status: `completed` if done, else `active`).
    - Deck `i > 0` is `unlocked` only if all decks `0 .. i-1` have `is_completed == True`; otherwise its status is `locked` (visible with title, card count, and SRS stage badge, CTA disabled with lock icon).
- **Rating integration (`POST /api/v1/study/cards/{card_id}/review`):**
  - Extend `CardReviewIn` with optional fields: `study_date: date | None = None`, `vocab_file_id: str | None = None`.
  - Still runs `apply_sm2_review` as before (updating `lapses`, `ease_factor`, `repetitions`, `last_reviewed_at`, `next_review_at`).
  - **Explicit daily-mode opt-in only:** `daily_card_progress` is updated **only** when BOTH `study_date` and `vocab_file_id` are explicitly passed (from `/study/file/:fileId/learn?daily=1`). Reviewing cards from `/study` or `/dashboard/forgotten` never modifies `daily_card_progress`, so rating a card `Quên`/`Khó` in **Từ hay quên nhất** will never accidentally un-complete a deck finished today or re-lock later decks.
  - **Backend lock enforcement:** When `study_date` + `vocab_file_id` are passed, verify `vocab_file_id` is in today's plan and unlocked (all preceding decks in `deck_ids_json` are completed); if locked, return `409 Conflict` (`"Vui lòng hoàn thành bài trước đó"`). Also guard `/study/file/:fileId/learn?daily=1` on the frontend by redirecting locked decks back to `/dashboard` with a toast.
  - Upsert `daily_card_progress` for `(plan_id, vocab_file_id, card_id)`:
    - `last_rating = rating`
    - If `rating in ("again", "hard")`: increment `forgot_count_today += 1`.
    - `is_easy = True` if `rating == "easy"` else `False` (once a deck already reached 100% completion for `study_date`, subsequent reviews keep `is_easy = True` so re-visiting a completed deck never re-locks later decks).
  - Check if all active cards of `vocab_file_id` now have `is_easy == True` in this plan → if yes, advance `VocabFile`'s SRS schedule (`srs_stage`, `next_review_date`, `last_completed_date`) per Section 5.1.
- **Deck study endpoint (`GET /api/v1/study/vocab-files/{file_id}`):**
  - Accept optional `study_date: date | None = None`.
  - Include `is_easy_today: bool | None` on `StudyCardOut` (default `None` when not in daily mode; `True`/`False` when `study_date` is supplied).
  - In Frontend `useStudyDeck` / `initLearnSession`: when entering Focus Learn Mode from Dashboard (`/study/file/:fileId/learn?daily=1`), cards with `is_easy_today === true` start already graduated in `easyIds`, while all others (`false` or `null`) stay in the active queue — regardless of old `mastery_level === 'mastered'`!

### 5.4 Step 3: Final Synthesis Pass ("Tổng hợp cuối buổi") & Check-in / Streak

- **Unlock condition:** `len(today_decks) > 0` AND every deck in `today_decks` has `is_completed == True`.
- **Route & UX:** `/dashboard/synthesis` (reuses `FlashcardStage` visual card + audio TTS in Focus Learn Shell, without SRS rating buttons).
  - Loads deduplicated cards across all `deck_ids_json` in today's plan (`GET /api/v1/dashboard/today/synthesis?date=YYYY-MM-DD`), shuffled once at start of session.
  - Each card shows term → flip to recall definition → 1 button **"Đã nhớ / Tiếp theo"** (plus keyboard `Space` to flip, `Enter`/`→` for next). No requirement to hit 100% `Dễ` again.
  - Progress bar shows `k / N từ đã nhắc lại`.
  - Finishing the last card calls `POST /api/v1/dashboard/today/synthesis/complete` with `{ date }`.
- **Check-in & Streak calculation (first-time deck grace vs. mandatory SRS days):**
  - **First-time decks (`srs_stage == 0`):** If added manually and left unfinished past `00:00`, they carry over to the next day (`next_review_date = study_date`, daily progress reset to `0%`) **without** setting `had_overdue_srs = True` and **without** breaking the user's streak.
  - **Scheduled SRS review days (`srs_stage >= 1`):** Mandatory to finish within the scheduled day before `00:00`. If `00:00` passes and any `VocabFile` with `srs_stage >= 1` has `next_review_date < study_date`, today's plan records `had_overdue_srs = True` and **Current Streak resets to `0`** (even if the user didn't open the app on the missed day).
  - **Scheduled gap days** (days between spaced-repetition milestones where zero `srs_stage >= 1` decks are overdue): streak is preserved; completing a new deck + synthesis on a gap day still checks in and increments streak by `+1`.
  - When `POST /api/v1/dashboard/today/synthesis/complete` succeeds (all decks in today's plan at 100% `Dễ`):
    - Sets `synthesis_completed_at = utcnow()`.
    - If `checked_in_at IS NULL`: sets `checked_in_at = utcnow()` and `streak_after_checkin = 1` if `plan.had_overdue_srs` (or no prior check-in exists), else `last_checked_in_plan.streak_after_checkin + 1`.
  - **Current Streak displayed on `/dashboard`:**
    - If `plan.checked_in_at` is set → `plan.streak_after_checkin`.
    - Else if `plan.had_overdue_srs` is `True` (or any `srs_stage >= 1` deck has `next_review_date < study_date`) → `0`.
    - Else → `last_checked_in_plan.streak_after_checkin` (or `0` if none).
  - **Best Streak:** `MAX(streak_after_checkin)` across all `daily_study_plans` for this user (or `0`).
  - **Weekly Strip (T2 → CN):** Returns the 7 dates of the current Monday–Sunday week with status: `checked_in` | `today_pending` | `missed` (past day with missed mandatory SRS) | `rest` (past gap day with no mandatory SRS) | `future`.

### 5.5 Most-Forgotten Words Today ("Từ hay quên hôm nay" — Ephemeral, No File Created)

- **Strictly virtual per-day view:** Does **NOT** create any `VocabFile`, `VocabFolder`, or saved deck. Displayed directly on `/dashboard` for the current `study_date` so the learner can review the exact words they struggled with today, and automatically resets clean at `00:00` with the new day's plan.
- **Query (included in `GET /api/v1/dashboard/today?date=YYYY-MM-DD`):**
  - Reads `daily_card_progress` for today's `plan_id` where `forgot_count_today >= 1`, joined with `FlashcardDraft` and `VocabFile` (active cards only).
  - Ordered by `forgot_count_today DESC, updated_at DESC` (limit 20 returned; UI shows top 10 with expand toggle if more).
  - Each row displays: `term`, `definition`, `Quên N lần hôm nay` badge, source deck name (e.g., `TOEIC 1`), and an inline pronunciation button (`UK`/`US` TTS).
  - Empty state when 0 words were forgotten today: *"Hôm nay chưa có từ nào bị bấm Quên/Khó — giữ phong độ nhé!"*

### 5.6 7-Day Upcoming Forecast ("Lịch ôn 7 ngày tới")

- Computed inside `GET /api/v1/dashboard/today?date=YYYY-MM-DD`:
  - For each of the next 7 dates (`study_date + 1` through `study_date + 7`): count `VocabFile`s whose `next_review_date == d` (plus total cards across those decks, and deck names for tooltip/expand).
  - Rendered as a compact 7-column bar/pill strip at the bottom of the Dashboard.

### 5.7 Navigation & Screen Layout

- **Default route:** `/` and `*` redirect to `/dashboard` (instead of `/library`) when authenticated.
- **Desktop Header (`AppShell.tsx`):**
  - `SlidingPillTabs` gets 3 tabs:
    1. `Tổng quan` (`/dashboard`, badge = number of remaining unfinished items today if > 0)
    2. `Đọc PDF & Đánh dấu` (`/library` or active `/reader/:docId`)
    3. `Học Flashcard` (`/study`)
- **Mobile Bottom Nav (`AppShell.tsx`):**
  - 4-column grid (`grid-template-columns: repeat(4, 1fr)`): `Tổng quan` | `Đọc PDF` | `Flashcard` | `Cài đặt`.
- **Dashboard Page (`/dashboard`) Layout:**
  1. **Hero Strip (Streak + Today Summary):** Flame icon + `Chuỗi N ngày` (kèm kỷ lục), 7-day Monday–Sunday check-in strip, today's overall progress bar (`X/Y bài xong` + Check-in status pill).
  2. **Primary Section — Lộ trình hôm nay:**
     - Header with `+ Thêm bài mới` button (opens compact modal listing user's `VocabFile`s not in today's plan, grouped by folder, showing card count & whether already scheduled later).
     - Ordered list of today's decks: step number, deck name, folder subtitle, SRS stage pill (`Bài mới` / `Mốc 1 ngày` / `Mốc 3 ngày`...), `easy_today / total` progress bar, and contextual CTA (`Học ngay` / `Học tiếp` / `Đã xong ✓` / `🔒 Hoàn thành bài trước`).
     - Final row: **Bước cuối · Tổng hợp cuối buổi** (shows total combined words; locked until all decks are 100% `Dễ`; turns primary CTA when unlocked; shows `Đã Check-in ✓` when complete).
     - Empty state when 0 decks are due today: *"Hôm nay chưa có bài đến hạn ôn — thêm 1 bài mới để giữ chuỗi ngày học!"* + prominent `+ Chọn bài học hôm nay` button.
  3. **Secondary Grid (2 columns on desktop, stacked on mobile):**
     - Left: **Từ hay quên hôm nay** (ephemeral on-screen list for today only — shows `term`, `definition`, `Quên N lần`, source deck name, and TTS audio; never creates a file).
     - Right: **Lịch ôn 7 ngày tới** (7-day forecast strip showing deck count & card count per day).

### 5.8 API Summary

| Method & Path | Purpose |
|---|---|
| `GET /api/v1/dashboard/today?date=YYYY-MM-DD` | Get/auto-create today's plan (triggering `00:00` clean slate), streak stats, weekly strip, ordered decks with daily `easy` progress, synthesis unlock state, today's ephemeral forgotten words list, and 7-day forecast. |
| `POST /api/v1/dashboard/today/decks` | Body `{ date, vocab_file_id }` — append a `VocabFile` to today's plan (sets `next_review_date = date` for brand-new decks so unfinished ones carry over after `00:00`; returns updated dashboard payload). |
| `DELETE /api/v1/dashboard/today/decks/{vocab_file_id}?date=YYYY-MM-DD` | Remove an uncompleted manual/new deck from today's plan (restores `next_review_date = NULL` if `srs_stage == 0` and never completed). |
| `GET /api/v1/dashboard/today/synthesis?date=YYYY-MM-DD` | Return deduplicated cards across all decks in today's plan for the Step 3 quick-recall pass. |
| `POST /api/v1/dashboard/today/synthesis/complete` | Body `{ date }` — verify all today's decks are 100% `Dễ`, mark `synthesis_completed_at` & `checked_in_at`, return updated streak & check-in state. |
| `POST /api/v1/study/cards/{card_id}/review` *(extended)* | Optional `study_date` + `vocab_file_id` (explicit daily mode only) to enforce sequential lock, update `daily_card_progress` (`is_easy`, `forgot_count_today`), and auto-advance `VocabFile` SRS schedule upon reaching 100% `Dễ`. |

---

## 6. Decisions Made vs. Left to the Builder

### Decided by user (fixed)
- Dedicated `/dashboard` (`Tổng quan`) tab as default landing page, backed by DB tables (Approach 1).
- Deck-level spaced repetition intervals (`1 → 3 → 7 → 14 → 30 → 60` days), multiple decks may land on the same day.
- `00:00` local-date reset of daily card mastery status to `null` (0%), preserving lifetime `lapses`.
- Unfinished **first-time** decks (`srs_stage == 0`) carry over to the next day (reset to `0% Dễ` at `00:00`) without breaking streak; **subsequent scheduled SRS review days (`srs_stage >= 1`)** are mandatory within the day before `00:00` or the streak resets to `0`.
- Each deck in today's plan requires **100% `Dễ`** to complete; decks unlock sequentially (Deck 1 → Deck 2 → ...).
- Final **Tổng hợp cuối buổi** unlocks after all today's decks reach 100% `Dễ` and requires **1 quick recall pass** (not 100% `Dễ` again), completing Check-in & Streak.
- **Từ hay quên hôm nay** is strictly an ephemeral on-screen list shown for that day on `/dashboard` — **never creates a new `VocabFile`**.

### My calls (for user review when reading)
- Fixed SRS ladder `[1, 3, 7, 14, 30, 60]` days.
- Daily progress updates only in explicit daily mode (`?daily=1`), with server-side sequential lock enforcement (`409` if locked) — so practicing in **Từ hay quên nhất** or `/study` never corrupts today's completed decks or re-locks later decks.
- Completing a future-scheduled deck *early* counts for today's synthesis without advancing its Ebbinghaus `srs_stage` / `next_review_date`.
- Adding a new deck *after* already checking in today does not revoke today's streak, only re-opens synthesis if desired.
- Client sends local `YYYY-MM-DD` validated within ±1 day of UTC (avoids needing timezone settings while respecting `00:00` local time).
- Streak stays visible before today's check-in by counting from yesterday if today isn't checked in yet.

### Left to the builder
- Exact CSS spacing, icon choices, and animations (consistent with DekiPdf's existing Warm Paper & Ink / `#2B2D31` design system).
- Exact pagination/search UX inside the `+ Thêm bài mới` picker modal.
- Backend helper decomposition (e.g., `backend/app/services/dashboard_service.py`) and pytest test case organization.
- Handling subtle UI transitions (e.g., celebration toast/banner after finishing a deck and auto-returning to `/dashboard` with the next deck unlocked).
