import type { InkPoint, InkStroke } from '../../../types/erd';
import { MIN_FONT_SIZE } from './textSize.ts';

/** All values are normalized 0..1 of the page or board. `digits` is how many decimals to keep. */
export interface InkBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Scale by k around (ox, oy), then move by (dx, dy). */
export interface InkTransform {
  ox: number;
  oy: number;
  k: number;
  dx: number;
  dy: number;
}

const MAX_STROKE_WIDTH = 80; // server limit
const MIN_STROKE_WIDTH = 0.3;

const round = (n: number, digits: number) => +n.toFixed(digits);
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** The closed outline of a rectangle stroke, whose points are two opposite corners. */
export function rectangleOutline(stroke: InkStroke): InkPoint[] {
  const a = stroke.points_json[0];
  const b = stroke.points_json[stroke.points_json.length - 1];
  return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
}

function isInside(p: InkPoint, polygon: InkPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** True when at least half of the path, by length, is inside the lasso; checked every `step`. */
export function isInLasso(path: InkPoint[], lasso: InkPoint[], step = 0.01): boolean {
  if (path.length === 1) return isInside(path[0], lasso);
  let total = 0;
  let inside = 0;
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(length / step));
    for (let s = 0; s < steps; s += 1) {
      const t = (s + 0.5) / steps;
      if (isInside({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, lasso)) {
        inside += length / steps;
      }
    }
    total += length;
  }
  return total > 0 ? inside >= total / 2 : isInside(path[0], lasso);
}

/** Box around a drawn stroke, line width included. */
export function strokeBox(
  stroke: InkStroke,
  size: { width: number; height: number },
  lineWidthPx: number,
  digits = 4,
): InkBox {
  const xs = stroke.points_json.map((p) => p.x);
  const ys = stroke.points_json.map((p) => p.y);
  const padX = lineWidthPx / 2 / size.width;
  const padY = lineWidthPx / 2 / size.height;
  return {
    x0: clamp(round(Math.min(...xs) - padX, digits), 0, 1),
    y0: clamp(round(Math.min(...ys) - padY, digits), 0, 1),
    x1: clamp(round(Math.max(...xs) + padX, digits), 0, 1),
    y1: clamp(round(Math.max(...ys) + padY, digits), 0, 1),
  };
}

export function unionBox(boxes: InkBox[]): InkBox | null {
  if (boxes.length === 0) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

export function clampMove(box: InkBox, dx: number, dy: number, digits = 4): { dx: number; dy: number } {
  return {
    dx: round(clamp(dx, -box.x0, 1 - box.x1), digits),
    dy: round(clamp(dy, -box.y0, 1 - box.y1), digits),
  };
}

/** Limit a scale around `anchor` (a corner of the box) so the box stays on the page. */
export function clampScale(box: InkBox, anchor: InkPoint, k: number, minK: number): number {
  const roomX = anchor.x === box.x0 ? 1 - box.x0 : box.x1;
  const roomY = anchor.y === box.y0 ? 1 - box.y0 : box.y1;
  const maxK = Math.min(
    roomX / Math.max(1e-6, box.x1 - box.x0),
    roomY / Math.max(1e-6, box.y1 - box.y0),
  );
  return Math.min(Math.max(k, minK), maxK);
}

export function transformBox(box: InkBox, t: InkTransform): InkBox {
  return {
    x0: t.ox + (box.x0 - t.ox) * t.k + t.dx,
    y0: t.oy + (box.y0 - t.oy) * t.k + t.dy,
    x1: t.ox + (box.x1 - t.ox) * t.k + t.dx,
    y1: t.oy + (box.y1 - t.oy) * t.k + t.dy,
  };
}

export function transformStroke(stroke: InkStroke, t: InkTransform, digits = 4): InkStroke {
  const minWidth = stroke.tool === 'typewriter' ? MIN_FONT_SIZE : MIN_STROKE_WIDTH;
  return {
    ...stroke,
    stroke_width:
      t.k === 1
        ? stroke.stroke_width
        : +clamp(stroke.stroke_width * t.k, minWidth, MAX_STROKE_WIDTH).toFixed(2),
    points_json: stroke.points_json.map((p) => ({
      x: clamp(round(t.ox + (p.x - t.ox) * t.k + t.dx, digits), 0, 1),
      y: clamp(round(t.oy + (p.y - t.oy) * t.k + t.dy, digits), 0, 1),
    })),
  };
}
