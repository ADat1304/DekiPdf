import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, GripVertical, Minus, Plus, Trash2 } from 'lucide-react';
import type { ActiveDrawTool, InkPoint, InkStroke, NormalizedRect } from '../../../types/erd';
import { newStrokeId, type CreateInkPayload, type InkStrokePatch } from '../hooks/useInkHistory';
import { erasePoints } from '../ink/eraseStroke';
import type { InputGate } from '../ink/inputGate';
import {
  clampMove,
  clampScale,
  isInLasso,
  rectangleOutline,
  strokeBox,
  transformBox,
  transformStroke,
  unionBox,
  type InkBox,
  type InkTransform,
} from '../ink/selection';
import { clampFontSize, DEFAULT_FONT_SIZE } from '../ink/textSize';

interface Size {
  width: number;
  height: number;
}

/** What every ink layer on screen shares: the tool, its settings, and where edits go. */
export interface InkTools {
  scale: number;
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  /** Null: as large as the text of the page. */
  typewriterFontSize: number | null;
  onChangeTypewriterFontSize: (size: number) => void;
  inputGate: InputGate;
  selectedInkIds: string[];
  onSelectInk: (surfaceId: string, pageNumber: number, ids: string[]) => void;
  onCreateInkStroke: (payload: CreateInkPayload) => Promise<void>;
  onUpdateInkStroke: (strokeId: string, patch: InkStrokePatch) => Promise<void>;
  onChangeInkStrokes: (removed: InkStroke[], added: InkStroke[]) => void;
}

interface InkLayerProps extends InkTools {
  /** Document id, or board id for the empty space. */
  surfaceId: string;
  pageNumber: number;
  /** Length in px of 1.0 on each axis. */
  unit: Size;
  /** Size in px of the area that can be drawn on. */
  size: Size;
  /** Px per point of line width and font size. */
  strokeScale: number;
  /** Decimals kept in saved points. */
  digits: number;
  strokes: InkStroke[];
  /** Size of the text already there, in the same unit as line widths. */
  getTextSize?: () => number;
  onPlaceNote: (point: InkPoint, clientX: number, clientY: number) => void;
  /** A box was drawn around something to ask the AI about. */
  onAskRegion: (rect: NormalizedRect) => void;
}

