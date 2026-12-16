# NEW-11: Rate Limit API & Daily Quota Guard Design

- **Date:** 2026-12-16
- **Status:** Approved by user
- **Scope:** Sliding-window per-IP rate limiting on Auth endpoints, PDF upload size cap (`413`), DB-backed daily per-user quotas (`user_daily_usage`) for Upload/OCR/AI Extraction, and friendly `413`/`429` error handling in frontend `parseError`.

## Defaults (All configurable via `backend/.env`)
- `MAX_PDF_UPLOAD_MB=25`
- `AUTH_RATE_LIMIT_PER_MINUTE=15` (per IP across `/auth/login`, `/auth/register`, `/auth/google`)
- `DAILY_UPLOAD_LIMIT=20` (new uploads per user/UTC day; re-opening/restoring existing hash does not consume quota)
- `DAILY_OCR_LIMIT=10` (OCR runs per user/UTC day)
- `DAILY_AI_EXTRACT_LIMIT=30` (server-key AI extractions per user/UTC day; bypassed when user supplies personal `api_key` or uses `heuristic`)
- `DAILY_TRANSLATE_LIMIT=120` (reserved for `NEW-05` quick PDF lookup/translate)
