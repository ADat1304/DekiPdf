# Push Notifications (OneSignal Web Push) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Daily morning reminder (due decks) and evening reminder (if not checked in) delivered as browser push via OneSignal.

**Architecture:** An asyncio task started in FastAPI `lifespan` runs every 300 s, calls `run_due_reminders` in a worker thread; it computes per-user local time, dedupes via a `notification_logs` unique row, and calls the OneSignal REST API with `httpx`. Frontend loads OneSignal Web SDK v16, binds `external_id = user.id`, and exposes settings in `SettingsPage`.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, httpx, zoneinfo + `tzdata`; React + Vite + TS, OneSignal Web SDK v16 (CDN).

**Spec:** `docs/superpowers/specs/2026-12-20-push-notifications-design.md`

**No git:** this folder is not a git repository — skip commit steps; instead run the full backend suite at the end of each task.

Run backend tests from `backend/`: `.\.venv\Scripts\python.exe -m pytest -q` (baseline: 57 passed).

## Global Constraints

- Defaults: `notify_enabled=False`, morning `"08:00"`, evening `"21:00"`, timezone `"Asia/Ho_Chi_Minh"`.
- Loop interval 300 s; skip window 2 hours (a reminder whose time passed > 2 h ago is not sent).
- At most one log row per `(user_id, kind, local_date)`; kinds `"morning"`, `"evening"`; statuses `"sent"`, `"skipped"`, `"failed"`.
- Push disabled entirely (no loop, `send_push` returns False) unless both `ONESIGNAL_APP_ID` and `ONESIGNAL_REST_API_KEY` are set. Never start the loop when `app_env == "test"`.
- OneSignal errors never raise past `send_push`; request timeout 10 s.
- Only new backend dependency: `tzdata` (deviation from spec: Windows / slim images have no system tz database — verified `ZoneInfo('Asia/Ho_Chi_Minh')` fails in the current venv).
- Notification copy (Vietnamese): morning title `"Đến giờ ôn bài rồi!"`, body `"Hôm nay bạn có {n} bộ thẻ cần ôn"`; evening title `"Bạn chưa ôn bài hôm nay"`, body `"Còn {n} bộ thẻ đang chờ bạn"`. Click URL `{frontend_base_url}/dashboard`.

## Review Focus

