import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { Check, GripVertical, Minus, Plus, Trash2 } from 'lucide-react';
import type {
  ActiveDrawTool,
  AnnotationItem,
  InkPoint,
  InkStroke,
  InkTool,
  NormalizedRect,
} from '../../../types/erd';
import { computeSelectionRects } from '../../../services/pdfService';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  shouldRender: boolean;
  estimatedBaseDims: { width: number; height: number };
  pageAnnotations: AnnotationItem[];
  pageStrokes: InkStroke[];
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  typewriterFontSize: number;
  highlightedAnnotationId: string | null;
  onTextSelected: (payload: {
    pageNumber: number;
    selectedText: string;
    rects: NormalizedRect[];
    anchorRect: DOMRect;
  }) => void;
  onSelectAnnotation: (id: string) => void;
  onUpdateAnnotation: (id: string, patch: Partial<AnnotationItem>) => Promise<void>;
  onPlaceNoteAt?: (payload: {
    pageNumber: number;
    point: InkPoint;
    anchorRect: DOMRect;
  }) => void;
  onCreateInkStroke: (payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  }) => Promise<void>;
  onUpdateInkStroke: (
    strokeId: string,
    patch: Partial<Pick<InkStroke, 'text_content' | 'color' | 'stroke_width' | 'points_json'>>,
  ) => Promise<void>;
  onDeleteInkStroke: (stroke: InkStroke) => Promise<void>;
}

const COLOR_MAP: Record<string, string> = {
  amber: 'rgba(251, 191, 36, 0.36)',
  emerald: 'rgba(52, 211, 153, 0.34)',
  sky: 'rgba(56, 189, 248, 0.34)',
  rose: 'rgba(251, 113, 133, 0.32)',
};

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

