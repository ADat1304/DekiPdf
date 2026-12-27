# Board Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single-PDF reader with a large zoomable note page that holds several PDFs, each a column of pages, with ink on the PDFs and on the empty space.

**Architecture:** The existing scroll container holds one large "surface" div; PDF blocks sit on it at absolute positions in PDF points times `scale`. The ink code moves out of `PdfPageCanvas` into an `InkLayer` used by both PDF pages and the empty surface. Three new tables store boards, block positions and empty-space ink; per-PDF data is unchanged.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic, pytest; React 18, TypeScript, pdfjs-dist, `node --test`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-27-board-reader-design.md`

## Global Constraints

- UI text is Vietnamese; code and comments are English.
- Zoom 10% to 250%. At most 10 PDFs per board, 40 rendered pages.
- Board coordinates: PDF points, origin top left, never negative. Surface: content + 2000 pt, at least 4000 × 3000 pt.
- Empty-space ink: point / 1,000,000 pt, rounded to 7 decimals. PDF-page ink keeps 0..1 of the page, 4 decimals.
- Existing annotations, ink, cards and `/reader/:docId` links keep working.
- Work on branch `board-reader`. Several source files use CRLF; keep each file's line endings.
- Backend tests: `python -m pytest -q` in `backend`. Frontend: `npm test` and `npx tsc -b --noEmit` in `frontend`.

## Review Focus

1. A PDF with mixed page sizes (portrait and landscape): pages must not overlap and side notes must not shift while scrolling. (Task 2)
2. One PDF on the board fails to load: the others stay usable and that block offers "Thử lại". (Task 5)
3. Undo after a PDF was taken off the board: it must skip that PDF's strokes, not fail to save. (Task 4)
4. Opening the same PDF twice quickly (double click): one board, not two. (Task 1)
5. Leaving the page right after moving a block or writing: the change must be saved. (Task 7)

## File Structure

| File | Responsibility |
|---|---|
| `backend/app/routers/boards.py` (new) | Board endpoints |
| `backend/app/migrations/versions/0005_boards.py` (new) | Three tables |
| `frontend/src/features/reader/board/layout.ts` (new) | Pure geometry: columns, surface size, visible pages, zoom anchor |
| `frontend/src/features/reader/components/InkLayer.tsx` (new) | All drawing tools on any surface |
| `frontend/src/features/reader/board/useBoardDocs.ts` (new) | Load and hold the PDFs of a board |
| `frontend/src/features/reader/board/BoardPage.tsx` (new) | The page; replaces `ReaderPage.tsx` |
| `frontend/src/features/reader/board/PdfBlock.tsx` (new) | Title bar, menu and page column of one PDF |
| `frontend/src/features/reader/board/AddPdfModal.tsx` (new) | Pick from device or Library |
| `frontend/src/features/library/BoardList.tsx` (new) | "Trang ghi chú" section |
| `frontend/src/shared/api/boardsApi.ts` (new) | API client |

---

### Task 1: Boards API

**Files:** Create `backend/app/routers/boards.py`, `backend/app/migrations/versions/0005_boards.py`, `backend/tests/test_boards.py`. Modify `backend/app/models.py`, `backend/app/schemas.py`, `backend/app/deps.py`, `backend/app/main.py`, `backend/tests/test_migrations.py`.

**Interfaces — Produces:**
- `Board(id, user_id, title String(255), created_at, last_opened_at)`; `BoardItem(id, board_id, document_id, x Float, y Float)` unique `(board_id, document_id)`; `BoardInkStroke` with the columns of `PdfInkStroke`, but `board_id` in place of `document_id` and no `page_number`. All foreign keys `ON DELETE CASCADE`.
- `_get_owned_board(db, board_id, user_id) -> Board` in `deps.py` (404 "Không tìm thấy trang ghi chú.")
- Endpoints under `/api/v1/boards`:

| Method and path | Body | Returns |
|---|---|---|
| GET `` | | `[{id, title, document_count, has_ink, last_opened_at}]`, newest opened first |
| POST `` | `{title}` (1–255) | `BoardOut` |
| POST `/open` | `{document_id}` | `BoardOut` |
| GET `/{id}` | | `BoardOut`; updates `last_opened_at` |
| PATCH `/{id}` | `{title}` | `BoardOut` |
| DELETE `/{id}` | | `{deleted: true}` |
| POST `/{id}/items` | `{document_id, x, y}` | `BoardItemOut` |
| PATCH `/{id}/items/{item_id}` | `{x, y}` | `BoardItemOut` |
| DELETE `/{id}/items/{item_id}` | | `{deleted: true}` |
| POST `/{id}/ink-strokes/replace` | as documents' `InkStrokesReplaceIn` | strokes |

- `BoardOut = {id, title, items: [{id, document_id, x, y}], ink_strokes}`. Strokes go out with `document_id = board id` and `page_number = 1`, so the client keeps one stroke type.
- `x`, `y`: finite, 0 to 1,000,000. `/open` places a new block at x=400, y=200.

- [ ] **Step 1: Write failing tests** in `test_boards.py`, using `_client` from `test_ink_replace` and `_upload` from `test_data_safety`:

```python
def test_open_creates_one_board_then_returns_it():
    c = _client(); doc = _upload(c)
    first = _open(c, doc); assert _open(c, doc)["id"] == first["id"]
    assert first["title"] == doc["title"]
    assert [(i["document_id"], i["x"], i["y"]) for i in first["items"]] == [(doc["id"], 400, 200)]