function buildSmoothSvgPath(points: InkPoint[], width: number, height: number): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const x = points[0].x * width;
    const y = points[0].y * height;
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.1).toFixed(1)} ${(y + 0.1).toFixed(1)}`;
  }
  const p0 = { x: points[0].x * width, y: points[0].y * height };
  let d = `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const curr = { x: points[i].x * width, y: points[i].y * height };
    const next = { x: points[i + 1].x * width, y: points[i + 1].y * height };
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    d += ` Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}, ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = {
    x: points[points.length - 1].x * width,
    y: points[points.length - 1].y * height,
  };
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

interface InkShapeProps {
  stroke: InkStroke;
  width: number;
  height: number;
  lineWidth: number;
}

/** Memoized: a board can hold thousands of strokes, and drawing one must not redraw the others. */
const InkShape = React.memo(({ stroke, width, height, lineWidth }: InkShapeProps) => {
  if (stroke.tool === 'rectangle' && stroke.points_json.length >= 2) {
    const p1 = stroke.points_json[0];
    const p2 = stroke.points_json[stroke.points_json.length - 1];
    return (
      <rect
        x={Math.min(p1.x, p2.x) * width}
        y={Math.min(p1.y, p2.y) * height}
        width={Math.abs(p2.x - p1.x) * width}
        height={Math.abs(p2.y - p1.y) * height}
        fill={stroke.color}
        fillOpacity={0.08}
        stroke={stroke.color}
        strokeWidth={lineWidth}
        strokeOpacity={stroke.opacity}
        rx={2}
      />
    );
  }
  const d = buildSmoothSvgPath(stroke.points_json, width, height);
  if (!d) return null;
  return (
    <path
      d={d}
      fill="none"
      stroke={stroke.color}
      strokeWidth={lineWidth}
      strokeOpacity={stroke.opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
});

/** useState plus a ref that is up to date before the next render. */
function useLatestState<T>(initial: T) {
  const [state, setState] = useState(initial);
  const ref = useRef(initial);
  const set = useCallback((next: T) => {
    ref.current = next;
    setState(next);
  }, []);
  return [state, set, ref] as const;
}

/** Drawing, erasing, selecting and typing on one surface: a PDF page or the empty space of a board. */
export const InkLayer: React.FC<InkLayerProps> = ({
  surfaceId,
  pageNumber,
  unit,
  size,
  strokeScale,
  digits,
  scale,
  strokes,
  activeTool,
  drawColor,
  strokeWidth,
  typewriterFontSize,
  onChangeTypewriterFontSize,
  inputGate,
  selectedInkIds,
  onSelectInk,
  onCreateInkStroke,
  onUpdateInkStroke,
  onChangeInkStrokes,
  getTextSize,
  onPlaceNote,
  onAskRegion,
}) => {
  const inputRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);

  const round = (n: number) => +n.toFixed(digits);
  // Margins and text widths are fractions of a normal page, whatever the surface measures
  const refWidth = 600 * strokeScale;
  const fx = (fraction: number) => (fraction * refWidth) / unit.width;
  const fy = (fraction: number) => (fraction * refWidth) / unit.height;
  const maxX = size.width / unit.width;
  const maxY = size.height / unit.height;
  const newTextWidth = round(fx(Math.min(0.35, Math.max(0.14, 92 / Math.max(240, refWidth)))));

  const activePointerRef = useRef<number | null>(null);
  // Strokes touched by the current eraser drag, with what is left of each
  const [erased, setErased] = useState<Map<string, InkStroke[]> | null>(null);
  const erasedRef = useRef<Map<string, InkStroke[]>>(new Map());
  const lastErasePointRef = useRef<InkPoint | null>(null);
  const eraserRingRef = useRef<SVGCircleElement | null>(null);
  const [selectionBox, setSelectionBox] = useState<InkBox | null>(null);
  const [selectionTransform, setSelectionTransform, selectionTransformRef] =
    useLatestState<InkTransform | null>(null);
  // Drag of the selection: `corner` is the grabbed corner when resizing, null when moving
  const selectionDragRef = useRef<{ start: InkPoint; box: InkBox; corner: InkPoint | null } | null>(null);
  // A finger tap that places a note or text, run on release so scrolling and pinching do not trigger it
  const pendingPlaceRef = useRef<(() => void) | null>(null);
  // Drafts are read on release, when the last move may not have rendered yet, so a ref holds the latest
  const [draftPoints, setDraftPoints, draftPointsRef] = useLatestState<InkPoint[]>([]);
  const [draftRect, setDraftRect, draftRectRef] = useLatestState<{ start: InkPoint; end: InkPoint } | null>(null);

  const [typewriterDraft, setTypewriterDraft] = useState<{
    point: InkPoint;
    widthNorm: number;
    isManualWidth: boolean;
    fontSize: number;
    /** For new text: the size it started with. */
    initialFontSize?: number;
    color: string;
    text: string;
    editingStrokeId?: string;
    editingStroke?: InkStroke;
  } | null>(null);

  const [draggingTwItem, setDraggingTwItem] = useState<{
    strokeId: string;
    point: InkPoint;
    widthNorm: number | null;
  } | null>(null);

  const editorBoxRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const sizerRef = useRef<HTMLDivElement | null>(null);
  const typewriterDraftRef = useRef(typewriterDraft);
  typewriterDraftRef.current = typewriterDraft;

  const twBoxActionRef = useRef<
    | {
      mode: 'move' | 'resize-e' | 'resize-se';
      startClientX: number;
      startClientY: number;
      startPoint: InkPoint;
      startWidthNorm: number;
      startFontSize: number;
    }
    | null
  >(null);

  const savedItemDragRef = useRef<{
    stroke: InkStroke;
    startClientX: number;
    startClientY: number;
    startAnchor: InkPoint;
    widthNorm: number | null;
    moved: boolean;
  } | null>(null);

  const getNormalizedPoint = (e: React.PointerEvent): InkPoint | null => {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: round(x * maxX), y: round(y * maxY) };
  };

  const handleInkPointerDown = (e: React.PointerEvent<Element>) => {
    if (activeTool === 'select') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (activeTool === 'note' || activeTool === 'typewriter') {
      e.stopPropagation();
      if (e.pointerType !== 'touch') {
        placeAt(pt, e.clientX, e.clientY);
        return;
      }
      const { clientX, clientY } = e;
      pendingPlaceRef.current = () => placeAt(pt, clientX, clientY);
      inputGate.begin(e.pointerId, 'touch', () => {
        pendingPlaceRef.current = null;
      });
      return;
    }

    if (activePointerRef.current !== null || !inputGate.canDraw(e.pointerType)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerRef.current = e.pointerId;
    inputGate.begin(e.pointerId, e.pointerType, discardDraft);

    if (activeTool === 'pencil' || activeTool === 'highlighter') {
      setDraftPoints([pt]);
    } else if (activeTool === 'rectangle' || activeTool === 'ask') {
      setDraftRect({ start: pt, end: pt });
    } else if (activeTool === 'eraser') {
      erasedRef.current = new Map();
      lastErasePointRef.current = pt;
      moveEraserRing(pt);
      eraseTo(pt);
    } else if (activeTool === 'lasso') {
      const drag = grabSelection(pt, e.pointerType === 'mouse' ? 12 : 24);
      selectionDragRef.current = drag;
      if (!drag) {
        setDraftPoints([pt]);
        onSelectInk(surfaceId, pageNumber, []);
      }
    }
  };

  const placeAt = (pt: InkPoint, clientX: number, clientY: number) => {
    if (activeTool === 'note') {
      onPlaceNote(pt, clientX, clientY);
      return;
    }

    if (activeTool === 'typewriter') {
      if (typewriterDraftRef.current) {
        void commitTypewriterDraft();
        return;
      }
      const clampedX = Math.min(pt.x, Math.max(fx(0.01), maxX - fx(0.02) - newTextWidth));
      const fontSize = typewriterFontSize ?? getTextSize?.() ?? DEFAULT_FONT_SIZE;
      setTypewriterDraft({
        point: { x: round(clampedX), y: pt.y },
        widthNorm: newTextWidth,
        isManualWidth: false,
        fontSize,
        initialFontSize: fontSize,
        color: drawColor,
        text: '',
      });
    }
  };

  const discardDraft = () => {
    activePointerRef.current = null;
    setDraftPoints([]);
    setDraftRect(null);
    setErased(null);
    setSelectionTransform(null);
    selectionDragRef.current = null;
    moveEraserRing(null);
  };

  // A shortcut can switch tools in the middle of a stroke
  useEffect(() => discardDraft, [activeTool]);

  const eraserRadius = Math.max(6, strokeWidth * 3 * scale);

  const moveEraserRing = (pt: InkPoint | null) => {
    const ring = eraserRingRef.current;
    if (!ring) return;
    ring.style.display = pt ? '' : 'none';
    if (!pt) return;
    ring.setAttribute('cx', String(pt.x * unit.width));
    ring.setAttribute('cy', String(pt.y * unit.height));
  };

  const eraseTo = (pt: InkPoint) => {
    const from = lastErasePointRef.current ?? pt;
    lastErasePointRef.current = pt;
    const next = new Map(erasedRef.current);
    let changed = false;

    for (const stroke of strokes) {
      if (stroke.tool === 'typewriter') continue;
      const radius = eraserRadius + Math.max(1, stroke.stroke_width * strokeScale) / 2;

      if (stroke.tool === 'rectangle') {
        // A box is one object: touching its border removes all of it
        if (!next.has(stroke.id) && erasePoints(rectangleOutline(stroke), from, pt, radius, unit, digits)) {
          next.set(stroke.id, []);
          changed = true;
        }
        continue;
      }

      let touched = false;
      const left = (next.get(stroke.id) ?? [stroke]).flatMap((piece) => {
        const pieces = erasePoints(piece.points_json, from, pt, radius, unit, digits);
        if (!pieces) return [piece];
        touched = true;
        return pieces.map((points_json) => ({ ...stroke, id: newStrokeId(), points_json }));
      });
      if (touched) {
        next.set(stroke.id, left);
        changed = true;
      }
    }

    if (!changed) return;
    erasedRef.current = next;
    setErased(next);
  };

  /** Text is laid out by the browser, so its box is measured; everything else comes from its points. */
  const inkBox = (stroke: InkStroke): InkBox | null => {
    if (stroke.tool !== 'typewriter') {
      return strokeBox(stroke, unit, Math.max(1, stroke.stroke_width * strokeScale), digits);
    }
    const el = viewRef.current?.querySelector<HTMLElement>(`[data-ink-id="${stroke.id}"]`);
    if (!el) return null;
    return {
      x0: el.offsetLeft / unit.width,
      y0: el.offsetTop / unit.height,
      x1: Math.min(maxX, (el.offsetLeft + el.offsetWidth) / unit.width),
      y1: Math.min(maxY, (el.offsetTop + el.offsetHeight) / unit.height),
    };
  };

  const inkOutline = (stroke: InkStroke): InkPoint[] => {
    if (stroke.tool === 'rectangle') return rectangleOutline(stroke);
    if (stroke.tool !== 'typewriter') return stroke.points_json;
    const box = inkBox(stroke);
    if (!box) return [];
    const y = (box.y0 + box.y1) / 2;
    return [{ x: box.x0, y }, { x: box.x1, y }];
  };

  useLayoutEffect(() => {
    const selected = strokes.filter((s) => selectedInkIds.includes(s.id));
    setSelectionBox(unionBox(selected.map(inkBox).filter((b): b is InkBox => b !== null)));
    // inkBox only depends on the values below
  }, [strokes, selectedInkIds, unit.width, unit.height, strokeScale]);

  const pxDistance = (a: InkPoint, b: InkPoint) =>
    Math.hypot((a.x - b.x) * unit.width, (a.y - b.y) * unit.height);

  const grabSelection = (pt: InkPoint, reach: number) => {
    const box = selectionBox;
    if (!box) return null;
    const center = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
    const corner = [box.x0, box.x1]
      .flatMap((x) => [box.y0, box.y1].map((y) => ({ x, y })))
      .find((c) => pxDistance(c, pt) <= reach && pxDistance(c, pt) < pxDistance(center, pt));
    if (corner) return { start: pt, box, corner };
    const inside = pt.x >= box.x0 && pt.x <= box.x1 && pt.y >= box.y0 && pt.y <= box.y1;
    return inside || pxDistance(center, pt) <= reach ? { start: pt, box, corner: null } : null;
  };

  const dragSelection = (pt: InkPoint) => {
    const drag = selectionDragRef.current;
    if (!drag) return;
    const { start, box, corner } = drag;
    if (!corner) {
      const move = clampMove(box, pt.x - start.x, pt.y - start.y, digits);
      setSelectionTransform({ ox: 0, oy: 0, k: 1, ...move });
      return;
    }
    const anchor = {
      x: corner.x === box.x0 ? box.x1 : box.x0,
      y: corner.y === box.y0 ? box.y1 : box.y0,
    };
    // Follow the pointer along the diagonal, so dragging past the anchor shrinks instead of flipping
    const diagX = (corner.x - anchor.x) * unit.width;
    const diagY = (corner.y - anchor.y) * unit.height;
    const diagSq = Math.max(1, diagX * diagX + diagY * diagY);
    const moveX = (pt.x - start.x) * unit.width;
    const moveY = (pt.y - start.y) * unit.height;
    const k = 1 + (moveX * diagX + moveY * diagY) / diagSq;
    const minK = Math.min(1, 16 / Math.sqrt(diagSq));
    setSelectionTransform({
      ox: anchor.x,
      oy: anchor.y,
      k: clampScale(box, anchor, k, minK),
      dx: 0,
      dy: 0,
    });
  };

  const finishLasso = () => {
    const points = draftPointsRef.current;
    setDraftPoints([]);
    const start = points[0];
    if (!start) return;
    if (points.every((p) => pxDistance(p, start) < 6)) {
      // A tap picks the topmost object under it
      const hit = [...strokes].reverse().find((s) => {
        const outline = inkOutline(s);
        const box = s.tool === 'typewriter' ? inkBox(s) : null;
        const reach = 10 + (box ? ((box.y1 - box.y0) * unit.height) / 2 : (s.stroke_width * strokeScale) / 2);
        return outline.length > 0 && erasePoints(outline, start, start, reach, unit, digits) !== null;
      });
      onSelectInk(surfaceId, pageNumber, hit ? [hit.id] : []);
      return;
    }
    onSelectInk(
      surfaceId,
      pageNumber,
      strokes
        .filter((s) => {
          const outline = inkOutline(s);
          return outline.length > 0 && isInLasso(outline, points, (6 * strokeScale) / unit.width);
        })
        .map((s) => s.id),
    );
  };

  const handleInkPointerMove = (e: React.PointerEvent<Element>) => {
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    if (activeTool === 'eraser' && e.pointerType !== 'touch') moveEraserRing(pt);
    if (activePointerRef.current !== e.pointerId) return;

    if (activeTool === 'eraser') {
      moveEraserRing(pt);
      eraseTo(pt);
    } else if (activeTool === 'lasso') {
      if (selectionDragRef.current) dragSelection(pt);
      else setDraftPoints([...draftPointsRef.current, pt]);
    } else if (activeTool === 'pencil' || activeTool === 'highlighter') {
      const prev = draftPointsRef.current;
      const last = prev[prev.length - 1];
      if (last && pxDistance(pt, last) < 1.7 * strokeScale) return;
      setDraftPoints([...prev, pt]);
    } else if (activeTool === 'rectangle' || activeTool === 'ask') {
      if (draftRectRef.current) setDraftRect({ ...draftRectRef.current, end: pt });
    }
  };

  const handleInkPointerUp = async (e: React.PointerEvent<Element>) => {
    const place = pendingPlaceRef.current;
    if (place && e.pointerType === 'touch') {
      pendingPlaceRef.current = null;
      inputGate.end(e.pointerId);
      if (e.type === 'pointerup') place();
      return;
    }
    if (activePointerRef.current !== e.pointerId) return;
    activePointerRef.current = null;
    inputGate.end(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }
    // The system cancels a touch when it turns out to be a palm
    if (e.type === 'pointercancel' && e.pointerType === 'touch') {
      discardDraft();
      return;
    }

    if (activeTool === 'eraser') {
      if (e.pointerType === 'touch') moveEraserRing(null);
      const touched = erasedRef.current;
      setErased(null);
      if (touched.size > 0) {
        onChangeInkStrokes(
          strokes.filter((s) => touched.has(s.id)),
          [...touched.values()].flat(),
        );
      }
    } else if (activeTool === 'lasso') {
      if (!selectionDragRef.current) {
        finishLasso();
        return;
      }
      selectionDragRef.current = null;
      const transform = selectionTransformRef.current;
      setSelectionTransform(null);
      if (transform && (transform.k !== 1 || transform.dx !== 0 || transform.dy !== 0)) {
        const selected = strokes.filter((s) => selectedInkIds.includes(s.id));
        onChangeInkStrokes(selected, selected.map((s) => transformStroke(s, transform, digits)));
      }
    } else if (activeTool === 'pencil' || activeTool === 'highlighter') {
      const pts = draftPointsRef.current;
      setDraftPoints([]);
      if (pts.length > 0) {
        await onCreateInkStroke({
          document_id: surfaceId,
          page_number: pageNumber,
          tool: activeTool,
          color: drawColor,
          stroke_width: activeTool === 'highlighter' ? Math.max(12, strokeWidth * 4) : strokeWidth,
          opacity: activeTool === 'highlighter' ? 0.35 : 1.0,
          points_json: pts,
        });
      }
    } else if (activeTool === 'rectangle') {
      const rect = draftRectRef.current;
      setDraftRect(null);
      if (
        rect &&
        (Math.abs(rect.end.x - rect.start.x) > fx(0.006) ||
          Math.abs(rect.end.y - rect.start.y) > fy(0.006))
      ) {
        await onCreateInkStroke({
          document_id: surfaceId,
          page_number: pageNumber,
          tool: 'rectangle',
          color: '#1c1917',
          stroke_width: strokeWidth,
          opacity: 1.0,
          points_json: [rect.start, rect.end],
        });
      }
    } else if (activeTool === 'ask') {
      const rect = draftRectRef.current;
      setDraftRect(null);
      if (!rect) return;
      const width = Math.abs(rect.end.x - rect.start.x);
      const height = Math.abs(rect.end.y - rect.start.y);
      // A tap or a slip of the hand must not cost a question
      if (width < fx(0.02) || height < fy(0.02)) return;
      onAskRegion({
        x: Math.min(rect.start.x, rect.end.x),
        y: Math.min(rect.start.y, rect.end.y),
        width,
        height,
      });
    }
  };

  const commitTypewriterDraft = useCallback(async () => {
    const draft = typewriterDraftRef.current;
    if (!draft) return;
    const trimmed = draft.text.trim();
    const editingId = draft.editingStrokeId;
    const editingStroke = draft.editingStroke;
    const pt = draft.point;
    const rightEdgeX = round(Math.min(maxX - fx(0.01), pt.x + draft.widthNorm));
    const pointsPayload: InkPoint[] = draft.isManualWidth
      ? [pt, { x: rightEdgeX, y: pt.y }]
      : [pt];
    setTypewriterDraft(null);

    if (editingId) {
      if (!trimmed) {
        if (editingStroke) onChangeInkStrokes([editingStroke], []);
      } else {
        await onUpdateInkStroke(editingId, {
          text_content: trimmed,
          stroke_width: draft.fontSize,
          color: draft.color,
          points_json: pointsPayload,
        });
      }
      return;
    }

    if (!trimmed) return;
    // A size that was corrected is the one wanted for the next text too
    if (draft.fontSize !== draft.initialFontSize) onChangeTypewriterFontSize(draft.fontSize);
    await onCreateInkStroke({
      document_id: surfaceId,
      page_number: pageNumber,
      tool: 'typewriter',
      color: draft.color,
      stroke_width: draft.fontSize,
      opacity: 1.0,
      points_json: pointsPayload,
      text_content: trimmed,
    });
  }, [digits, maxX, onChangeInkStrokes, onChangeTypewriterFontSize, onCreateInkStroke, onUpdateInkStroke, pageNumber, refWidth, surfaceId, unit.width]);

  // A page is taken away when it scrolls far out of view; what was typed on it must not be lost
  const commitRef = useRef(commitTypewriterDraft);
  commitRef.current = commitTypewriterDraft;
  useEffect(() => () => void commitRef.current(), []);
  // Nor when the tab is reloaded, closed, or dropped by a tablet while another app is open
  useEffect(() => {
    const commit = () => void commitRef.current();
    const onHide = () => document.visibilityState === 'hidden' && commit();
    // Capture: runs before the board asks whether something is still being saved
    window.addEventListener('beforeunload', commit, true);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', commit, true);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  const isTypewriterOpen = Boolean(typewriterDraft);

  // Focus blinking cursor immediately when opening inline typewriter
  useEffect(() => {
    if (!isTypewriterOpen) return;
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    const len = ta.value.length;
    ta.setSelectionRange(len, len);
  }, [isTypewriterOpen]);

  // Auto-fit box width to typed characters (unless manually resized) and auto-grow height
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;

    const draft = typewriterDraftRef.current;
    if (draft && !draft.isManualWidth && sizerRef.current && unit.width > 0) {
      const measuredPx = sizerRef.current.offsetWidth;
      const minWidthPx = Math.min(88, refWidth * 0.42);
      const maxWidthPx = Math.max(
        minWidthPx,
        Math.min(refWidth * 0.99, (maxX - fx(0.01) - draft.point.x) * unit.width),
      );
      const targetPx = Math.max(minWidthPx, Math.min(maxWidthPx, measuredPx + 14));
      const targetNorm = round(targetPx / unit.width);
      if (Math.abs(targetNorm - draft.widthNorm) > fx(0.002)) {
        if (editorBoxRef.current) {
          editorBoxRef.current.style.width = `${targetNorm * unit.width}px`;
        }
        setTypewriterDraft((prev) =>
          prev && !prev.isManualWidth ? { ...prev, widthNorm: targetNorm } : prev,
        );
      }
    }

    ta.style.height = 'auto';
    ta.style.height = `${Math.max(24, ta.scrollHeight)}px`;
  }, [
    typewriterDraft?.text,
    typewriterDraft?.widthNorm,
    typewriterDraft?.isManualWidth,
    typewriterDraft?.point.x,
    typewriterDraft?.fontSize,
    unit.width,
    refWidth,
  ]);

  // Commit automatically when clicking/tapping outside the active typewriter box
  useEffect(() => {
    if (!isTypewriterOpen) return;
    const onDocPointerDown = (ev: PointerEvent) => {
      const box = editorBoxRef.current;
      const target = ev.target as Node | null;
      if (box && target && box.contains(target)) return;
      void commitTypewriterDraft();
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, [commitTypewriterDraft, isTypewriterOpen]);

  // Update active draft color if user picks a new color while typing
  useEffect(() => {
    setTypewriterDraft((prev) => (prev ? { ...prev, color: drawColor } : null));
  }, [drawColor]);

  const startTwBoxAction = (
    mode: 'move' | 'resize-e' | 'resize-se',
    e: React.PointerEvent<HTMLElement>,
  ) => {
    if (!typewriterDraft) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    twBoxActionRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPoint: typewriterDraft.point,
      startWidthNorm: typewriterDraft.widthNorm,
      startFontSize: typewriterDraft.fontSize,
    };
  };

  const moveTwBoxAction = (e: React.PointerEvent<HTMLElement>) => {
    const action = twBoxActionRef.current;
    if (!action) return;

    const dxNorm = (e.clientX - action.startClientX) / unit.width;
    const dyNorm = (e.clientY - action.startClientY) / unit.height;

    if (action.mode === 'move') {
      const nextX = Math.max(
        fx(0.01),
        Math.min(maxX - fx(0.01) - action.startWidthNorm, action.startPoint.x + dxNorm),
      );
      const nextY = Math.max(fy(0.01), Math.min(maxY - fy(0.06), action.startPoint.y + dyNorm));
      setTypewriterDraft((prev) =>
        prev ? { ...prev, point: { x: round(nextX), y: round(nextY) } } : null,
      );
    } else if (action.mode === 'resize-e') {
      const maxW = Math.max(fx(0.1), maxX - fx(0.01) - action.startPoint.x);
      const nextW = Math.max(fx(0.1), Math.min(maxW, action.startWidthNorm + dxNorm));
      setTypewriterDraft((prev) =>
        prev ? { ...prev, widthNorm: round(nextW), isManualWidth: true } : null,
      );
    } else if (action.mode === 'resize-se') {
      const maxW = Math.max(fx(0.1), maxX - fx(0.01) - action.startPoint.x);
      const nextW = Math.max(fx(0.1), Math.min(maxW, action.startWidthNorm + dxNorm));
      const scaleRatio = Math.max(0.55, Math.min(2.6, nextW / Math.max(fx(0.08), action.startWidthNorm)));
      const nextFont = clampFontSize(action.startFontSize * scaleRatio);
      setTypewriterDraft((prev) =>
        prev
          ? {
            ...prev,
            fontSize: nextFont,
            widthNorm: prev.isManualWidth ? round(nextW) : prev.widthNorm,
          }
          : null,
      );
    }
  };

  const endTwBoxAction = (e: React.PointerEvent<HTMLElement>) => {
    if (!twBoxActionRef.current) return;
    twBoxActionRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleSavedTwPointerDown = (item: InkStroke, e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activeTool === 'eraser') {
      if (inputGate.canDraw(e.pointerType)) onChangeInkStrokes([item], []);
      return;
    }
    if (activeTool !== 'typewriter') return;
    const anchor = item.points_json[0];
    if (!anchor) return;
    const second = item.points_json[1];
    const widthNorm = second && second.x > anchor.x + fx(0.04) ? second.x - anchor.x : null;
    e.currentTarget.setPointerCapture(e.pointerId);
    savedItemDragRef.current = {
      stroke: item,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startAnchor: anchor,
      widthNorm,
      moved: false,
    };
  };

  const handleSavedTwPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = savedItemDragRef.current;
    if (!drag) return;
    const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
    if (!drag.moved && dist < 4) return;
    drag.moved = true;

    const dxNorm = (e.clientX - drag.startClientX) / unit.width;
    const dyNorm = (e.clientY - drag.startClientY) / unit.height;
    const limitX = drag.widthNorm ? Math.max(fx(0.01), maxX - fx(0.01) - drag.widthNorm) : maxX - fx(0.08);
    const nextX = round(Math.max(fx(0.01), Math.min(limitX, drag.startAnchor.x + dxNorm)));
    const nextY = round(Math.max(fy(0.01), Math.min(maxY - fy(0.06), drag.startAnchor.y + dyNorm)));

    setDraggingTwItem({
      strokeId: drag.stroke.id,
      point: { x: nextX, y: nextY },
      widthNorm: drag.widthNorm,
    });
  };

  const handleSavedTwPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = savedItemDragRef.current;
    if (!drag) return;
    savedItemDragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (drag.moved && draggingTwItem && draggingTwItem.strokeId === drag.stroke.id) {
      const nextPt = draggingTwItem.point;
      const nextPoints: InkPoint[] = drag.widthNorm
        ? [nextPt, { x: round(Math.min(maxX - fx(0.01), nextPt.x + drag.widthNorm)), y: nextPt.y }]
        : [nextPt];
      setDraggingTwItem(null);
      await onUpdateInkStroke(drag.stroke.id, { points_json: nextPoints });
      return;
    }

    setDraggingTwItem(null);
    const anchor = drag.startAnchor;
    setTypewriterDraft({
      point: anchor,
      widthNorm: drag.widthNorm ?? newTextWidth,
      isManualWidth: drag.widthNorm !== null,
      fontSize: clampFontSize(drag.stroke.stroke_width),
      color: drag.stroke.color || drawColor,
      text: drag.stroke.text_content || '',
      editingStrokeId: drag.stroke.id,
      editingStroke: drag.stroke,
    });
  };

  const shownStrokes = selectionTransform
    ? strokes.map((s) => (selectedInkIds.includes(s.id) ? transformStroke(s, selectionTransform, digits) : s))
    : strokes;
  const shownBox =
    selectionBox && selectionTransform ? transformBox(selectionBox, selectionTransform) : selectionBox;
  const vectorStrokes = shownStrokes
    .filter((s) => s.tool !== 'typewriter')
    .flatMap((s) => erased?.get(s.id) ?? [s]);
  const typewriterStrokes = shownStrokes.filter((s) => s.tool === 'typewriter');

  return (
    <>
      <div
        ref={inputRef}
        className={`pdf-ink-input tool-${activeTool}`}
        style={{ width: size.width, height: size.height }}
        // The click that opens a text box must not take the focus away from it
        onMouseDown={(e) => activeTool === 'typewriter' && e.preventDefault()}
        onPointerDown={handleInkPointerDown}
        onPointerMove={handleInkPointerMove}
        onPointerUp={handleInkPointerUp}
        onPointerCancel={handleInkPointerUp}
        onPointerLeave={() => {
          if (activePointerRef.current === null) moveEraserRing(null);
        }}
      />
      <div ref={viewRef} className="pdf-ink-view" style={{ width: size.width, height: size.height }}>
        <svg
          className="pdf-ink-layer"
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
        >
          {vectorStrokes.map((stroke) => (
            <InkShape
              key={stroke.id}
              stroke={stroke}
              width={unit.width}
              height={unit.height}
              lineWidth={Math.max(1, stroke.stroke_width * strokeScale)}
            />
          ))}

          {activeTool === 'eraser' && (
            <circle
              ref={eraserRingRef}
              className="pdf-eraser-ring"
              r={eraserRadius}
              style={{ display: 'none' }}
            />
          )}

          {draftPoints.length > 0 && (activeTool === 'pencil' || activeTool === 'highlighter') && (
            <path
              d={buildSmoothSvgPath(draftPoints, unit.width, unit.height)}
              fill="none"
              stroke={drawColor}
              strokeWidth={
                Math.max(1, (activeTool === 'highlighter' ? Math.max(12, strokeWidth * 4) : strokeWidth) * strokeScale)
              }
              strokeOpacity={activeTool === 'highlighter' ? 0.35 : 1.0}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {draftRect && (activeTool === 'rectangle' || activeTool === 'ask') && (
            <rect
              x={Math.min(draftRect.start.x, draftRect.end.x) * unit.width}
              y={Math.min(draftRect.start.y, draftRect.end.y) * unit.height}
              width={Math.abs(draftRect.end.x - draftRect.start.x) * unit.width}
              height={Math.abs(draftRect.end.y - draftRect.start.y) * unit.height}
              fill="#1c1917"
              fillOpacity={0.08}
              stroke="#1c1917"
              strokeWidth={Math.max(1, strokeWidth * strokeScale)}
              strokeDasharray="4 3"
              rx={2}
            />
          )}

          {activeTool === 'lasso' && draftPoints.length > 1 && (
            <polygon
              className="pdf-lasso-path"
              points={draftPoints
                .map((p) => `${(p.x * unit.width).toFixed(1)},${(p.y * unit.height).toFixed(1)}`)
                .join(' ')}
            />
          )}

          {shownBox && (
            <g
              className="pdf-selection"
              onPointerDown={handleInkPointerDown}
              onPointerMove={handleInkPointerMove}
              onPointerUp={handleInkPointerUp}
              onPointerCancel={handleInkPointerUp}
            >
              <rect
                className="pdf-selection-box"
                x={shownBox.x0 * unit.width}
                y={shownBox.y0 * unit.height}
                width={(shownBox.x1 - shownBox.x0) * unit.width}
                height={(shownBox.y1 - shownBox.y0) * unit.height}
              />
              {[shownBox.x0, shownBox.x1].map((x, i) =>
                [shownBox.y0, shownBox.y1].map((y, j) => (
                  <circle
                    key={`${i}-${j}`}
                    className="pdf-selection-handle"
                    style={{ cursor: i === j ? 'nwse-resize' : 'nesw-resize' }}
                    cx={x * unit.width}
                    cy={y * unit.height}
                    r={7}
                  />
                )),
              )}
            </g>
          )}
        </svg>

        {selectionBox && !selectionTransform && (
          <button
            type="button"
            className="pdf-selection-delete"
            style={{
              left: Math.max(0, Math.min(size.width - 40, ((selectionBox.x0 + selectionBox.x1) / 2) * unit.width - 20)),
              top:
                selectionBox.y0 * unit.height > 56
                  ? selectionBox.y0 * unit.height - 54
                  : Math.min(size.height - 40, selectionBox.y1 * unit.height + 14),
            }}
            aria-label={`Xóa ${selectedInkIds.length} mục đã chọn`}
            title="Xóa mục đã chọn"
            onClick={() => {
              onChangeInkStrokes(strokes.filter((s) => selectedInkIds.includes(s.id)), []);
              onSelectInk(surfaceId, pageNumber, []);
            }}
          >
            <Trash2 size={17} />
          </button>
        )}

        <div className="pdf-typewriter-layer">
          {typewriterStrokes.map((item) => {
            const baseAnchor = item.points_json[0];
            if (!baseAnchor || !item.text_content) return null;
            if (typewriterDraft?.editingStrokeId === item.id) return null;

            const isBeingDragged = draggingTwItem?.strokeId === item.id;
            const anchor = isBeingDragged ? draggingTwItem.point : baseAnchor;
            const secondPt = item.points_json[1];
            const savedWidthNorm =
              isBeingDragged && draggingTwItem.widthNorm
                ? draggingTwItem.widthNorm
                : secondPt && secondPt.x > baseAnchor.x + fx(0.04)
                  ? secondPt.x - baseAnchor.x
                  : null;
            const fontSizePx = item.stroke_width * strokeScale;

            return (
              <div
                key={item.id}
                data-ink-id={item.id}
                role="button"
                tabIndex={activeTool === 'typewriter' || activeTool === 'eraser' ? 0 : -1}
                className={`pdf-typewriter-item ${activeTool === 'eraser' ? 'is-erasable' : ''} ${activeTool === 'typewriter' ? 'is-editable' : ''} ${isBeingDragged ? 'is-dragging' : ''}`}
                style={{
                  left: anchor.x * unit.width,
                  top: anchor.y * unit.height,
                  width: savedWidthNorm ? savedWidthNorm * unit.width : undefined,
                  maxWidth: savedWidthNorm
                    ? undefined
                    : Math.max(refWidth * 0.2, Math.min(refWidth * 0.99, (maxX - fx(0.01) - anchor.x) * unit.width)),
                  color: item.color,
                  fontSize: `${fontSizePx}px`,
                  pointerEvents: activeTool === 'eraser' || activeTool === 'typewriter' ? 'auto' : 'none',
                }}
                title={
                  activeTool === 'eraser'
                    ? 'Nhấn để xóa chữ này'
                    : activeTool === 'typewriter'
                      ? 'Nhấn để sửa hoặc kéo để di chuyển'
                      : undefined
                }
                onPointerDown={(ev) => handleSavedTwPointerDown(item, ev)}
                onPointerMove={handleSavedTwPointerMove}
                onPointerUp={(ev) => void handleSavedTwPointerUp(ev)}
                onPointerCancel={(ev) => void handleSavedTwPointerUp(ev)}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter' && activeTool === 'typewriter') {
                    ev.preventDefault();
                    setTypewriterDraft({
                      point: baseAnchor,
                      widthNorm: savedWidthNorm ?? newTextWidth,
                      isManualWidth: savedWidthNorm !== null,
                      fontSize: clampFontSize(item.stroke_width),
                      color: item.color || drawColor,
                      text: item.text_content || '',
                      editingStrokeId: item.id,
                      editingStroke: item,
                    });
                  }
                }}
              >
                {item.text_content}
              </div>
            );
          })}

          {typewriterDraft && (
            <div
              ref={editorBoxRef}
              className={`pdf-typewriter-inline-box ${typewriterDraft.point.y * unit.height < 60 ? 'toolbar-bottom' : ''}`}
              style={{
                left: typewriterDraft.point.x * unit.width,
                top: typewriterDraft.point.y * unit.height,
                width: typewriterDraft.widthNorm * unit.width,
              }}
              onPointerDown={(ev) => ev.stopPropagation()}
            >
              <div className="pdf-tw-microbar">
                <button
                  type="button"
                  className="pdf-tw-handle-move"
                  title="Kéo để di chuyển ô chữ"
                  aria-label="Kéo để di chuyển ô chữ"
                  onPointerDown={(e) => startTwBoxAction('move', e)}
                  onPointerMove={moveTwBoxAction}
                  onPointerUp={endTwBoxAction}
                  onPointerCancel={endTwBoxAction}
                >
                  <GripVertical size={13} />
                </button>
                <button
                  type="button"
                  className="pdf-tw-micro-btn"
                  title="Giảm cỡ chữ"
                  aria-label="Giảm cỡ chữ"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setTypewriterDraft((prev) =>
                      prev ? { ...prev, fontSize: clampFontSize(prev.fontSize - 1) } : null,
                    )
                  }
                >
                  <Minus size={12} />
                </button>
                <span className="pdf-tw-size-label">{typewriterDraft.fontSize}</span>
                <button
                  type="button"
                  className="pdf-tw-micro-btn"
                  title="Tăng cỡ chữ"
                  aria-label="Tăng cỡ chữ"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setTypewriterDraft((prev) =>
                      prev ? { ...prev, fontSize: clampFontSize(prev.fontSize + 1) } : null,
                    )
                  }
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  className="pdf-tw-micro-btn danger"
                  title="Xóa ô chữ"
                  aria-label="Xóa ô chữ"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const strokeToDelete = typewriterDraft.editingStroke;
                    setTypewriterDraft(null);
                    if (strokeToDelete) onChangeInkStrokes([strokeToDelete], []);
                  }}
                >
                  <Trash2 size={12} />
                </button>
                <button
                  type="button"
                  className="pdf-tw-micro-btn confirm"
                  title="Lưu chữ (Ctrl+Enter hoặc nhấn ra ngoài)"
                  aria-label="Lưu chữ"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => void commitTypewriterDraft()}
                >
                  <Check size={13} />
                </button>
              </div>

              <div
                ref={sizerRef}
                className="pdf-tw-sizer"
                aria-hidden="true"
                style={{
                  fontSize: `${typewriterDraft.fontSize * strokeScale}px`,
                }}
              >
                {typewriterDraft.text || 'Nhập chữ...'}
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                className="pdf-typewriter-inline-input"
                style={{
                  color: typewriterDraft.color,
                  caretColor: typewriterDraft.color,
                  fontSize: `${typewriterDraft.fontSize * strokeScale}px`,
                }}
                placeholder="Nhập chữ..."
                value={typewriterDraft.text}
                onChange={(e) =>
                  setTypewriterDraft((prev) => (prev ? { ...prev, text: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setTypewriterDraft(null);
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void commitTypewriterDraft();
                  }
                }}
              />

              <div
                className="pdf-tw-resize-e"
                title="Kéo ngang để đổi chiều rộng khung chữ"
                onPointerDown={(e) => startTwBoxAction('resize-e', e)}
                onPointerMove={moveTwBoxAction}
                onPointerUp={endTwBoxAction}
                onPointerCancel={endTwBoxAction}
              />
              <div
                className="pdf-tw-resize-se"
                title="Kéo góc để phóng to / thu nhỏ khung & cỡ chữ"
                onPointerDown={(e) => startTwBoxAction('resize-se', e)}
                onPointerMove={moveTwBoxAction}
                onPointerUp={endTwBoxAction}
                onPointerCancel={endTwBoxAction}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
};
