# Deploy Hardening & Clean Config Design

- **Date:** 2026-12-11
- **Status:** Approved by user (small change)
- **Scope:** Production config guard (`APP_ENV=production`), PaaS/standalone-ready Dockerfiles & Nginx template, Compose env fallback, and `.gitignore` cleanup.

## Intent & Why
Prevent accidental production deployments with dev secrets/localhost CORS, allow both Dockerfiles to work on VPS/Docker Compose AND standalone/PaaS hosts (Render, Railway, Cloud Run, Vercel+Docker), and stop tracking local test artifacts (`storage/vocab_files/*.json`, `frontend/tsconfig.tsbuildinfo`) in Git.

## Approach (Approved)
- **Chosen:** `APP_ENV` (`development` | `production`) startup validation + env-parameterized Docker/Nginx + `.gitignore` cleanup.
- **Rejected:** Removing dev defaults outright (breaks local dev & pytest); duplicating `Dockerfile.prod` / `nginx.prod.conf` (causes config drift).

## Detailed Behavior
1. **Backend production validation (`backend/app/config.py`, `backend/app/main.py`, `backend/.env.example`):**
   - Add `app_env: str = "development"` (`APP_ENV`).
   - Add `validate_production_settings(settings) -> list[str]` (returns warnings; raises `RuntimeError` on fatal prod misconfigurations when `app_env.lower() == "production"`):
     - Fatal if `auth_secret_key` equals the dev default (`"dekipdf-dev-secret-change-in-production-2026"`) or `len(auth_secret_key.strip()) < 32`.
     - Fatal if `cors_origin_list` is empty or contains only localhost/127.0.0.1 origins.
     - Warning (logged, non-fatal) if `default_owner_password == "dekipdf123"`.
   - Call `validate_production_settings(settings)` inside FastAPI `lifespan` startup.
   - Update `backend/.env.example` with `APP_ENV=development` and clearer `GEMINI_MODEL` guidance.
2. **Docker & Nginx (`backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.yml`):**
   - `backend/Dockerfile`: `CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]`.
   - `frontend/Dockerfile`: add `ARG VITE_API_BASE_URL=""` and `ENV VITE_API_BASE_URL=$VITE_API_BASE_URL` before `RUN npm run build`; install Nginx template + tiny entrypoint script so `PORT` (default `80`) and `BACKEND_UPSTREAM` (default `http://backend:8000`; when set to empty/none, omits the `/api/` upstream proxy block completely so standalone frontend containers never crash with `host not found in upstream "backend"`!).
   - `docker-compose.yml`: use `${CORS_ORIGINS:-http://localhost:${FRONTEND_PORT:-5173},http://127.0.0.1:${FRONTEND_PORT:-5173},http://localhost:3000}` and `APP_ENV: ${APP_ENV:-development}`.
3. **Git hygiene (`.gitignore`):**
   - Add `storage/` and `*.tsbuildinfo` to `.gitignore`.
   - Untrack `storage/vocab_files/*.json` and `frontend/tsconfig.tsbuildinfo` via `git rm --cached` (preserving local files on disk).
