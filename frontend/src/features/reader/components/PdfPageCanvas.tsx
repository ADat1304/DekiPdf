import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import type { AnnotationItem, InkPoint, InkStroke, NormalizedRect } from '../../../types/erd';
import { computeSelectionRects } from '../../../services/pdfService';
import { InkLayer, type InkTools } from './InkLayer';

interface PdfPageCanvasProps extends InkTools {
  docId: string;
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  shouldRender: boolean;
  estimatedBaseDims: { width: number; height: number };
  pageAnnotations: AnnotationItem[];
  pageStrokes: InkStroke[];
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
}

const COLOR_MAP: Record<string, string> = {
  amber: 'rgba(251, 191, 36, 0.36)',
  emerald: 'rgba(52, 211, 153, 0.34)',
  sky: 'rgba(56, 189, 248, 0.34)',
  rose: 'rgba(251, 113, 133, 0.32)',
};

const PdfPageCanvasInner: React.FC<PdfPageCanvasProps> = ({
  docId,
  pdfDoc,
  pageNumber,
  shouldRender,
  estimatedBaseDims,
  pageAnnotations,
  pageStrokes,
  highlightedAnnotationId,
  onTextSelected,
  onSelectAnnotation,
  onUpdateAnnotation,
  onPlaceNoteAt,
  ...inkTools
}) => {
  const { scale, activeTool } = inkTools;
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

      <InkLayer
        {...inkTools}
        surfaceId={docId}
        pageNumber={pageNumber}
        unit={pageDims}
        size={pageDims}
        strokeScale={Math.min(pageDims.width, pageDims.height) / 600}
        digits={4}
        strokes={pageStrokes}
        onPlaceNote={(pt, clientX, clientY) => {
          const clamp = (n: number) => +Math.max(0.02, Math.min(0.96, n)).toFixed(4);
          onPlaceNoteAt?.({
            pageNumber,
            point: { x: clamp(pt.x), y: clamp(pt.y) },
            anchorRect: new DOMRect(clientX, clientY, 1, 1),
          });
        }}
      />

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
