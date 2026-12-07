# Multi-User, FK Schema & Auth (Email + Google) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Native) to implement this plan task-by-task.

**Goal:** Add `users` table, `user_id` foreign keys across all root domain tables, safe zero-data-loss DB migration, Email/Password + Google Sign-In authentication (JWT Bearer), full cross-user API isolation, and `/login` & `/register` frontend screens.

**Architecture:** `auth_service.py` implements `scrypt` password hashing, HS256 JWT tokens, and Google ID token verification via `httpx`. `database.py` safely adds `user_id` columns, backfills legacy data to a default owner account, and upgrades `pdf_documents` uniqueness to `(user_id, file_hash)`. Every business endpoint in `main.py` depends on `get_current_user` and scopes queries/mutations to `current_user.id`. Frontend wraps `fetch` with `Authorization: Bearer` and renders `AuthView` when unauthenticated.

**Tech Stack:** FastAPI, SQLAlchemy (MySQL 8 / SQLite), Python stdlib (`hashlib.scrypt`, `hmac`, `base64`, `json`), `httpx`, Pydantic v2, pytest, React 18, React Router, TypeScript, Vite.

**Spec:** [2026-12-08-multi-user-auth-design.md](file:///d:/DekiERD/DekiPdf/docs/superpowers/specs/2026-12-08-multi-user-auth-design.md)

## Global Constraints
- Password hashing uses Python stdlib `hashlib.scrypt` + 16-byte random salt + `hmac.compare_digest` (Python 3.15 compatible, no C-extension deps).
- JWT uses standard HS256 signed with `settings.auth_secret_key` and `exp` claim.
- `pdf_documents` uniqueness is `(user_id, file_hash)` so two users can upload the same PDF or each own `manual-deck-default`.
- Existing MySQL rows with `user_id IS NULL` are backfilled to the default owner account (`DEFAULT_OWNER_EMAIL` / `DEFAULT_OWNER_PASSWORD`) during `init_db_with_retry()`.
- Public endpoints: `/api/v1/health`, `/api/v1/auth/*`, `/api/v1/pronunciation/{term}`. All other `/api/v1/*` endpoints require valid `Authorization: Bearer <token>`.
- Accessing another user's resource returns `404` (never leaks existence).
- Do not run Docker builds (user runs dev servers directly on terminal).

## Review Focus
1. **Cross-user isolation:** User B with a valid token cannot read, modify, delete, or download User A's documents, annotations, ink strokes, flashcards, study overview, or vocab folders/files.
2. **Duplicate PDF upload across users:** User A and User B can both upload the exact same PDF bytes without unique constraint failure, and deleting User A's document does not delete User B's PDF file.
3. **Google Sign-In email linking:** A user who registered via Email/Password and later signs in via Google with the same verified email links `google_sub` to the existing account (`auth_provider = 'both'`) instead of creating a duplicate or throwing 500.
4. **System export presets protection:** System presets (`user_id IS NULL`) are readable by all users, cannot be overwritten by a single user (editing a system preset creates or updates only user-owned presets / rejects mutation of global preset cleanly).
5. **Unauthenticated access:** Calling protected endpoints without a token or with an invalid/expired token returns `401 Unauthorized`.

---

### Task 1: Config, `User` Model, FK Migrations & `auth_service.py`

**Files:**
- Modify: `backend/app/config.py`
- Modify: `backend/.env.example`
- Modify: `backend/app/models.py`
- Modify: `backend/app/database.py`
- Create: `backend/app/services/auth_service.py`
- Test: `backend/tests/test_api.py`

**Interfaces:**
- Produces:
  - `User` model (`users` table) + `user_id` FK on `PdfDocument`, `VocabFolder`, `ExportPreset` (nullable), `StudySession`
  - `UniqueConstraint("user_id", "file_hash", name="uq_pdf_user_file_hash")` on `PdfDocument`
  - `hash_password`, `verify_password`, `create_access_token`, `decode_access_token`, `verify_google_id_token` in `backend/app/services/auth_service.py`

- [ ] **Step 1:** Add auth config fields (`auth_secret_key`, `auth_token_expire_hours`, `google_auth_client_id`, `default_owner_email`, `default_owner_password`) to `backend/app/config.py` and document in `backend/.env.example`.
- [ ] **Step 2:** Create `backend/app/services/auth_service.py` with `scrypt` password hashing, HS256 JWT encode/decode, and Google `tokeninfo` verification.
- [ ] **Step 3:** Add `User` model and `user_id` FKs + `UniqueConstraint("user_id", "file_hash")` in `backend/app/models.py`, and idempotent MySQL/SQLite additive migration + default owner backfill in `backend/app/database.py`.
- [ ] **Step 4:** Add and run unit tests for `auth_service` (password hash/verify, JWT create/decode/expired/tampered).

---

### Task 2: Auth Endpoints & Full Multi-User Isolation in Backend API

**Files:**
- Modify: `backend/app/schemas.py`
- Modify: `backend/app/main.py`
- Modify: `backend/app/services/storage_service.py` (user-scoped local file key so deleting User A's PDF doesn't remove User B's copy)

**Interfaces:**
- Consumes: `User`, `auth_service` from Task 1.
- Produces:
  - Auth schemas: `AuthConfigOut`, `UserOut`, `AuthRegisterIn`, `AuthLoginIn`, `GoogleAuthIn`, `AuthTokenOut`
  - Auth endpoints: `GET /api/v1/auth/config`, `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/google`, `GET /api/v1/auth/me`
  - `get_current_user` dependency enforced on all business endpoints in `main.py` with strict `user_id == current_user.id` scoping.

- [ ] **Step 1:** Add auth Pydantic schemas to `backend/app/schemas.py`.
- [ ] **Step 2:** Add `get_current_user` + `/api/v1/auth/*` endpoints to `backend/app/main.py`.
- [ ] **Step 3:** Scope all document, annotation, ink stroke, extraction, flashcard, study, vocab folder/file, and preset endpoints to `current_user.id` (and scope local PDF cache/storage key by `f"{current_user.id}_{file_hash}"`).

---

### Task 3: Update & Expand Backend Test Suite

**Files:**
- Modify: `backend/tests/test_api.py`

- [ ] **Step 1:** Update existing 9 tests to authenticate with a test user Bearer token.
- [ ] **Step 2:** Add tests for Email register/login, invalid credentials, unauthenticated 401, Google login (new user + email linking via monkeypatched `verify_google_id_token`), duplicate PDF upload across 2 users, and cross-user isolation (User B gets 404 on User A's doc/folder/card).
- [ ] **Step 3:** Run `pytest tests/test_api.py -v` and confirm all tests pass.

---

### Task 4: Frontend Auth UI (`/login`, `/register`, Google Sign-In) & Session Wiring

**Files:**
- Modify: `frontend/src/types/erd.ts`
- Modify: `frontend/src/services/api.ts`
- Create: `frontend/src/components/AuthView.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/styles.css`

- [ ] **Step 1:** Add `AuthUser`, `AuthTokenResponse`, `AuthConfig` types in `frontend/src/types/erd.ts`.
- [ ] **Step 2:** Add token storage (`getAuthToken`, `setAuthToken`, `clearAuthToken`), `authFetch` wrapper (auto Bearer header + `dekipdf:unauthorized` event on 401), and auth API functions (`fetchAuthConfig`, `registerApi`, `loginApi`, `googleAuthApi`, `fetchCurrentUser`) in `frontend/src/services/api.ts`.
- [ ] **Step 3:** Create `frontend/src/components/AuthView.tsx` (Paper & Ink Login/Register screen + Google Identity Services button when `google_enabled`, graceful hint otherwise).
- [ ] **Step 4:** Wire `/login`, `/register`, session boot check, header user pill + Logout button in `frontend/src/App.tsx` and add styles in `frontend/src/styles.css`.
- [ ] **Step 5:** Verify with `npx tsc -b && npm run build`.