const PdfPageCanvasInner: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  shouldRender,
  estimatedBaseDims,
  pageAnnotations,
  pageStrokes,
  activeTool,
  drawColor,
  strokeWidth,
  typewriterFontSize,
  highlightedAnnotationId,
  onTextSelected,
  onSelectAnnotation,
  onUpdateAnnotation,
  onPlaceNoteAt,
  onCreateInkStroke,
  onUpdateInkStroke,
  onDeleteInkStroke,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const [pageDims, setPageDims] = useState<{ width: number; height: number }>(() => ({
    width: Math.round(estimatedBaseDims.width * scale),
    height: Math.round(estimatedBaseDims.height * scale),
  }));

  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [noteEdit, setNoteEdit] = useState<{ field: 'title' | 'content'; value: string } | null>(null);
  const noteLayerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setNoteEdit(null), [openNoteId]);

  const saveNoteEdit = useCallback(
    (ann: AnnotationItem) => {
      if (!noteEdit) return;
      const value = noteEdit.value.trim() || null;
      const field = noteEdit.field === 'title' ? 'selected_text' : 'user_input';
      setNoteEdit(null);
      if (value !== (ann[field]?.trim() || null)) void onUpdateAnnotation(ann.id, { [field]: value });
    },
    [noteEdit, onUpdateAnnotation],
  );

  // Close the note preview on Esc or a tap anywhere outside the note pins/preview
  useEffect(() => {
    if (!openNoteId) return;
    const onKey = (e: KeyboardEvent) => {
      // While editing, Esc belongs to the input (cancels the edit)
      if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest('.pdf-note-preview-input')) {
        e.stopPropagation();
        setOpenNoteId(null);
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!noteLayerRef.current?.contains(e.target as Node)) setOpenNoteId(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [openNoteId]);

  const isPointerDownRef = useRef(false);
  const erasedDuringDragRef = useRef<Set<string>>(new Set());
  const [draftPoints, setDraftPoints] = useState<InkPoint[]>([]);
  const [draftRect, setDraftRect] = useState<{ start: InkPoint; end: InkPoint } | null>(null);

  const [typewriterDraft, setTypewriterDraft] = useState<{
    point: InkPoint;
    widthNorm: number;
    isManualWidth: boolean;
    fontSize: number;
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

  useEffect(() => {
    if (!shouldRender) {
      setPageDims({
        width: Math.round(estimatedBaseDims.width * scale),
        height: Math.round(estimatedBaseDims.height * scale),
      });
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayer | null = null;

    async function renderPage() {
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;

      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      const wrapper = wrapperRef.current;
      if (!canvas || !textDiv || !wrapper) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      wrapper.style.width = `${viewport.width}px`;
      wrapper.style.height = `${viewport.height}px`;
      wrapper.style.setProperty('--scale-factor', String(scale));
      setPageDims({ width: viewport.width, height: viewport.height });

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'RenderingCancelledException') {
          return;
        }
        throw err;
      }
      if (cancelled) return;

      textDiv.innerHTML = '';
      textDiv.style.width = `${viewport.width}px`;
      textDiv.style.height = `${viewport.height}px`;

      const textContent = await page.getTextContent();
      if (cancelled) return;

      textLayer = new TextLayer({
        textContentSource: textContent,
        container: textDiv,
        viewport,
      });
      await textLayer.render();
    }

    renderPage().catch((err) => {
      if (!cancelled) {
        console.error(`Failed to render page ${pageNumber}:`, err);
      }
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, pageNumber, scale, shouldRender, estimatedBaseDims.width, estimatedBaseDims.height]);

  const getNormalizedPoint = (e: React.PointerEvent): InkPoint | null => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return null;
    const rect = wrapper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: +x.toFixed(4), y: +y.toFixed(4) };
  };

  const handleMouseUp = () => {
    if (activeTool !== 'select' || !shouldRender) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    if (!wrapper.contains(range.commonAncestorContainer)) return;

    const selectedText = selection.toString().replace(/\s+/g, ' ').trim();
    if (!selectedText) return;

    const rects = computeSelectionRects(range, wrapper);
    const anchorRect = range.getBoundingClientRect();
    onTextSelected({
      pageNumber,
      selectedText,
      rects,
      anchorRect,
    });
  };

  const handleInkPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'select') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (activeTool === 'note') {
      e.stopPropagation();
      if (onPlaceNoteAt) {
        const clampedX = Math.max(0.02, Math.min(0.96, pt.x));
        const clampedY = Math.max(0.02, Math.min(0.96, pt.y));
        onPlaceNoteAt({
          pageNumber,
          point: { x: +clampedX.toFixed(4), y: +clampedY.toFixed(4) },
          anchorRect: new DOMRect(e.clientX, e.clientY, 1, 1),
        });
      }
      return;
    }

    if (activeTool === 'typewriter') {
      e.stopPropagation();
      if (typewriterDraftRef.current) {
        void commitTypewriterDraft();
        return;
      }
      const initialWidthNorm = Math.min(
        0.35,
        Math.max(0.14, 92 / Math.max(240, pageDims.width)),
      );
      const clampedX = Math.min(pt.x, Math.max(0.01, 0.98 - initialWidthNorm));
      setTypewriterDraft({
        point: { x: +clampedX.toFixed(4), y: pt.y },
        widthNorm: +initialWidthNorm.toFixed(4),
        isManualWidth: false,
        fontSize: typewriterFontSize,
        color: drawColor,
        text: '',
      });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isPointerDownRef.current = true;
    erasedDuringDragRef.current.clear();

    if (activeTool === 'pencil' || activeTool === 'highlighter') {
      setDraftPoints([pt]);
    } else if (activeTool === 'rectangle') {
      setDraftRect({ start: pt, end: pt });
    }
  };

  const handleInkPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isPointerDownRef.current) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (activeTool === 'pencil' || activeTool === 'highlighter') {
      setDraftPoints((prev) => {
        if (prev.length === 0) return [pt];
        const last = prev[prev.length - 1];
        const dx = pt.x - last.x;
        const dy = pt.y - last.y;
        if (dx * dx + dy * dy < 0.000008) return prev;
        return [...prev, pt];
      });
    } else if (activeTool === 'rectangle') {
      setDraftRect((prev) => (prev ? { ...prev, end: pt } : null));
    }
  };

  const handleInkPointerUp = async (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if not captured
    }

    if (activeTool === 'pencil' || activeTool === 'highlighter') {
      const pts = draftPoints;
      setDraftPoints([]);
      if (pts.length > 0) {
        await onCreateInkStroke({
          page_number: pageNumber,
          tool: activeTool,
          color: drawColor,
          stroke_width: activeTool === 'highlighter' ? Math.max(12, strokeWidth * 4) : strokeWidth,
          opacity: activeTool === 'highlighter' ? 0.35 : 1.0,
          points_json: pts,
        });
      }
    } else if (activeTool === 'rectangle') {
      const rect = draftRect;
      setDraftRect(null);
      if (
        rect &&
        (Math.abs(rect.end.x - rect.start.x) > 0.006 ||
          Math.abs(rect.end.y - rect.start.y) > 0.006)
      ) {
        await onCreateInkStroke({
          page_number: pageNumber,
          tool: 'rectangle',
          color: '#1c1917',
          stroke_width: strokeWidth,
          opacity: 1.0,
          points_json: [rect.start, rect.end],
        });
      }
    }
  };

  const handleEraseTarget = (stroke: InkStroke) => {
    if (activeTool !== 'eraser') return;
    if (erasedDuringDragRef.current.has(stroke.id)) return;
    erasedDuringDragRef.current.add(stroke.id);
    void onDeleteInkStroke(stroke);
  };

  const commitTypewriterDraft = useCallback(async () => {
    const draft = typewriterDraftRef.current;
    if (!draft) return;
    const trimmed = draft.text.trim();
    const editingId = draft.editingStrokeId;
    const editingStroke = draft.editingStroke;
    const pt = draft.point;
    const rightEdgeX = +Math.min(0.99, pt.x + draft.widthNorm).toFixed(4);
    const pointsPayload: InkPoint[] = draft.isManualWidth
      ? [pt, { x: rightEdgeX, y: pt.y }]
      : [pt];
    setTypewriterDraft(null);

    if (editingId) {
      if (!trimmed) {
        if (editingStroke) await onDeleteInkStroke(editingStroke);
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
    await onCreateInkStroke({
      page_number: pageNumber,
      tool: 'typewriter',
      color: draft.color,
      stroke_width: draft.fontSize,
      opacity: 1.0,
      points_json: pointsPayload,
      text_content: trimmed,
    });
  }, [onCreateInkStroke, onDeleteInkStroke, onUpdateInkStroke, pageNumber]);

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
    if (draft && !draft.isManualWidth && sizerRef.current && pageDims.width > 0) {
      const measuredPx = sizerRef.current.offsetWidth;
      const minWidthPx = Math.min(88, pageDims.width * 0.42);
      const maxWidthPx = Math.max(minWidthPx, (0.99 - draft.point.x) * pageDims.width);
      const targetPx = Math.max(minWidthPx, Math.min(maxWidthPx, measuredPx + 14));
      const targetNorm = +(targetPx / pageDims.width).toFixed(4);
      if (Math.abs(targetNorm - draft.widthNorm) > 0.002) {
        if (editorBoxRef.current) {
          editorBoxRef.current.style.width = `${targetNorm * 100}%`;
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
    pageDims.width,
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
    const wrapper = wrapperRef.current;
    if (!action || !wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxNorm = (e.clientX - action.startClientX) / rect.width;
    const dyNorm = (e.clientY - action.startClientY) / rect.height;

    if (action.mode === 'move') {
      const nextX = Math.max(
        0.01,
        Math.min(0.99 - action.startWidthNorm, action.startPoint.x + dxNorm),
      );
      const nextY = Math.max(0.01, Math.min(0.94, action.startPoint.y + dyNorm));
      setTypewriterDraft((prev) =>
        prev ? { ...prev, point: { x: +nextX.toFixed(4), y: +nextY.toFixed(4) } } : null,
      );
    } else if (action.mode === 'resize-e') {
      const maxW = Math.max(0.1, 0.99 - action.startPoint.x);
      const nextW = Math.max(0.1, Math.min(maxW, action.startWidthNorm + dxNorm));
      setTypewriterDraft((prev) =>
        prev ? { ...prev, widthNorm: +nextW.toFixed(4), isManualWidth: true } : null,
      );
    } else if (action.mode === 'resize-se') {
      const maxW = Math.max(0.1, 0.99 - action.startPoint.x);
      const nextW = Math.max(0.1, Math.min(maxW, action.startWidthNorm + dxNorm));
      const scaleRatio = Math.max(0.55, Math.min(2.6, nextW / Math.max(0.08, action.startWidthNorm)));
      const nextFont = Math.max(10, Math.min(48, Math.round(action.startFontSize * scaleRatio)));
      setTypewriterDraft((prev) =>
        prev
          ? {
            ...prev,
            fontSize: nextFont,
            widthNorm: prev.isManualWidth ? +nextW.toFixed(4) : prev.widthNorm,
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
      void onDeleteInkStroke(item);
      return;
    }
    if (activeTool !== 'typewriter') return;
    const anchor = item.points_json[0];
    if (!anchor) return;
    const second = item.points_json[1];
    const widthNorm = second && second.x > anchor.x + 0.04 ? second.x - anchor.x : null;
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
    const wrapper = wrapperRef.current;
    if (!drag || !wrapper) return;
    const dist = Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY);
    if (!drag.moved && dist < 4) return;
    drag.moved = true;

    const rect = wrapper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxNorm = (e.clientX - drag.startClientX) / rect.width;
    const dyNorm = (e.clientY - drag.startClientY) / rect.height;
    const maxX = drag.widthNorm ? Math.max(0.01, 0.99 - drag.widthNorm) : 0.92;
    const nextX = +Math.max(0.01, Math.min(maxX, drag.startAnchor.x + dxNorm)).toFixed(4);
    const nextY = +Math.max(0.01, Math.min(0.94, drag.startAnchor.y + dyNorm)).toFixed(4);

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
        ? [nextPt, { x: +Math.min(0.99, nextPt.x + drag.widthNorm).toFixed(4), y: nextPt.y }]
        : [nextPt];
      setDraggingTwItem(null);
      await onUpdateInkStroke(drag.stroke.id, { points_json: nextPoints });
      return;
    }

    setDraggingTwItem(null);
    const anchor = drag.startAnchor;
    const fallbackWidth = Math.min(0.35, Math.max(0.14, 92 / Math.max(240, pageDims.width)));
    setTypewriterDraft({
      point: anchor,
      widthNorm: drag.widthNorm ?? +fallbackWidth.toFixed(4),
      isManualWidth: drag.widthNorm !== null,
      fontSize: Math.max(10, Math.min(48, Math.round(drag.stroke.stroke_width || typewriterFontSize))),
      color: drag.stroke.color || drawColor,
      text: drag.stroke.text_content || '',
      editingStrokeId: drag.stroke.id,
      editingStroke: drag.stroke,
    });
  };

  if (!shouldRender) {
    return (
      <div
        id={`pdf-page-${pageNumber}`}
        data-page-number={pageNumber}
        ref={wrapperRef}
        className="pdf-page-wrapper"
        style={{ width: `${pageDims.width}px`, height: `${pageDims.height}px` }}
      >
        <div className="pdf-page-badge">Trang {pageNumber}</div>
      </div>
    );
  }

  const vectorStrokes = pageStrokes.filter((s) => s.tool !== 'typewriter');
  const typewriterStrokes = pageStrokes.filter((s) => s.tool === 'typewriter');
  const widthScale = Math.min(pageDims.width, pageDims.height) / 600;

  return (
    <div
      id={`pdf-page-${pageNumber}`}
      data-page-number={pageNumber}
      ref={wrapperRef}
      className={`pdf-page-wrapper ${activeTool !== 'select' ? 'is-drawing-mode' : ''}`}
      style={{ width: `${pageDims.width}px`, height: `${pageDims.height}px` }}
      onMouseUp={handleMouseUp}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />

      <div className="pdf-overlay-layer" aria-hidden="true">
        {pageAnnotations.map((ann) => {
          const isFocused = ann.id === highlightedAnnotationId;
          const bgColor = COLOR_MAP[ann.color || 'amber'] || COLOR_MAP.amber;
          return (
            <React.Fragment key={ann.id}>
              {ann.anchor_json.rects.map((rect, idx) => (
                <button
                  key={`${ann.id}-${idx}`}
                  type="button"
                  aria-label={ann.selected_text || ann.user_input || 'Chọn mục đánh dấu'}
                  onClick={() => onSelectAnnotation(ann.id)}
                  className={`pdf-highlight-rect ${ann.item_type === 'note' ? 'is-note-rect' : ''} ${isFocused ? 'is-focused' : ''}`}
                  style={{
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.width * 100}%`,
                    height: `${rect.height * 100}%`,
                    padding: 0,
                    border: 'none',
                    backgroundColor: ann.item_type === 'note' ? 'rgba(139, 92, 246, 0.22)' : bgColor,
                  }}
                />
              ))}
            </React.Fragment>
          );
        })}
      </div>

      <div
        ref={textLayerRef}
        className="textLayer pdf-text-layer"
        style={{ pointerEvents: activeTool === 'select' ? 'auto' : 'none' }}
      />

      <svg
        className={`pdf-ink-layer tool-${activeTool}`}
        viewBox={`0 0 ${pageDims.width} ${pageDims.height}`}
        onPointerDown={handleInkPointerDown}
        onPointerMove={handleInkPointerMove}
        onPointerUp={handleInkPointerUp}
        onPointerCancel={handleInkPointerUp}
      >
        {vectorStrokes.map((stroke) => {
          const scaledWidth = Math.max(1, stroke.stroke_width * widthScale);

          if (stroke.tool === 'rectangle' && stroke.points_json.length >= 2) {
            const p1 = stroke.points_json[0];
            const p2 = stroke.points_json[stroke.points_json.length - 1];
            const x = Math.min(p1.x, p2.x) * pageDims.width;
            const y = Math.min(p1.y, p2.y) * pageDims.height;
            const w = Math.abs(p2.x - p1.x) * pageDims.width;
            const h = Math.abs(p2.y - p1.y) * pageDims.height;

            return (
              <g
                key={stroke.id}
                className={activeTool === 'eraser' ? 'ink-erasable' : undefined}
                onPointerDown={(ev) => {
                  if (activeTool === 'eraser') {
                    ev.stopPropagation();
                    isPointerDownRef.current = true;
                    handleEraseTarget(stroke);
                  }
                }}
                onPointerEnter={() => {
                  if (activeTool === 'eraser' && isPointerDownRef.current) {
                    handleEraseTarget(stroke);
                  }
                }}
              >
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  fill={stroke.color}
                  fillOpacity={0.08}
                  stroke={stroke.color}
                  strokeWidth={scaledWidth}
                  strokeOpacity={stroke.opacity}
                  rx={2}
                />
                {activeTool === 'eraser' && (
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill="transparent"
                    stroke="transparent"
                    strokeWidth={scaledWidth + Math.max(8, Math.round(strokeWidth * 4.5 * scale))}
                  />
                )}
              </g>
            );
          }

          const d = buildSmoothSvgPath(stroke.points_json, pageDims.width, pageDims.height);
          if (!d) return null;

          return (
            <g
              key={stroke.id}
              className={activeTool === 'eraser' ? 'ink-erasable' : undefined}
              onPointerDown={(ev) => {
                if (activeTool === 'eraser') {
                  ev.stopPropagation();
                  isPointerDownRef.current = true;
                  handleEraseTarget(stroke);
                }
              }}
              onPointerEnter={() => {
                if (activeTool === 'eraser' && isPointerDownRef.current) {
                  handleEraseTarget(stroke);
                }
              }}
            >
              <path
                d={d}
                fill="none"
                stroke={stroke.color}
                strokeWidth={scaledWidth}
                strokeOpacity={stroke.opacity}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {activeTool === 'eraser' && (
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={scaledWidth + Math.max(8, Math.round(strokeWidth * 4.5 * scale))}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </g>
          );
        })}

        {draftPoints.length > 0 && (activeTool === 'pencil' || activeTool === 'highlighter') && (
          <path
            d={buildSmoothSvgPath(draftPoints, pageDims.width, pageDims.height)}
            fill="none"
            stroke={drawColor}
            strokeWidth={
              Math.max(1, (activeTool === 'highlighter' ? Math.max(12, strokeWidth * 4) : strokeWidth) * widthScale)
            }
            strokeOpacity={activeTool === 'highlighter' ? 0.35 : 1.0}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {draftRect && activeTool === 'rectangle' && (
          <rect
            x={Math.min(draftRect.start.x, draftRect.end.x) * pageDims.width}
            y={Math.min(draftRect.start.y, draftRect.end.y) * pageDims.height}
            width={Math.abs(draftRect.end.x - draftRect.start.x) * pageDims.width}
            height={Math.abs(draftRect.end.y - draftRect.start.y) * pageDims.height}
            fill="#1c1917"
            fillOpacity={0.08}
            stroke="#1c1917"
            strokeWidth={Math.max(1, strokeWidth * widthScale)}
            strokeDasharray="4 3"
            rx={2}
          />
        )}
      </svg>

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
              : secondPt && secondPt.x > baseAnchor.x + 0.04
                ? secondPt.x - baseAnchor.x
                : null;
          const fontSizePx = Math.max(10, item.stroke_width * widthScale);

          return (
            <div
              key={item.id}
              role="button"
              tabIndex={activeTool === 'typewriter' || activeTool === 'eraser' ? 0 : -1}
              className={`pdf-typewriter-item ${activeTool === 'eraser' ? 'is-erasable' : ''} ${activeTool === 'typewriter' ? 'is-editable' : ''} ${isBeingDragged ? 'is-dragging' : ''}`}
              style={{
                left: `${anchor.x * 100}%`,
                top: `${anchor.y * 100}%`,
                width: savedWidthNorm ? `${savedWidthNorm * 100}%` : undefined,
                maxWidth: savedWidthNorm ? undefined : `${Math.max(20, (0.99 - anchor.x) * 100)}%`,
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
                  const fallbackWidth = Math.min(
                    0.35,
                    Math.max(0.14, 92 / Math.max(240, pageDims.width)),
                  );
                  setTypewriterDraft({
                    point: baseAnchor,
                    widthNorm: savedWidthNorm ?? +fallbackWidth.toFixed(4),
                    isManualWidth: savedWidthNorm !== null,
                    fontSize: Math.max(10, Math.min(48, Math.round(item.stroke_width || typewriterFontSize))),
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
            className={`pdf-typewriter-inline-box ${typewriterDraft.point.y < 0.09 ? 'toolbar-bottom' : ''}`}
            style={{
              left: `${typewriterDraft.point.x * 100}%`,
              top: `${typewriterDraft.point.y * 100}%`,
              width: `${typewriterDraft.widthNorm * 100}%`,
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
                    prev ? { ...prev, fontSize: Math.max(10, prev.fontSize - 2) } : null,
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
                    prev ? { ...prev, fontSize: Math.min(48, prev.fontSize + 2) } : null,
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
                  if (strokeToDelete) void onDeleteInkStroke(strokeToDelete);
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
                fontSize: `${Math.max(10, typewriterDraft.fontSize * widthScale)}px`,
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
                fontSize: `${Math.max(10, typewriterDraft.fontSize * widthScale)}px`,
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

      {/* Note pins sit above the text/ink layers so they stay clickable in every tool */}
      <div className="pdf-note-pin-layer" ref={noteLayerRef}>
        {pageAnnotations
          .filter((ann) => ann.item_type === 'note')
          .map((ann) => {
            const x = ann.anchor_json.rects[0]?.x ?? ann.anchor_json.notePosition?.x ?? 0.92;
            const y = ann.anchor_json.rects[0]?.y ?? ann.anchor_json.notePosition?.y ?? 0.05;
            const isOpen = openNoteId === ann.id;
            const title = ann.selected_text?.trim();
            const content = ann.user_input?.trim();
            return (
              <React.Fragment key={ann.id}>
                <button
                  type="button"
                  aria-label={`Ghi chú: ${title || content || 'không có nội dung'}`}
                  aria-expanded={isOpen}
                  title={title || content || 'Ghi chú'}
                  className={`pdf-note-pin ${ann.is_flagged ? 'is-flagged' : ''} ${ann.id === highlightedAnnotationId ? 'is-focused' : ''}`}
                  style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseUp={(e) => e.stopPropagation()}
                  onClick={() => {
                    onSelectAnnotation(ann.id);
                    setOpenNoteId(isOpen ? null : ann.id);
                  }}
                >
                  {ann.is_flagged ? '⚑' : '✎'}
                </button>
                {isOpen && (
                  <div
                    className="pdf-note-preview"
                    role="dialog"
                    aria-label="Nội dung ghi chú"
                    style={{
                      left: `${x * 100}%`,
                      top: `${y * 100}%`,
                      // The page clips overflow, so open toward the side with more room
                      transform: `translate(${x > 0.6 ? '-100%' : '0'}, ${y > 0.5 ? 'calc(-100% - 6px)' : '24px'})`,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseUp={(e) => e.stopPropagation()}
                  >
                    {noteEdit?.field === 'title' ? (
                      <input
                        className="pdf-note-preview-input pdf-note-preview-title"
                        autoFocus
                        value={noteEdit.value}
                        aria-label="Sửa tiêu đề ghi chú"
                        onChange={(e) => setNoteEdit({ field: 'title', value: e.target.value })}
                        onBlur={() => saveNoteEdit(ann)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveNoteEdit(ann);
                          if (e.key === 'Escape') setNoteEdit(null);
                        }}
                      />
                    ) : (
                      <div
                        className="pdf-note-preview-title"
                        title="Nhấp đúp để sửa"
                        onDoubleClick={() => setNoteEdit({ field: 'title', value: title || '' })}
                      >
                        {title || 'Ghi chú'}
                      </div>
                    )}
                    {noteEdit?.field === 'content' ? (
                      <textarea
                        className="pdf-note-preview-input pdf-note-preview-body"
                        autoFocus
                        rows={3}
                        value={noteEdit.value}
                        aria-label="Sửa nội dung ghi chú"
                        onChange={(e) => setNoteEdit({ field: 'content', value: e.target.value })}
                        onBlur={() => saveNoteEdit(ann)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveNoteEdit(ann);
                          if (e.key === 'Escape') setNoteEdit(null);
                        }}
                      />
                    ) : (
                      <p
                        className={`pdf-note-preview-body ${content ? '' : 'is-empty'}`}
                        title="Nhấp đúp để sửa"
                        onDoubleClick={() => setNoteEdit({ field: 'content', value: content || '' })}
                      >
                        {content || 'Nhấp đúp để thêm nội dung'}
                      </p>
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}
      </div>

      <div className="pdf-page-badge">Trang {pageNumber}</div>
    </div>
  );
};

export const PdfPageCanvas = React.memo(PdfPageCanvasInner);