def test_open_picks_the_board_opened_last(): ...
    # doc on boards A and B; GET A; _open(doc)["id"] == A

def test_same_pdf_twice_is_409_and_eleventh_pdf_is_409(): ...
def test_other_users_get_404_for_board_items_ink_and_foreign_documents(): ...
def test_manual_deck_document_cannot_be_placed():  ...  # 400
def test_deleting_a_document_removes_its_block_only(): ...
def test_deleting_a_board_keeps_documents_and_their_ink(): ...
def test_board_ink_replace_round_trip_and_atomic(): ...
    # unknown delete id -> 404 and nothing created; delete + create of the same id updates it
def test_nan_or_negative_position_is_422(): ...
```

- [ ] **Step 2:** Run `pytest tests/test_boards.py -q`. Expected: all fail with 404 on `/api/v1/boards`.
- [ ] **Step 3: Implement.** Move the body of documents' `replace_ink_strokes` into a shared helper taking the model and its owner column, used by both routers. In `/open`, lock the document row with `with_for_update()` before looking for a board, so a double click makes one. Enable the cascade in tests the way `test_data_safety` does (SQLite needs `PRAGMA foreign_keys=ON`), or delete children explicitly if the app does not enable it.
- [ ] **Step 4:** Migration `0005_boards`, down_revision `0004_r2_storage_type`, creating each table only if absent (same reason as 0002). Update the expected revision in `test_migrations.py`.
- [ ] **Step 5:** Run the full backend suite: all pass. Run the migration and `/open` once on a throwaway `mysql:8.0` container.
- [ ] **Step 6:** Commit `feat(boards): store note pages, block positions and free ink`.

### Task 2: Board geometry

**Files:** Create `frontend/src/features/reader/board/layout.ts`, `frontend/tests/boardLayout.test.ts`.

**Interfaces — Produces:**

```ts
export const PAGE_GAP = 16, BLOCK_HEADER = 40, BLOCK_GAP = 120, BOARD_UNIT = 1_000_000; // pt
export const MIN_SCALE = 0.1, MAX_SCALE = 2.5, MAX_RENDERED_PAGES = 40;
export interface Size { width: number; height: number }
export interface Box { x: number; y: number; width: number; height: number }
export interface BlockLayout { docId: string; box: Box; pages: Box[] } // absolute pt; pages[0] is page 1
export function layoutBlock(docId: string, at: { x: number; y: number }, pages: Size[]): BlockLayout;
export function surfaceSize(blocks: BlockLayout[], ink: { x: number; y: number }[]): Size; // ink in 0..1 of BOARD_UNIT
export function nextBlockPosition(blocks: BlockLayout[]): { x: number; y: number };
export function visiblePages(blocks: BlockLayout[], view: Box): { docId: string; page: number }[]; // nearest to centre first
export function mainPage(blocks: BlockLayout[], view: Box): { docId: string; page: number } | null; // largest visible area
export function anchoredScroll(scroll: number, pointer: number, from: number, to: number): number;
export function fitAll(blocks: BlockLayout[], ink: { x: number; y: number }[], viewport: Size): { scale: number; x: number; y: number };
```

- [ ] **Step 1: Write failing tests:**

```ts
const mixed = layoutBlock('a', { x: 400, y: 200 }, [{ width: 600, height: 800 }, { width: 800, height: 600 }]);
assert.deepEqual(mixed.pages, [
  { x: 500, y: 240, width: 600, height: 800 },      // centred in the 800 pt column
  { x: 400, y: 1056, width: 800, height: 600 },
]);
assert.deepEqual(mixed.box, { x: 400, y: 200, width: 800, height: 1456 });
assert.deepEqual(surfaceSize([], []), { width: 4000, height: 3000 });
assert.deepEqual(surfaceSize([mixed], [{ x: 0.01, y: 0.02 }]), { width: 12000, height: 22000 });
assert.deepEqual(nextBlockPosition([mixed]), { x: 1320, y: 200 });
assert.deepEqual(nextBlockPosition([]), { x: 400, y: 200 });
assert.equal((anchoredScroll(100, 50, 1, 2) + 50) / 2, 150);  // same point stays under the pointer
// visiblePages: 100 pages all in view -> 40 entries, first is the one at the centre
// mainPage: null on empty space; fitAll clamps to MIN_SCALE and MAX_SCALE
```

- [ ] **Step 2:** `npm test`: fails, module not found.
- [ ] **Step 3:** Implement. Everything is plain arithmetic with no DOM.
- [ ] **Step 4:** `npm test` passes.
- [ ] **Step 5:** Commit `feat(boards): board geometry`.

### Task 3: Extract InkLayer

**Files:** Create `frontend/src/features/reader/components/InkLayer.tsx`. Modify `PdfPageCanvas.tsx`, `ink/selection.ts`, `styles/settings-and-ink.css`.

**Interfaces — Produces:**

```ts
interface InkLayerProps {
  surfaceId: string;               // document id, or board id for the empty space
  pageNumber: number;
  unit: Size;                      // px length of 1.0 on each axis
  size: Size;                      // px size of the element (same as unit on a PDF page)
  strokeScale: number;             // px per point of line width: page min side / 600; `scale` on the board
  digits: number;                  // rounding: 4 on pages, 7 on the board
  scale: number;
  strokes: InkStroke[];
  activeTool: ActiveDrawTool; drawColor: string; strokeWidth: number; typewriterFontSize: number;
  inputGate: InputGate;
  selectedInkIds: string[];
  onSelectInk(surfaceId: string, page: number, ids: string[]): void;
  onCreateInkStroke(payload: CreateInkPayload & { document_id: string }): Promise<void>;
  onUpdateInkStroke(id: string, patch: InkStrokePatch): Promise<void>;
  onChangeInkStrokes(removed: InkStroke[], added: InkStroke[]): void;
  onPlaceNote?(point: InkPoint, clientX: number, clientY: number): void;
}
```

- [ ] **Step 1:** Add a failing test in `tests/ink.test.ts`: `transformStroke(stroke, move, 7)` and `clampMove(box, dx, dy, 7)` keep 0.0000012 instead of rounding it to 0. `digits` defaults to 4, so existing tests stay as they are.
- [ ] **Step 2:** Make it pass by passing `digits` through `selection.ts`.
- [ ] **Step 3:** Move every ink, lasso, eraser and typewriter state, handler and element from `PdfPageCanvas` to `InkLayer`; the page keeps canvas, text layer, highlights and notes. Two elements per layer: an input div (receives pointers) and a visible layer with `pointer-events: none` except saved text. The board needs them at different heights. Position text in px from `unit`, not in %. Replace fixed limits in page fractions (0.01, 0.94, 0.99, minimum text width) by px values divided by `unit`, equal to today's on an A4 page; the pencil's minimum move becomes 1.5 px.
- [ ] **Step 4:** `npm test`, `npx tsc -b --noEmit`. In a browser on the unchanged `ReaderPage`: draw, highlight, box, type, edit text, erase part of a line, lasso move and resize, undo each. Results match the version before this task.
- [ ] **Step 5:** Commit `refactor(reader): InkLayer separate from the PDF page`.

### Task 4: Ink history over several surfaces

**Files:** Modify `hooks/useInkHistory.ts`, `ReaderPage.tsx` (call sites). Create `ink/history.ts`, `frontend/tests/inkHistory.test.ts`.

**Interfaces — Produces:**
- `ink/history.ts`: `applyChange(change)`, moved here, and `dropSurface(changes: InkChange[], surfaceId: string): InkChange[]`
- `useInkHistory({ onError, saveChange(surfaceId, removedIds, added): Promise<unknown> })` returning today's fields, plus `addSurface(id, strokes)`, `removeSurface(id)`, `reset()`; `loadStrokes` goes away. `createStroke` payload includes `document_id`. `updateStroke` saves as remove + add of the same id through `saveChange`.

- [ ] **Step 1: Failing tests:** `dropSurface` removes only changes whose strokes have that `document_id`; `applyChange` keeps order by `created_at` across two surfaces and replaces a stroke that is both removed and added.
- [ ] **Step 2:** Implement. Saves stay in one queue. After a failure restore only that surface to its saved strokes, and drop its later queued saves and its undo entries; other surfaces go on.
- [ ] **Step 3:** `npm test`, `tsc`; in the browser, undo and redo on one document work as before, and stopping the backend during a stroke restores the last saved state with the existing message.
- [ ] **Step 4:** Commit `refactor(reader): undo history over several documents`.

### Task 5: Board page with existing PDFs

**Files:** Create `shared/api/boardsApi.ts` (export from `shared/api/index.ts`), `board/useBoardDocs.ts`, `board/PdfBlock.tsx`, `board/BoardPage.tsx`, `styles/board.css`. Modify `PdfPageCanvas.tsx`, `PdfToolbar.tsx`, `services/pdfService.ts`, `hooks/useTouchNavigation.ts`, `app/AppRouter.tsx`, `app/AppShell.tsx`. Delete `ReaderPage.tsx`.

**Interfaces — Produces:**

```ts
// pdfService.ts
export async function loadPageSizes(pdf: PDFDocumentProxy): Promise<Size[]>; // viewport at scale 1, rotation applied
// boardsApi.ts: listBoards, createBoard, openBoardFor(documentId), fetchBoard, renameBoard, deleteBoard,
//   addBoardItem, moveBoardItem, removeBoardItem, replaceBoardInk
// useBoardDocs.ts
export interface BoardDoc {
  itemId: string; docId: string; x: number; y: number;
  status: 'loading' | 'ready' | 'error'; error?: string;
  doc?: PdfDocument; pdf?: PDFDocumentProxy; pageSizes: Size[]; textCache: Map<number, string>;
  annotations: AnnotationItem[]; draftCount: number;
}
```

- [ ] **Step 1:** `loadPageSizes`: all pages, 20 at a time. `useBoardDocs(items)`: load PDFs one after another, the focused one first; expose `reload(docId)` and `patchDoc(docId, patch)`; destroy every `PDFDocumentProxy` on removal and unmount; use `consumePendingPdf` for a fresh upload.
- [ ] **Step 2:** Routes: `/board/:boardId` renders `BoardPage`. `/reader/:docId` calls `openBoardFor` and replaces itself with `/board/:id`, state `{ focusDocId, focusedPage }`; an error shows a toast and goes to `/library`. `AppShell` treats `/board` like `/reader`.
- [ ] **Step 3:** `BoardPage` takes over `ReaderPage`'s behaviour with a document id on every handler. Pages are placed from `layoutBlock`, never from a guessed size; `visiblePages` replaces the `IntersectionObserver`; `mainPage` sets the active document, and a pointer down on a block sets it at once. Page jumps scroll to `pages[n - 1]`. Toolbar page input, annotation sidebar and AI scan use the active document. Per-document toolbar actions move to the block's ⋯ menu.
- [ ] **Step 4:** Navigation: Ctrl + wheel and shortcuts zoom with `anchoredScroll` (viewport centre for shortcuts); pinch anchors on the surface element instead of the nearest page; mouse drag on empty space scrolls with the select tool; "Vừa màn hình" uses `fitAll`. First view fits the focused PDF's width, not above 125%.
- [ ] **Step 5:** After inserting or dropping pages and after OCR, reload only that document. A `status: 'error'` block shows the message and "Thử lại".
- [ ] **Step 6: Verify in a browser** with two PDFs placed through the API: old highlights and ink in the right places; select text and make a highlight and a card on the second PDF; `/reader/:docId` with a page number from Review lands on that page; mixed-size PDF does not shift while scrolling; make one file return 502 and check the other stays usable and "Thử lại" works; insert and drop a page.
- [ ] **Step 7:** `npm test`, `npm run build`, commit `feat(boards): read several PDFs on one large page`.

### Task 6: Write on the empty space

**Files:** Modify `BoardPage.tsx`, `styles/board.css`.

**Interfaces — Consumes:** `InkLayer` with `surfaceId = board.id`, `pageNumber = 1`, `unit = BOARD_UNIT * scale` on both axes, `size = surfaceSize * scale`, `strokeScale = scale`, `digits = 7`; `replaceBoardInk` through `saveChange` when `surfaceId === board.id`.

- [ ] **Step 1:** Render the board's input div below the blocks and its visible layer above them. The surface grows while ink is added; it never shrinks during a drag.
- [ ] **Step 2:** The note tool on empty space shows the toast "Note chỉ gắn được trên trang PDF. Dùng công cụ gõ chữ để viết ở khoảng trống."
- [ ] **Step 3: Verify in a browser:** every tool on empty space at 10%, 100%, 250%; an arrow from the margin onto a PDF stays visible; undo alternates correctly between a PDF stroke and a board stroke; reload keeps both. With 2000 board strokes, scrolling stays smooth.
- [ ] **Step 4:** Commit `feat(boards): draw and type on the empty space`. **Stop here for the user to try pen, palm and pinch on a real iPad before going on.**

### Task 7: Add, move and take off PDFs

**Files:** Create `board/AddPdfModal.tsx`. Modify `BoardPage.tsx`, `PdfBlock.tsx`, `app/providers/DocumentsProvider.tsx`.

**Interfaces — Produces:** `uploadPdf(buffer: ArrayBuffer, fileName: string): Promise<PdfDocument | null>` in `DocumentsProvider`, split out of `uploadAndOpenPdf`, which now calls it and then navigates.

- [ ] **Step 1:** `AddPdfModal`: "Chọn từ máy" (several PDFs) and a searchable Library list without the manual deck; PDFs already here are marked "Đã có" and scroll to their block. Files upload one by one; a failed file is listed by name and the rest continue. New blocks go to `nextBlockPosition`. At 10 PDFs the button is disabled with "Tối đa 10 PDF mỗi trang."
- [ ] **Step 2:** Drag the title bar to move, clamped at 0; save on release; on failure return the block and show a toast. Arrow keys on the focused title bar move it by 20 pt.
- [ ] **Step 3:** "Gỡ khỏi trang": wait for pending ink saves, delete the item, call `removeSurface`; toast "Đã gỡ khỏi trang. File vẫn còn trong Thư viện."
- [ ] **Step 4:** Ask before leaving (`beforeunload`) while an ink or position save is pending.
- [ ] **Step 5: Verify in a browser:** add three files at once, one of them corrupt; move a block with ink on it and reload; take a PDF off, then undo: nothing fails; move a block and close the tab at once: the browser asks.
- [ ] **Step 6:** `npm test`, `npm run build`, commit `feat(boards): add, move and take off PDFs`.

### Task 8: Library section and docs

**Files:** Create `features/library/BoardList.tsx`. Modify `LibraryPage.tsx`, `README.md`, `docs/superpowers/BANG_CHUC_NANG_DEKIPDF.md`.

- [ ] **Step 1:** Section "Trang ghi chú": boards where `document_count !== 1 || has_ink`; create, open, rename, delete. The delete dialog says "Chữ viết trên khoảng trống sẽ mất. Các file PDF và nét vẽ trên PDF vẫn còn."
- [ ] **Step 2:** Update README's reader feature and the feature table.
- [ ] **Step 3:** Full backend suite, `npm test`, `npm run build`. Browser: the spec's whole "Kiểm tra" list at desktop width and at 820 px.
- [ ] **Step 4:** Commit `feat(boards): note pages in the library`.
