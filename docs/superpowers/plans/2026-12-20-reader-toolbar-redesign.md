# Reader Toolbar Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the radial tool menu + "Công cụ" sidebar tab + toolbar note button with one bottom floating tool dock, slim the top toolbar, and leave the sidebar with annotations only — on all devices.

**Architecture:** A shared `toolMeta.ts` holds tool names/colors/presets once. A new `ReaderToolDock` component renders tools, contextual color/size controls with a popover, hint, undo/redo and (mobile) an annotations button. `PdfToolbar` gains a `⋯` menu for export/Drive/clear-page. `ReaderPage` wires it and drops `GooeyToolPicker`, `DrawingToolsSidebar`, and the sidebar tabs.

**Tech Stack:** React 18 + TypeScript 5.6, Vite 6, plain CSS with tokens in `frontend/src/styles/`, `lucide-react` icons.

**Spec:** `docs/superpowers/specs/2026-12-20-reader-toolbar-redesign-design.md`

## Global Constraints
- No new dependencies. No backend, data or shortcut-key changes. `SelectionPopover` untouched.
- Tool names (exact): `select` Chọn chữ, `pencil` Bút, `highlighter` Dạ quang, `eraser` Tẩy, `rectangle` Khung, `typewriter` Gõ chữ, `note` Ghim Note.
- Touch targets ≥ 40px on ≤ 768px; icon-only there with `aria-label`/`title` keeping the name; dock row scrolls horizontally if it overflows.
- Keep breakpoints 1024px / 768px; honor `prefers-reduced-motion` (no dim/slide transitions).
- No feature may disappear: custom color, stroke width, font size, eraser size, clear page ink, download annotated PDF, save to Drive, AI scan, note pin, OCR banner.
- Frontend has no test runner (adding one = new dependency, out of scope). Each task verifies with `npx tsc -b` (0 errors) and `npm run build` in `frontend/`, plus the manual checks listed.

## Review Focus
- Selecting Dạ quang while color is `#1c1917` must still switch to `#d97706` (existing `handleGooeySelectTool` rule) — Task 4 manual check.
- Keyboard shortcuts for tools, undo/redo, Esc (back to Chọn chữ / close sheet) keep working with focus outside inputs — Task 4 manual check.
- Style popover must close on Esc, on outside click, and when the tool changes to one without that option — Task 2 manual check.
- Typing in the page input then Enter/blur still jumps after removing "Đi tới" — Task 3 manual check.
- On a 360px-wide viewport the dock does not overflow the screen and the PDF stays scrollable under it — Task 4 manual check.

---

### Task 1: Shared tool metadata

**Files:**
- Create: `frontend/src/features/reader/toolMeta.ts`
- Modify: `frontend/src/features/reader/components/PdfToolbar.tsx` (drop local `TOOL_LABELS`), `frontend/src/features/reader/ReaderPage.tsx` (drop `MOBILE_TOOL_LABELS`, use `TOOL_LABELS`)

**Interfaces:**
- Produces (all exported from `toolMeta.ts`):
  - `TOOL_LABELS: Record<ActiveDrawTool, string>` — exact names from Global Constraints.
  - `TOOL_ORDER: ActiveDrawTool[]` = `['select','pencil','highlighter','eraser','rectangle','typewriter','note']`
  - `TOOL_HINTS: Partial<Record<ActiveDrawTool, string>>` — copy the three `tools-hint` texts from `DrawingToolsSidebar.tsx` for `note`, `typewriter`, `eraser` (replace the word "Typewriter" with "Gõ chữ").
  - `DRAW_COLORS`, `STROKE_WIDTH_PRESETS`, `FONT_SIZE_PRESETS`, `ERASER_SIZE_PRESETS` — moved verbatim from `DrawingToolsSidebar.tsx`.
  - `type ToolSizeKind = 'stroke' | 'eraser' | 'font' | null`
  - `toolOptions(tool: ActiveDrawTool): { color: boolean; size: ToolSizeKind }` — pencil/highlighter/rectangle → `{color:true,size:'stroke'}`, typewriter → `{color:true,size:'font'}`, eraser → `{color:false,size:'eraser'}`, select/note → `{color:false,size:null}`.