- User saves an invalid timezone or time ("25:00", "Mars/Base") → 422, nothing saved. (Task 4 test)
- DB was offline / exception for one user in the loop → other users still processed, loop keeps running. (Task 2 test: one user's plan raises, the other still gets sent)
- Server restarts at 15:00 → morning reminder (08:00) not sent that day; evening still sent at 21:00. (Task 2 test)
- OneSignal returns 4xx/5xx or times out → log row status `failed`, no retry the same day, no exception. (Task 2 test)
- User turns notifications off mid-day → no further reminders. (Task 2 test: `notify_enabled=False` user never sent)

---

### Task 1: Data model, migration, tzdata

**Files:**
- Modify: `backend/requirements.txt` (add `tzdata>=2024.1`), `backend/app/models.py`, `backend/tests/test_migrations.py`
- Create: `backend/app/migrations/versions/0002_notifications.py`

**Interfaces:**
- Produces: `User.notify_enabled: bool`, `User.notify_morning_time: str`, `User.notify_evening_time: str`, `User.timezone: str` (columns per Global Constraints, `nullable=False` with `server_default`), model `NotificationLog` (`__tablename__ = "notification_logs"`: `id` String(36) uuid, `user_id` FK users ondelete CASCADE, `kind` SqlEnum("morning","evening", name="notification_kind_enum"), `local_date` Date, `status` SqlEnum("sent","skipped","failed", name="notification_status_enum"), `detail` String(255) nullable, `sent_at` DateTime default utcnow; `UniqueConstraint("user_id","kind","local_date", name="uq_notification_user_kind_date")`).

- [ ] **Step 1:** Install: `.\.venv\Scripts\python.exe -m pip install "tzdata>=2024.1"` and add the line to `requirements.txt`. Check: `python -c "from zoneinfo import ZoneInfo; ZoneInfo('Asia/Ho_Chi_Minh')"` exits 0.
- [ ] **Step 2: Failing tests** in `tests/test_migrations.py`: change both `BASELINE_REVISION` version asserts to `"0002_notifications"`; add to `test_fresh_db_is_created_and_stamped`: `assert "notification_logs" in inspect(eng).get_table_names()`; add to the pre-Alembic test: `assert "timezone" in {c["name"] for c in inspect(eng).get_columns("users")}`.
- [ ] **Step 3:** Run `pytest tests/test_migrations.py -q` → FAIL.
- [ ] **Step 4:** Add the columns and `NotificationLog` to `models.py`. Write `0002_notifications.py` (`down_revision = "0001_baseline"`). `upgrade()` must be idempotent: inspect the bind; add each `users` column only if missing (`op.add_column` with `server_default`); create `notification_logs` only if the table is missing (the pre-Alembic path runs `create_all` first, see `database._run_migrations`). `downgrade()` drops table and columns.
- [ ] **Step 5:** Run full suite → all pass (57 + changes).

### Task 2: Notification service

**Files:**
- Create: `backend/app/services/notification_service.py`, `backend/tests/test_notifications.py`
- Modify: `backend/app/config.py` (add `onesignal_app_id: str = ""`, `onesignal_rest_api_key: str = ""`, `frontend_base_url: str = "http://localhost:5173"`), `backend/.env.example` (same three keys with comments)

**Interfaces:**
- Consumes: Task 1 models; `get_or_sync_daily_plan(db, user_id, study_date) -> DailyStudyPlan` from `app.services.dashboard_service` (`plan.deck_ids_json` list, `plan.checked_in_at`).
- Produces:
  - `is_push_configured() -> bool`
  - `send_push(user_id: str, title: str, body: str, url: str) -> bool` — POST `https://api.onesignal.com/notifications`, header `Authorization: Key {rest_api_key}`, JSON `{"app_id", "target_channel": "push", "include_aliases": {"external_id": [user_id]}, "headings": {"en": title}, "contents": {"en": body}, "web_url": url}`; True only on 2xx.
  - `run_due_reminders(db: Session, now_utc: datetime) -> int` — returns number of pushes sent.

Algorithm for `run_due_reminders` (not determined by tests alone):
```
for user in users where notify_enabled and is_active:
  try:
    local = now_utc.astimezone(ZoneInfo(user.timezone)); today = local.date()
    for kind, hhmm in (("morning", user.notify_morning_time), ("evening", user.notify_evening_time)):
      target = combine(today, hhmm, tz)
      if not (target <= local < target + 2h): continue
      if log exists (user, kind, today): continue
      insert log status="skipped"; commit   # IntegrityError -> rollback, continue
      plan = get_or_sync_daily_plan(db, user.id, today); n = len(plan.deck_ids_json or [])
      if n == 0 or (kind == "evening" and plan.checked_in_at): keep "skipped"; commit; continue
      ok = send_push(...copy from Global Constraints...)
      log.status = "sent" if ok else "failed"; commit; sent += ok
  except Exception: rollback; logger.exception; continue
```

- [ ] **Step 1: Failing tests** in `tests/test_notifications.py` (reuse the `db_session` fixture pattern and `_seed_user_and_deck` style from `tests/test_dashboard.py`; monkeypatch `notification_service.send_push` with a recorder returning True; seed a user with `notify_enabled=True`, `timezone="Asia/Ho_Chi_Minh"` and one due deck):
  - `test_before_morning_time_sends_nothing`: now = 00:30 UTC (07:30 local) → returns 0, recorder empty.
  - `test_morning_sent_once`: now = 01:05 UTC (08:05 local) → 1 call, title `"Đến giờ ôn bài rồi!"`; calling again → 0 more; one `NotificationLog` row status `"sent"`.
  - `test_timezone_local_date`: user tz `"America/New_York"`, now = `2026-12-21 13:05 UTC` (08:05 local, 2026-12-21) → log `local_date == date(2026,12,21)`.
  - `test_no_due_decks_skipped`: user with no decks → 0 calls, log status `"skipped"`.
  - `test_evening_not_sent_when_checked_in`: set today's plan `checked_in_at`, now = 14:05 UTC (21:05 local) → evening log `"skipped"`, 0 calls.
  - `test_evening_sent_when_not_checked_in` → 1 call, title `"Bạn chưa ôn bài hôm nay"`.
  - `test_past_skip_window_not_sent`: now = 08:00 UTC (15:00 local) → morning not sent, no morning log.
  - `test_push_failure_logged_failed`: recorder returns False → status `"failed"`; second run sends nothing.
  - `test_disabled_user_never_sent`: `notify_enabled=False` → 0 calls.
  - `test_one_user_error_does_not_block_others`: monkeypatch `get_or_sync_daily_plan` to raise for user A only → user B still sent.
  - `test_send_push_without_config_returns_false`: keys empty → `send_push(...) is False` and no HTTP call.
- [ ] **Step 2:** Run `pytest tests/test_notifications.py -q` → FAIL (module missing).
- [ ] **Step 3:** Implement the service and config keys.
- [ ] **Step 4:** Run full suite → all pass.

### Task 3: Background loop in lifespan

**Files:**
- Modify: `backend/app/services/notification_service.py`, `backend/app/main.py`, `backend/tests/test_notifications.py`

**Interfaces:**
- Consumes: `run_due_reminders`, `is_push_configured`, `SessionLocal` from `app.database`.
- Produces: `async def reminder_loop(interval_seconds: int = 300) -> None` (each tick: `await asyncio.to_thread(_tick)` where `_tick` opens a `SessionLocal()`, calls `run_due_reminders(db, datetime.now(timezone.utc))`, closes; any exception logged, loop continues); `should_start_reminder_loop(settings) -> bool` = `is_push_configured() and settings.app_env != "test"`.

- [ ] **Step 1: Failing tests:** `test_loop_not_started_in_test_env` (`should_start_reminder_loop(get_settings()) is False`); `test_loop_survives_tick_error` (monkeypatch `run_due_reminders` to raise then patch `asyncio.sleep` to raise `CancelledError` on 2nd call; run `reminder_loop(0)` via `asyncio.run`, expect `CancelledError` only, and `run_due_reminders` called ≥ 1 time).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement; in `lifespan` after `init_db_with_retry()`: start `asyncio.create_task(reminder_loop())` if `should_start_reminder_loop(settings)`, else log one warning when keys missing; on shutdown cancel the task and await it suppressing `CancelledError`.
- [ ] **Step 4:** Run full suite → all pass.

### Task 4: Settings + test endpoints

**Files:**
- Create: `backend/app/routers/notifications.py`
- Modify: `backend/app/schemas.py`, `backend/app/main.py` (`app.include_router(notifications.router)`), `backend/tests/test_notifications.py`

**Interfaces:**
- Consumes: `get_current_user`, `get_db` (same as `routers/dashboard.py`), `send_push`, `is_push_configured`.
- Produces: schemas `NotificationSettingsOut {enabled: bool, morning_time: str, evening_time: str, timezone: str, push_configured: bool}`, `NotificationSettingsIn {enabled: bool, morning_time: str, evening_time: str, timezone: str}` (validators: time matches `^([01]\d|2[0-3]):[0-5]\d$`; timezone loads with `ZoneInfo`, else ValueError → 422). Routes:
  - `GET /api/v1/notifications/settings` → `NotificationSettingsOut`
  - `PUT /api/v1/notifications/settings` → `NotificationSettingsOut`
  - `POST /api/v1/notifications/test` → `{"sent": bool}`; 503 with detail `"Chưa cấu hình OneSignal"` when not configured.

- [ ] **Step 1: Failing tests** (TestClient + auth helper as used in `tests/test_api.py`): `test_get_settings_defaults` (enabled False, "08:00", "21:00", "Asia/Ho_Chi_Minh"); `test_put_settings_roundtrip`; `test_put_invalid_time_422` ("25:00"); `test_put_invalid_timezone_422` ("Mars/Base") and settings unchanged after; `test_test_push_503_when_unconfigured`; `test_settings_requires_auth` (401).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run full suite → all pass.

### Task 5: Frontend — SDK, login binding, settings section

**Files:**
- Modify: `frontend/index.html`, `frontend/src/vite-env.d.ts` (`VITE_ONESIGNAL_APP_ID?: string`), `frontend/.env.example`, `frontend/src/shared/api/index.ts`, `frontend/src/app/providers/AuthProvider.tsx`, `frontend/src/features/settings/SettingsPage.tsx`
- Create: `frontend/public/OneSignalSDKWorker.js` (single line `importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");`), `frontend/src/shared/api/notificationsApi.ts`, `frontend/src/shared/services/oneSignal.ts`

**Interfaces:**
- Consumes: Task 4 routes; `authFetch`, `parseError` from `./client`.
- Produces:
  - `notificationsApi.ts`: `type NotificationSettings`, `fetchNotificationSettings(): Promise<NotificationSettings>`, `updateNotificationSettings(s): Promise<NotificationSettings>`, `sendTestNotification(): Promise<{sent: boolean}>` (export from `index.ts`).
  - `oneSignal.ts`: `isOneSignalEnabled(): boolean` (app id set), `initOneSignal(): void` (pushes init with `appId` onto `window.OneSignalDeferred`), `oneSignalLogin(userId: string): void`, `oneSignalLogout(): void`, `isPushSupported(): Promise<boolean>`, `requestPushPermission(): Promise<boolean>`. All no-op/false when not enabled.

- [ ] **Step 1:** `index.html`: add `<script src="https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js" defer></script>`. Call `initOneSignal()` once in `main.tsx`.
- [ ] **Step 2:** `AuthProvider`: call `oneSignalLogin(user.id)` wherever `setCurrentUser(user)` sets a non-null user; `oneSignalLogout()` in `logout`.
- [ ] **Step 3:** `SettingsPage`: add section "Thông báo nhắc học" (hidden when `!isOneSignalEnabled()`): toggle, two `<input type="time">`, timezone text (from `Intl.DateTimeFormat().resolvedOptions().timeZone`), button "Gửi thử". Turning on: `requestPushPermission()`; false → error toast, don't save. Saving always sends the browser timezone. If `!(await isPushSupported())` show: "Trình duyệt này chưa hỗ trợ thông báo. Trên iPhone, hãy dùng Safari → Chia sẻ → Thêm vào MH chính." Follow existing section/toast style of the page.
- [ ] **Step 4:** Run `npm run build` in `frontend/` → exits 0 (tsc + vite).
- [ ] **Step 5:** Manual check (needs a OneSignal app): set both env files, run backend + `npm run dev`, enable in Settings, press "Gửi thử" → notification appears.
