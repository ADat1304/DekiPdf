import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import type { AnnotationItem, InkPoint, InkStroke, NormalizedRect } from '../../../types/erd';
import { usePreferences } from '../../../app/providers/PreferencesProvider';
import { isScan, ocrPage } from '../../../services/ocr';
import { computeSelectionRects, linkedPageAt } from '../../../services/pdfService';
import type { Box } from '../board/layout';
import type { PageRegion } from '../hooks/useAskAi';
import { bodyTextSize } from '../ink/textSize';
import { InkLayer, type InkTools } from './InkLayer';

interface PdfPageCanvasProps extends InkTools {
  docId: string;
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  /** Place of the page in its block, in PDF points. */
  box: Box;
  /** `scale`, but only after a zoom has come to rest: until then the drawn page is stretched. */
  renderScale: number;
  pageAnnotations: AnnotationItem[];
  pageStrokes: InkStroke[];
  highlightedAnnotationId: string | null;
  onTextSelected: (payload: {
    docId: string;
    pageNumber: number;
    selectedText: string;
    rects: NormalizedRect[];
    anchorRect: DOMRect;
  }) => void;
  onSelectAnnotation: (id: string) => void;
  onUpdateAnnotation: (id: string, patch: Partial<AnnotationItem>) => Promise<void>;
  onPlaceNoteAt: (payload: {
    docId: string;
    pageNumber: number;
    point: InkPoint;
    anchorRect: DOMRect;
  }) => void;
  onGoToPage: (docId: string, page: number) => void;
  onAskAi: (region: PageRegion) => void;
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
  box,
  renderScale,
  pageAnnotations,
  pageStrokes,
  highlightedAnnotationId,
  onTextSelected,
  onSelectAnnotation,
  onUpdateAnnotation,
  onPlaceNoteAt,
  onGoToPage,
  onAskAi,
  ...inkTools
}) => {
  const { scale, activeTool } = inkTools;
  const { autoOcrOnUpload: autoOcr } = usePreferences().preferences;
  const [ocrState, setOcrState] = useState<'reading' | 'failed' | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  const pageDims = { width: box.width * scale, height: box.height * scale };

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
    let renderTask: RenderTask | null = null;
    let cancelled = false;

    async function renderPage() {
      const page = await pdfDoc.getPage(pageNumber);
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (cancelled || !canvas || !ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: renderScale });
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: ctx, viewport });
      await renderTask.promise;
    }

    renderPage().catch((err) => {
      if (!cancelled) console.error(`Failed to render page ${pageNumber}:`, err);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNumber, renderScale]);

  // The text layer follows --scale-factor, so it is built once whatever the zoom
  useEffect(() => {
    let textLayer: TextLayer | null = null;
    let cancelled = false;

    async function renderText() {
      const page = await pdfDoc.getPage(pageNumber);
      const show = async (textContent: Awaited<ReturnType<typeof page.getTextContent>>) => {
        const container = textLayerRef.current;
        if (cancelled || !container) return;
        container.innerHTML = '';
        textLayer = new TextLayer({
          textContentSource: textContent,
          container,
          viewport: page.getViewport({ scale: 1 }),
        });
        await textLayer.render();
      };

      const ownText = await page.getTextContent();
      await show(ownText);
      if (cancelled || !autoOcr || !(await isScan(page, ownText)) || cancelled) return;

      setOcrState('reading');
      try {
        const ocrText = await ocrPage(page, pdfDoc, () => !cancelled);
        if (ocrText) await show(ocrText);
        if (!cancelled) setOcrState(null);
      } catch (err) {
        if (!cancelled) setOcrState('failed');
        throw err;
      }
    }

    renderText().catch((err) => {
      if (!cancelled) console.error(`Failed to read the text of page ${pageNumber}:`, err);
    });

    return () => {
      cancelled = true;
      textLayer?.cancel();
      setOcrState(null);
    };
  }, [pdfDoc, pageNumber, autoOcr]);

  const readSelection = () => {
    if (activeTool !== 'select') return;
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
      docId,
      pageNumber,
      selectedText,
      rects,
      anchorRect,
    });
  };

  const strokeScale = Math.min(pageDims.width, pageDims.height) / 600;
  const getTextSize = () =>
    bodyTextSize(
      Array.from(textLayerRef.current?.querySelectorAll('span') ?? [], (span) => ({
        size: parseFloat(getComputedStyle(span).fontSize) / strokeScale,
        length: span.textContent?.trim().length ?? 0,
      })),
    );

  /** Ctrl/Cmd + click follows a link, as a plain click is for selecting text. A finger has no Ctrl: a tap does. */
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const isTouch = (e.nativeEvent as PointerEvent).pointerType === 'touch';
    if (activeTool !== 'select' || !(e.ctrlKey || e.metaKey || isTouch)) return;
    const { left, top } = e.currentTarget.getBoundingClientRect();
    linkedPageAt(pdfDoc, pageNumber, (e.clientX - left) / scale, (e.clientY - top) / scale)
      .then((page) => page && onGoToPage(docId, page))
      .catch((err) => console.error(`Failed to follow a link on page ${pageNumber}:`, err));
  };

  return (
    <div
      data-page-number={pageNumber}
      ref={wrapperRef}
      className={`pdf-page-wrapper ${activeTool !== 'select' ? 'is-drawing-mode' : ''}`}
      style={
        {
          left: box.x * scale,
          top: box.y * scale,
          ...pageDims,
          '--scale-factor': scale,
        } as React.CSSProperties
      }
      // Later: a click on selected text only clears the selection after mouseup
      onMouseUp={() => setTimeout(readSelection)}
      onClick={handleClick}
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
        strokeScale={strokeScale}
        digits={4}
        strokes={pageStrokes}
        getTextSize={getTextSize}
        onAskRegion={(rect) => onAskAi({ pdfDoc, pageNumber, rect })}
        onPlaceNote={(pt, clientX, clientY) => {
          const clamp = (n: number) => +Math.max(0.02, Math.min(0.96, n)).toFixed(4);
          onPlaceNoteAt({
            docId,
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

      <div className="pdf-page-badge">
        Trang {pageNumber}
        {ocrState === 'reading' && ' · Đang đọc chữ...'}
        {ocrState === 'failed' && ' · Chưa đọc được chữ'}
      </div>
    </div>
  );
};

export const PdfPageCanvas = React.memo(PdfPageCanvasInner);
