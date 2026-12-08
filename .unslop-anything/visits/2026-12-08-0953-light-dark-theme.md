# unslop-anything Visit — Light & Dark Theme Switch (`Paper & Ink` Light + `#2B2D31` Dark)

- **Date:** 2026-12-08 09:53
- **Scope:** `frontend/index.html`, `PreferencesProvider.tsx`, `AppShell.tsx`, `AuthPage.tsx`, `SettingsPage.tsx`, `frontend/src/styles/*.css`
- **Direction:** Keep existing Dark Palette (`#2B2D31` / `#232529` / `#D9DADC` / `#FFC93C`) untouched as default; add a crafted Warm Paper & Ink Light Palette (`#F4F3EF` app canvas, `#FFFFFF` card surface, `#ECEAE4` subtle inset, `#1E2024` charcoal ink, `#B45309` deep amber primary with `#FFFFFF` `--on-primary` for >= 4.5:1 AA contrast across solid buttons and foreground labels).

## Changes Applied
1. **No-flash theme bootstrap:** Added inline theme init script in `frontend/index.html` reading `localStorage.getItem('dekipdf_theme')` before React mounts.
2. **State & persistence:** Added `theme`, `setTheme`, and `toggleTheme` to `PreferencesProvider.tsx`, synced to `document.documentElement.dataset.theme` and `localStorage`.
3. **Accessible controls:**
   - One-click `Sun`/`Moon` `<button>` with `aria-label`, `aria-pressed`, and `title` in `AppShell.tsx` navbar (visible on desktop & mobile) and `AuthPage.tsx`.
   - Theme selector (`Giao diện hiển thị (Sáng / Tối)`) in `SettingsPage.tsx`.
4. **Full semantic token coverage:** Defined `:root[data-theme='light']` and semantic status/surface variables (`--pdf-well-bg`, `--flashcard-back-bg`, `--selection-*`, `--warning-*`, `--info-*`, `--success-*`, `--danger-*`, `--stale-*`) in `tokens-and-shell.css`, eliminating dark-only hardcoded colors in `reader.css`, `review-and-primitives.css`, `study-core.css`, `study-home-and-auth.css` (fixed invisible `#f3f4f6` titles on white!), and `mobile-and-focus-learn.css` (fixed `#fff` badge on yellow).
5. **Focus polish:** Restored visible `:focus-visible` outline on `.study-add-more-bar` in `study-core.css`.

## Verification
- `record.js --check`: **PASS** (`7/7 links, 27/27 handlers, 8/8 ids, 12/12 files` kept)
- `detect.js --platform web --json` on changed files: **0 findings**
- `npm run build` (`tsc -b && vite build`): **PASS** (0 errors, 0 warnings)
- **Not checked:** Live browser screenshots (375/768/1280/1920, light & dark, 200% zoom) and runtime profiling.
