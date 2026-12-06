import React, { useEffect, useRef } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import type { AnnotationItem } from '../types/erd';
import { computeSelectionRects } from '../services/pdfService';
import type { NormalizedRect } from '../types/erd';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  annotations: AnnotationItem[];
  highlightedAnnotationId: string | null;
  onTextSelected: (payload: {
    pageNumber: number;
    selectedText: string;
    rects: NormalizedRect[];
    anchorRect: DOMRect;
  }) => void;
  onSelectAnnotation: (id: string) => void;
}

const COLOR_MAP: Record<string, string> = {
  amber: 'rgba(251, 191, 36, 0.36)',
  emerald: 'rgba(52, 211, 153, 0.34)',
  sky: 'rgba(56, 189, 248, 0.34)',
  rose: 'rgba(251, 113, 133, 0.32)',
};

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  annotations,
  highlightedAnnotationId,
  onTextSelected,
  onSelectAnnotation,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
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
  }, [pdfDoc, pageNumber, scale]);

  const handleMouseUp = () => {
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

  const pageAnnotations = annotations.filter((a) => a.page_number === pageNumber);

  return (
    <div
      id={`pdf-page-${pageNumber}`}
      ref={wrapperRef}
      className="pdf-page-wrapper"
      onMouseUp={handleMouseUp}
    >
      <canvas ref={canvasRef} className="pdf-canvas" />

      {/* Saved Highlights & Note Overlays */}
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
                    left: `${((ann.anchor_json.rects[0]?.x ?? ann.anchor_json.notePosition?.x ?? 0.92) * 100)}%`,
                    top: `${((ann.anchor_json.rects[0]?.y ?? ann.anchor_json.notePosition?.y ?? 0.05) * 100)}%`,
                  }}
                >
                  {ann.is_flagged ? '⚑' : '✎'}
                </button>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* Selectable PDF.js Text Layer */}
      <div ref={textLayerRef} className="textLayer pdf-text-layer" />

      <div className="pdf-page-badge">Trang {pageNumber}</div>
    </div>
  );
};
