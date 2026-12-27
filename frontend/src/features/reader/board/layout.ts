/** Geometry of a board. All lengths are PDF points; the origin is the top left corner. */

export const PAGE_GAP = 16;
export const BLOCK_HEADER = 40;
export const BLOCK_GAP = 120;
/** Ink on the empty space is stored as a fraction of this length. */
export const BOARD_UNIT = 1_000_000;
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 2.5;
export const MAX_RENDERED_PAGES = 40;
/** Same limit as MAX_BOARD_DOCS on the server. */
export const MAX_BOARD_DOCS = 10;

const FIRST_BLOCK = { x: 400, y: 200 };
const SURFACE_MARGIN = 2000;
const MIN_SURFACE = { width: 4000, height: 3000 };
const FIT_PADDING = 40;
/** Shown while a PDF is loading or could not be loaded. */
const PLACEHOLDER = { width: 612, height: 792 };

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Box extends Point, Size {}

export interface BlockLayout {
  docId: string;
  box: Box;
  /** pages[0] is page 1. */
  pages: Box[];
}

export interface PageRef {
  docId: string;
  page: number;
}

export function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

export function layoutBlock(docId: string, at: Point, pages: Size[]): BlockLayout {
  const width = pages.length > 0 ? Math.max(...pages.map((p) => p.width)) : PLACEHOLDER.width;
  let y = at.y + BLOCK_HEADER;
  const boxes = pages.map((page) => {
    const box = { x: at.x + (width - page.width) / 2, y, width: page.width, height: page.height };
    y += page.height + PAGE_GAP;
    return box;
  });
  const bottom = pages.length > 0 ? y - PAGE_GAP : y + PLACEHOLDER.height;
  return { docId, box: { ...at, width, height: bottom - at.y }, pages: boxes };
}

/** Corners of everything on the board, or null when it is empty. Ink is in fractions of BOARD_UNIT. */
function contentBounds(blocks: BlockLayout[], ink: Point[]) {
  let bounds: { x0: number; y0: number; x1: number; y1: number } | null = null;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    bounds = bounds
      ? {
          x0: Math.min(bounds.x0, x0),
          y0: Math.min(bounds.y0, y0),
          x1: Math.max(bounds.x1, x1),
          y1: Math.max(bounds.y1, y1),
        }
      : { x0, y0, x1, y1 };
  };
  for (const { box } of blocks) add(box.x, box.y, box.x + box.width, box.y + box.height);
  for (const p of ink) {
    const x = p.x * BOARD_UNIT;
    const y = p.y * BOARD_UNIT;
    add(x, y, x, y);
  }
  return bounds as { x0: number; y0: number; x1: number; y1: number } | null;
}

export function surfaceSize(blocks: BlockLayout[], ink: Point[]): Size {
  const bounds = contentBounds(blocks, ink);
  if (!bounds) return MIN_SURFACE;
  return {
    width: Math.max(MIN_SURFACE.width, Math.ceil(bounds.x1 + SURFACE_MARGIN)),
    height: Math.max(MIN_SURFACE.height, Math.ceil(bounds.y1 + SURFACE_MARGIN)),
  };
}

export function nextBlockPosition(blocks: BlockLayout[]): Point {
  if (blocks.length === 0) return FIRST_BLOCK;
  return {
    x: Math.max(...blocks.map(({ box }) => box.x + box.width)) + BLOCK_GAP,
    y: Math.min(...blocks.map(({ box }) => box.y)),
  };
}

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

function pagesInView(blocks: BlockLayout[], view: Box): (PageRef & { box: Box; area: number })[] {
  return blocks
    .filter(({ box }) => overlap(box, view) > 0)
    .flatMap(({ docId, pages }) =>
      pages.map((box, i) => ({ docId, page: i + 1, box, area: overlap(box, view) })),
    )
    .filter(({ area }) => area > 0);
}

/** Pages to draw, nearest the centre of the view first. */
export function visiblePages(blocks: BlockLayout[], view: Box): PageRef[] {
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  const distance = (b: Box) => Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
  return pagesInView(blocks, view)
    .sort((a, b) => distance(a.box) - distance(b.box))
    .slice(0, MAX_RENDERED_PAGES)
    .map(({ docId, page }) => ({ docId, page }));
}

/** The page taking up most of the view; side by side PDFs often tie, and then `current` wins. */
export function mainPage(blocks: BlockLayout[], view: Box, current?: string): PageRef | null {
  let best: { ref: PageRef; score: number } | null = null;
  for (const { docId, page, area } of pagesInView(blocks, view)) {
    const score = docId === current ? area * 1.02 : area;
    if (!best || score > best.score) best = { ref: { docId, page }, score };
  }
  return best && best.ref;
}

/** Scroll offset that keeps the point `pointer` px into the view where it is while zooming. */
export function anchoredScroll(scroll: number, pointer: number, from: number, to: number): number {
  return ((scroll + pointer) * to) / from - pointer;
}

/** Zoom level and top left point that bring everything into view. */
export function fitAll(blocks: BlockLayout[], ink: Point[], viewport: Size): Point & { scale: number } {
  const bounds = contentBounds(blocks, ink);
  if (!bounds) return { scale: 1, x: 0, y: 0 };
  const width = bounds.x1 - bounds.x0 + FIT_PADDING * 2;
  const height = bounds.y1 - bounds.y0 + FIT_PADDING * 2;
  const scale = clampScale(Math.min(viewport.width / width, viewport.height / height));
  return {
    scale,
    x: Math.max(0, bounds.x0 - Math.max(FIT_PADDING, (viewport.width / scale - (bounds.x1 - bounds.x0)) / 2)),
    y: Math.max(0, bounds.y0 - FIT_PADDING),
  };
}