- [ ] **Step 1:** Create `toolMeta.ts` with the exports above.
- [ ] **Step 2:** Replace `TOOL_LABELS` in `PdfToolbar.tsx` and `MOBILE_TOOL_LABELS` in `ReaderPage.tsx` with imports of `TOOL_LABELS`.
- [ ] **Step 3:** Run `npx tsc -b` in `frontend/` — Expected: no output, exit 0.
- [ ] **Step 4:** Commit `feat(reader): shared tool metadata`.

### Task 2: ReaderToolDock component

**Files:**
- Create: `frontend/src/features/reader/components/ReaderToolDock.tsx`, `frontend/src/styles/reader-tool-dock.css` (import it where `reader.css` is imported)

**Interfaces:**
- Consumes: Task 1 exports; existing `CustomColorPicker` (`value`, `onChange`, `onClose`); `formatShortcutLabel`, `KeyboardShortcutsMap` from `shared/constants/shortcuts`.
- Produces:
```ts
interface ReaderToolDockProps {
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  typewriterFontSize: number;
  shortcuts?: KeyboardShortcutsMap;
  canUndo: boolean;
  canRedo: boolean;
  annotationsCount: number;
  dimmed: boolean;   // true while user draws/scrolls
  hidden: boolean;   // true while mobile sheet is open
  onSelectTool: (tool: ActiveDrawTool) => void;
  onChangeDrawColor: (hex: string) => void;
  onChangeStrokeWidth: (w: number) => void;
  onChangeTypewriterFontSize: (px: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenAnnotations: () => void; // button shown only ≤ 768px
}
export const ReaderToolDock: React.FC<ReaderToolDockProps>
```
- Layout: `div.reader-tool-dock[role=toolbar][aria-label="Công cụ vẽ và đánh dấu"]` positioned absolute, bottom-center of `.pdf-reader-pane`. Groups: tool buttons (`TOOL_ORDER`, icon + `span.dock-label`, `aria-pressed`, `title` = name + shortcut) │ color chip (if `toolOptions().color`) + size chip (if `size`) │ undo/redo (disabled per `canUndo/canRedo`) │ annotations button with count (class `dock-annotations-btn`, `display:none` above 768px).
- Icons: Chọn chữ `MousePointer2`, Bút `Pencil`, Dạ quang `Highlighter`, Tẩy `Eraser`, Khung `Square`, Gõ chữ `Type`, Ghim Note `StickyNote`, undo `Undo2`, redo `Redo2`, annotations `ListChecks`.
- Popover (`div.dock-popover`, above the dock): opened by color or size chip; color view = `DRAW_COLORS` swatches + "Khác" toggling `CustomColorPicker`; size view = preset pills + range (stroke/eraser 1–10 step 0.5, font 10–32 step 1, same as `DrawingToolsSidebar`). Closes on Esc, outside pointerdown, or when `toolOptions(activeTool)` no longer has that option.
- Hint: `TOOL_HINTS[activeTool]` rendered as `p.dock-hint` above the dock (`aria-live="polite"`).
- CSS: `.is-dimmed { opacity: .35 }` (transition 200ms, none under reduced motion); `.is-hidden { display:none }`; ≤ 768px hide `.dock-label`, buttons `min-width/min-height: 40px`, tool group `overflow-x:auto`; use existing color/radius/shadow tokens.

- [ ] **Step 1:** Implement the component and CSS.
- [ ] **Step 2:** Run `npx tsc -b` — Expected: exit 0 (component unused yet is fine).
- [ ] **Step 3:** Commit `feat(reader): bottom tool dock component`.

### Task 3: Slim PdfToolbar with ⋯ menu

**Files:**
- Modify: `frontend/src/features/reader/components/PdfToolbar.tsx`, toolbar CSS in `frontend/src/styles/reader.css`

**Interfaces:**
- Props removed: `activeTool`, `onResetTool`, `onOpenPageNote`, `canUndo`, `onUndo`.
- Props added:
```ts
currentPageNumber: number;
currentPageStrokeCount: number;
isExportingPdf: boolean;
isSavingDrivePdf: boolean;
onDownloadAnnotatedPdf: () => void;
onSaveAnnotatedPdfToDrive?: () => void;   // item hidden when undefined
onClearPageInk: (pageNumber: number) => void;
```
- Remove "Đi tới" button, active-tool pill, mobile undo button, Ghim Note button. Rename save button text to "Lưu bộ thẻ" (keep `title`).
- Add `⋯` button (`MoreHorizontal`, `aria-haspopup="menu"`, `aria-expanded`) opening `div[role=menu]` with `role=menuitem` buttons: "Tải PDF đã vẽ" (`Download`, disabled + "Đang xuất..." while `isExportingPdf`), "Lưu PDF lên Drive" (`CloudUpload`, same with `isSavingDrivePdf`), "Xóa nét vẽ trang {currentPageNumber} ({currentPageStrokeCount})" (`Trash2`, disabled when count is 0). Menu closes on item click, Esc, outside pointerdown.

