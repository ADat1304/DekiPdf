import type { InkPoint } from '../../../types/erd';

interface Size {
  width: number;
  height: number;
}

/** Cuts and leftovers shorter than this (px) are noise, not something the user can see. */
const MIN_LENGTH_PX = 1;

function distanceToSegment(px: number, py: number, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq)) : 0;
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
}

/**
 * Part of segment p-q within `radius` of the eraser path from-to, as [start, end] in 0..1.
 * Distance to a segment is convex along a line, so that part is one interval: find the closest
 * point, then bisect for both ends.
 */
function coveredRange(
  p: InkPoint,
  q: InkPoint,
  from: InkPoint,
  to: InkPoint,
  radius: number,
): [number, number] | null {
  if (
    Math.max(p.x, q.x) < Math.min(from.x, to.x) - radius ||
    Math.min(p.x, q.x) > Math.max(from.x, to.x) + radius ||
    Math.max(p.y, q.y) < Math.min(from.y, to.y) - radius ||
    Math.min(p.y, q.y) > Math.max(from.y, to.y) + radius
  ) {
    return null;
  }
  const distance = (t: number) =>
    distanceToSegment(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, from, to);

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const a = lo + (hi - lo) / 3;
    const b = hi - (hi - lo) / 3;
    if (distance(a) <= distance(b)) hi = b;
    else lo = a;
  }
  const closest = (lo + hi) / 2;
  if (distance(closest) > radius) return null;

  const edge = (outside: number) => {
    if (distance(outside) <= radius) return outside;
    let inT = closest;
    let outT = outside;
    for (let i = 0; i < 30; i += 1) {
      const mid = (inT + outT) / 2;
      if (distance(mid) <= radius) inT = mid;
      else outT = mid;
    }
    return outT;
  };
  return [edge(0), edge(1)];
}

/**
 * Remove the part of a stroke swept by a round eraser moving from-to.
 * Points are normalized 0..1; radius is in px of `size` and must include half the stroke width.
 * Returns the remaining pieces, or null when the eraser did not touch the stroke.
 */
export function erasePoints(
  points: InkPoint[],
  from: InkPoint,
  to: InkPoint,
  radius: number,
  size: Size,
  digits = 4,
): InkPoint[][] | null {
  const toPx = (p: InkPoint) => ({ x: p.x * size.width, y: p.y * size.height });
  const a = toPx(from);
  const b = toPx(to);
  const px = points.map(toPx);

  if (px.length === 1) return distanceToSegment(px[0].x, px[0].y, a, b) <= radius ? [] : null;

  const pieces: InkPoint[][] = [];
  let piece: InkPoint[] = [points[0]];
  let pieceLength = 0;
  let removed = 0;

  const closePiece = () => {
    if (piece.length > 1 && pieceLength >= MIN_LENGTH_PX) pieces.push(piece);
    piece = [];
    pieceLength = 0;
  };

  for (let i = 1; i < px.length; i += 1) {
    const p = px[i - 1];
    const q = px[i];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const range = coveredRange(p, q, a, b, radius);
    if (!range) {
      piece.push(points[i]);
      pieceLength += length;
      continue;
    }
    const pointAt = (t: number): InkPoint => ({
      x: +(points[i - 1].x + (points[i].x - points[i - 1].x) * t).toFixed(digits),
      y: +(points[i - 1].y + (points[i].y - points[i - 1].y) * t).toFixed(digits),
    });
    const [start, end] = range;
    removed += (end - start) * length;
    if (start > 0) {
      piece.push(pointAt(start));
      pieceLength += start * length;
    }
    closePiece();
    if (end < 1) {
      piece = [pointAt(end), points[i]];
      pieceLength = (1 - end) * length;
    }
  }
  closePiece();

  const total = px.slice(1).reduce((sum, q, i) => sum + Math.hypot(q.x - px[i].x, q.y - px[i].y), 0);
  return removed >= Math.min(MIN_LENGTH_PX, total) && (removed > 0 || pieces.length === 0) ? pieces : null;
}
