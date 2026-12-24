# iPad Pen & Partial Eraser Implementation Plan

**Goal:** Erase only the touched part of a stroke, separate pen from finger input, and pinch to zoom in the PDF reader.

**Architecture:** Pure geometry and input rules live in `frontend/src/features/reader/ink/`, testable with `node --test`. Every ink edit becomes one change `{removed, added}` applied optimistically, sent in order to a transactional replace endpoint, and inverted for undo.

**Tech Stack:** React 18, FastAPI, SQLAlchemy. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-24-ipad-pen-eraser-design.md`

## Global Constraints
- No schema change; only the document owner can edit strokes.
- Stroke ids are created on the client without `crypto.randomUUID` (missing on plain-http LAN addresses).
- Mouse drawing, and finger drawing on devices without a pen, keep working.

## Review Focus
- Network failure mid-erase: strokes return to the last saved state (Task 3, browser check).
- Fast eraser movement between two events: the whole swept path erases (Task 2, capsule test).
- Palm down before the pen: its draft is dropped (Task 2, gate test).
- Undo twice after erasing a just-drawn stroke: ids still match (Tasks 1 and 3).
- Erasing inside a rectangle: only touching its border deletes it (Task 4, browser check).

### Task 1: Atomic replace endpoint
**Files:** `backend/app/schemas.py`, `backend/app/routers/documents.py`, `backend/tests/test_ink_replace.py`
**Produces:** `POST /api/v1/documents/{doc_id}/ink-strokes/replace` with `{delete_ids: string[], create: (InkStrokeCreateIn & {id, created_at?})[]}` → `InkStrokeOut[]`. 404 if any id to delete is missing, 409 if an id to create exists; nothing changes in either case.
- [ ] Failing tests: split then restore with the same ids; missing id; duplicate id; another user's document and stroke
- [ ] Implement; tests pass

### Task 2: Pure ink logic
**Files:** `frontend/src/features/reader/ink/eraseStroke.ts`, `inputGate.ts`, `frontend/tests/ink.test.ts`, `frontend/package.json` (`"test": "node --test tests/*.test.ts"`)
**Produces:** `erasePoints(points, from, to, radius, size): InkPoint[][] | null` (null = untouched); `class InputGate` with `drawWithFinger`, `down`, `up`, `canDraw`, `begin`, `end`.
- [ ] Failing tests for every case in spec section 5; implement; tests pass

### Task 3: Ordered saving and undo
**Files:** `frontend/src/features/reader/hooks/useInkHistory.ts` (owns the strokes), `annotationsApi.ts`, `ReaderPage.tsx`
**Produces:** `useInkHistory({onError})` → `{inkStrokes, loadStrokes, change, createStroke, updateStroke, undo, redo, canUndo, canRedo}`
- [ ] Implement; remove the client calls it replaces; type check

### Task 4: Eraser, pen and finger in the page
**Files:** `PdfPageCanvas.tsx`, `hooks/useTouchNavigation.ts`, `PreferencesProvider.tsx`, `SettingsPage.tsx`, `settings-and-ink.css`
- [ ] Implement; verify in Chrome with simulated pen, touch and mouse for each row of spec table 4.3; build