- [ ] **Step 1:** Implement prop changes and menu.
- [ ] **Step 2:** Run `npx tsc -b` — Expected: errors only in `ReaderPage.tsx` for the changed `PdfToolbar` props (fixed in Task 4).
- [ ] **Step 3:** Commit together with Task 4 (build is red between them).

### Task 4: Wire ReaderPage and delete old UI

**Files:**
- Modify: `frontend/src/features/reader/ReaderPage.tsx`, `frontend/src/shared/constants/shortcuts.ts`
- Delete: `frontend/src/features/reader/components/GooeyToolPicker.tsx`, `frontend/src/features/reader/components/lucian-460.css`, `frontend/src/features/reader/components/DrawingToolsSidebar.tsx`; remove now-unused selectors (`tools-*`, `tool-color-*`, `tool-preset-row`, `tool-history-row`, `sidebar-mode-tabs`/`sidebar-tabs-desktop` tab styles, `mobile-sheet-title` tools branch, toolbar pill/undo/go/note button classes) from `styles/settings-and-ink.css`, `styles/mobile-and-focus-learn.css`, `styles/reader.css`, `styles/review-and-primitives.css`.

**Interfaces:**
- Consumes: Task 2 `ReaderToolDock`, Task 3 `PdfToolbar` props.
- Changes in `ReaderPage`:
  - Render `<ReaderToolDock>` where `<GooeyToolPicker>` was; `onSelectTool={handleGooeySelectTool}` (rename to `handleSelectTool`, keep its highlighter-color rule and `setIsMobileSheetOpen(false)`); `onOpenAnnotations={() => setIsMobileSheetOpen(true)}`; `hidden={isMobileSheetOpen}`.
  - Add `isDockDimmed` state: set `true` on scroll-container `onScroll`, and on `onPointerDown` when `activeTool !== 'select'`; reset to `false` 700ms after the last scroll/`onPointerUp` (single `useRef<number>` timeout, cleared on unmount).
  - Remove `SidebarTab`, `sidebarTab`, `handleOpenMobilePanel`, `SlidingPillTabs` and `Wrench` imports; sidebar header shows "Mục đánh dấu ({annotations.length})" with the mobile close button; always render `AnnotationsSidebar`.
  - `handleOpenPageNote` deleted if unused after the toolbar change (note is now a dock tool; keep its toast by moving the toast into `handleSelectTool` when `tool === 'note'`).
  - Shortcut `toggleSidebarTab`: now toggles `isMobileSheetOpen`; label in `shortcuts.ts` → `'Mở / đóng Mục đánh dấu (mobile)'` (id and key unchanged so saved user shortcuts keep working).
  - Pass Task 3 props to `PdfToolbar` from existing `handleDownloadAnnotatedPdf`, `handleSaveAnnotatedPdfToDrive`, `handleClearPageInkStrokes`, `currentPageNum`, `currentPageStrokeCount`, `isExportingPdf`, `isSavingDrivePdf`.

- [ ] **Step 1:** Apply the ReaderPage and shortcuts changes; delete the three files and dead CSS.
- [ ] **Step 2:** Run `npx tsc -b && npm run build` in `frontend/` — Expected: exit 0; `grep -rn "GooeyToolPicker\|DrawingToolsSidebar\|lucian-460" frontend/src` returns nothing.
- [ ] **Step 3:** Manual check in `npm run dev` (desktop width, then devtools 768px and 360px): every tool selectable from the dock and by shortcut; Dạ quang from black turns orange; color/size popover works incl. "Khác"; undo/redo; hints show for Ghim Note/Gõ chữ/Tẩy; ⋯ menu items work; page input Enter/blur jumps; mobile annotations button opens sheet and Esc closes it; dock dims while drawing/scrolling; OCR banner and AI scan still present.
- [ ] **Step 4:** Commit `feat(reader): bottom tool dock replaces radial menu and tools tab`.
