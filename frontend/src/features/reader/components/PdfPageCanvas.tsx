import React, { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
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
    patch: Partial<Pick<InkStroke, 'text_content' | 'color' | 'stroke_width'>>,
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

  const isPointerDownRef = useRef(false);
  const erasedDuringDragRef = useRef<Set<string>>(new Set());
  const [draftPoints, setDraftPoints] = useState<InkPoint[]>([]);
  const [draftRect, setDraftRect] = useState<{ start: InkPoint; end: InkPoint } | null>(null);

  const [typewriterDraft, setTypewriterDraft] = useState<{
    point: InkPoint;
    text: string;
    editingStrokeId?: string;
    editingStroke?: InkStroke;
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

    if (activeTool === 'typewriter') {
      e.stopPropagation();
      setTypewriterDraft({ point: pt, text: '' });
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
          color: drawColor,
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

  const commitTypewriterDraft = async () => {
    if (!typewriterDraft) return;
    const trimmed = typewriterDraft.text.trim();
    const editingId = typewriterDraft.editingStrokeId;
    const editingStroke = typewriterDraft.editingStroke;
    const pt = typewriterDraft.point;
    setTypewriterDraft(null);

    if (editingId) {
      if (!trimmed) {
        if (editingStroke) await onDeleteInkStroke(editingStroke);
      } else {
        await onUpdateInkStroke(editingId, { text_content: trimmed });
      }
      return;
    }

    if (!trimmed) return;
    await onCreateInkStroke({
      page_number: pageNumber,
      tool: 'typewriter',
      color: drawColor,
      stroke_width: typewriterFontSize,
      opacity: 1.0,
      points_json: [pt],
      text_content: trimmed,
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
                <div
                  key={`${ann.id}-${idx}`}
                  onClick={() => onSelectAnnotation(ann.id)}
                  className={`pdf-highlight-rect ${ann.item_type === 'note' ? 'is-note-rect' : ''} ${isFocused ? 'is-focused' : ''}`}
                  style={{
                    left: `${rect.x * 100}%`,
                    top: `${rect.y * 100}%`,
                    width: `${rect.width * 100}%`,
                    height: `${rect.height * 100}%`,
                    backgroundColor: ann.item_type === 'note' ? 'rgba(139, 92, 246, 0.22)' : bgColor,
                  }}
                />
              ))}
              {ann.item_type === 'note' && (
                <button
                  type="button"
                  onClick={() => onSelectAnnotation(ann.id)}
                  title={ann.user_input || 'Ghi chú'}
                  className={`pdf-note-pin ${ann.is_flagged ? 'is-flagged' : ''} ${isFocused ? 'is-focused' : ''}`}
                  style={{
                    left: `${(ann.anchor_json.rects[0]?.x ?? ann.anchor_json.notePosition?.x ?? 0.92) * 100}%`,
                    top: `${(ann.anchor_json.rects[0]?.y ?? ann.anchor_json.notePosition?.y ?? 0.05) * 100}%`,
                  }}
                >
                  {ann.is_flagged ? '⚑' : '✎'}
                </button>
              )}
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
                    strokeWidth={scaledWidth + 14}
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
                  strokeWidth={scaledWidth + 16}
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
            fill={drawColor}
            fillOpacity={0.08}
            stroke={drawColor}
            strokeWidth={Math.max(1, strokeWidth * widthScale)}
            strokeDasharray="4 3"
            rx={2}
          />
        )}
      </svg>

      <div className="pdf-typewriter-layer">
        {typewriterStrokes.map((item) => {
          const anchor = item.points_json[0];
          if (!anchor || !item.text_content) return null;
          if (typewriterDraft?.editingStrokeId === item.id) return null;

          const fontSizePx = Math.max(10, item.stroke_width * widthScale);

          return (
            <button
              key={item.id}
              type="button"
              className={`pdf-typewriter-item ${activeTool === 'eraser' ? 'is-erasable' : ''} ${activeTool === 'typewriter' ? 'is-editable' : ''}`}
              style={{
                left: `${anchor.x * 100}%`,
                top: `${anchor.y * 100}%`,
                color: item.color,
                fontSize: `${fontSizePx}px`,
                pointerEvents: activeTool === 'eraser' || activeTool === 'typewriter' ? 'auto' : 'none',
              }}
              title={
                activeTool === 'eraser'
                  ? 'Nhấn để xóa chữ này'
                  : activeTool === 'typewriter'
                    ? 'Nhấn để sửa chữ'
                    : undefined
              }
              onClick={(ev) => {
                ev.stopPropagation();
                if (activeTool === 'eraser') {
                  void onDeleteInkStroke(item);
                } else if (activeTool === 'typewriter') {
                  setTypewriterDraft({
                    point: anchor,
                    text: item.text_content || '',
                    editingStrokeId: item.id,
                    editingStroke: item,
                  });
                }
              }}
            >
              {item.text_content}
            </button>
          );
        })}

        {typewriterDraft && (
          <div
            className="pdf-typewriter-editor"
            style={{
              left: `${Math.min(82, typewriterDraft.point.x * 100)}%`,
              top: `${Math.min(90, typewriterDraft.point.y * 100)}%`,
            }}
            onClick={(ev) => ev.stopPropagation()}
            onPointerDown={(ev) => ev.stopPropagation()}
          >
            <textarea
              autoFocus
              rows={2}
              className="pdf-typewriter-textarea"
              style={{
                color: drawColor,
                fontSize: `${Math.max(12, typewriterFontSize * widthScale)}px`,
              }}
              placeholder="Gõ chữ lên PDF... (Ctrl+Enter để lưu)"
              value={typewriterDraft.text}
              onChange={(e) =>
                setTypewriterDraft((prev) => (prev ? { ...prev, text: e.target.value } : null))
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setTypewriterDraft(null);
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void commitTypewriterDraft();
                }
              }}
            />
            <div className="pdf-typewriter-actions">
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => setTypewriterDraft(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn-primary-sm"
                onClick={() => void commitTypewriterDraft()}
              >
                Lưu chữ
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="pdf-page-badge">Trang {pageNumber}</div>
    </div>
  );
};

export const PdfPageCanvas = React.memo(PdfPageCanvasInner);
