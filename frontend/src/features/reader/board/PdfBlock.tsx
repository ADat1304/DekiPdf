import React, { useEffect, useRef, useState } from 'react';
import {
  CloudUpload,
  Download,
  FileMinus2,
  FilePlus2,
  FolderPlus,
  MinusCircle,
  MoreHorizontal,
  RotateCw,
  ScanText,
  Trash2,
} from 'lucide-react';
import type { AnnotationItem, InkStroke } from '../../../types/erd';
import { LoadingSpinner } from '../../../shared/components/ApiLoadingIndicator';
import { PdfPageCanvas } from '../components/PdfPageCanvas';
import type { InkTools } from '../components/InkLayer';
import type { BlockLayout } from './layout';
import type { BoardDoc } from './useBoardDocs';

/** Height of the title bar on screen; it does not zoom, so it can always be read and grabbed. */
export const HEADER_PX = 34;

const EMPTY_ANNOTATIONS: AnnotationItem[] = [];
const EMPTY_STROKES: InkStroke[] = [];
const EMPTY_IDS: string[] = [];

export const pageKey = (docId: string, page: number) => `${docId}:${page}`;

export interface BlockActions {
  onExport: () => void;
  onSaveToDrive?: () => void;
  onOcr: () => void;
  onSaveToFolder: () => void;
  onInsertPages: () => void;
  onDropPage: (page: number) => void;
  onClearPageInk: (page: number) => void;
  onRetry: () => void;
  onMove: (x: number, y: number) => void;
  onRemove: () => void;
}

/** PDF points per press of an arrow key. */
const KEY_STEP = 20;
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-KEY_STEP, 0],
  ArrowRight: [KEY_STEP, 0],
  ArrowUp: [0, -KEY_STEP],
  ArrowDown: [0, KEY_STEP],
};

interface PdfBlockProps {
  item: BoardDoc;
  layout: BlockLayout;
  isActive: boolean;
  /** The page the menu acts on. */
  currentPage: number;
  /** What is running for this PDF, shown in its title bar. */
  busy: string | undefined;
  renderedPages: Set<string>;
  renderScale: number;
  tools: Omit<InkTools, 'selectedInkIds'>;
  selection: { surfaceId: string; page: number; ids: string[] } | null;
  annotationsByPage: Map<string, AnnotationItem[]>;
  strokesByPage: Map<string, InkStroke[]>;
  pageHandlers: Pick<
    React.ComponentProps<typeof PdfPageCanvas>,
    | 'highlightedAnnotationId'
    | 'onTextSelected'
    | 'onPlaceNoteAt'
    | 'onSelectAnnotation'
    | 'onUpdateAnnotation'
  >;
  onActivate: (docId: string, page: number | null) => void;
  actions: BlockActions;
}

export const PdfBlock: React.FC<PdfBlockProps> = ({
  item,
  layout,
  isActive,
  currentPage,
  busy,
  renderedPages,
  renderScale,
  tools,
  selection,
  annotationsByPage,
  strokesByPage,
  pageHandlers,
  onActivate,
  actions,
}) => {
  const { scale } = tools;
  const { docId, doc, pdf, status } = item;
  const { box, pages } = layout;
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setIsMenuOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setIsMenuOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    // capture phase: the ink layer stops propagation on note and text taps
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [isMenuOpen]);

  /** How far the block is being dragged, in px; it is placed there on release. */
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const moveBy = (dx: number, dy: number) =>
    actions.onMove(Math.max(0, Math.round(item.x + dx)), Math.max(0, Math.round(item.y + dy)));

  const handleDragMove = (e: React.PointerEvent) => {
    const start = dragStartRef.current;
    if (!start) return;
    const x = e.clientX - start.x;
    const y = e.clientY - start.y;
    if (!drag && Math.hypot(x, y) < 4) return;
    setDrag({ x: Math.max(-item.x * scale, x), y: Math.max(-item.y * scale, y) });
  };

  const handleDragEnd = (e: React.PointerEvent) => {
    dragStartRef.current = null;
    if (drag && e.type === 'pointerup') moveBy(drag.x / scale, drag.y / scale);
    setDrag(null);
  };

  const runAndClose = (action: () => void) => () => {
    setIsMenuOpen(false);
    action();
  };

  const title = doc?.title ?? 'PDF';
  const contentTop = pages[0]?.y ?? box.y;
  const strokeCount = strokesByPage.get(pageKey(docId, currentPage))?.length ?? 0;

  return (
    <div
      className={`pdf-block ${isActive ? 'is-active' : ''} ${isMenuOpen || drag ? 'is-on-top' : ''}`}
      style={drag ? { transform: `translate(${drag.x}px, ${drag.y}px)` } : undefined}
      onPointerDownCapture={(e) => {
        const page = (e.target as Element).closest<HTMLElement>('[data-page-number]');
        onActivate(docId, page ? Number(page.dataset.pageNumber) : null);
      }}
    >
      <div
        className="pdf-block-track"
        style={{
          left: box.x * scale,
          top: contentTop * scale - HEADER_PX,
          width: box.width * scale,
          height: (box.y + box.height - contentTop) * scale + HEADER_PX,
        }}
      >
        <div className="pdf-block-header" style={{ height: HEADER_PX }}>
          <button
            type="button"
            className={`pdf-block-title ${drag ? 'is-dragging' : ''}`}
            title={`${title} · Kéo để dời`}
            aria-label={`${title}. Dùng phím mũi tên để dời khối.`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              dragStartRef.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            onKeyDown={(e) => {
              const step = ARROWS[e.key];
              if (!step) return;
              e.preventDefault();
              moveBy(...step);
            }}
          >
            {title}
          </button>
          {(busy || (status === 'loading' && pages.length > 0)) && (
            <LoadingSpinner size={14} label={busy} />
          )}
          {status === 'ready' && doc && !doc.has_text_layer && !busy && (
            <button
              type="button"
              className="pdf-block-ocr"
              title="File là ảnh scan, chưa bôi đen chữ được. Chạy OCR để nhận diện chữ."
              onClick={actions.onOcr}
            >
              <ScanText size={13} /> OCR
            </button>
          )}
          <div className="toolbar-more" ref={menuRef}>
            <button
              type="button"
              className="pdf-block-menu-btn"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-label={`Thao tác với ${title}`}
              title="Thêm thao tác"
              onClick={() => {
                onActivate(docId, null);
                setIsMenuOpen((v) => !v);
              }}
            >
              <MoreHorizontal size={16} />
            </button>
            {isMenuOpen && (
              <div className="toolbar-more-menu" role="menu">
                {status === 'ready' && doc && (
                  <>
                    <button type="button" role="menuitem" onClick={runAndClose(actions.onSaveToFolder)}>
                      <FolderPlus size={15} /> Lưu bộ thẻ
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={Boolean(busy)}
                      onClick={runAndClose(actions.onExport)}
                    >
                      <Download size={15} /> Tải PDF đã vẽ
                    </button>
                    {actions.onSaveToDrive && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(busy)}
                        onClick={runAndClose(actions.onSaveToDrive)}
                      >
                        <CloudUpload size={15} /> Lưu PDF lên Drive
                      </button>
                    )}
                    {!doc.has_text_layer && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(busy)}
                        onClick={runAndClose(actions.onOcr)}
                      >
                        <ScanText size={15} /> Chạy OCR nhận diện chữ
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={Boolean(busy)}
                      onClick={runAndClose(actions.onInsertPages)}
                    >
                      <FilePlus2 size={15} /> Chèn PDF hoặc ảnh
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      disabled={Boolean(busy) || doc.total_pages <= 1}
                      onClick={runAndClose(() => actions.onDropPage(currentPage))}
                    >
                      <FileMinus2 size={15} /> Bỏ trang {currentPage}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      disabled={strokeCount === 0}
                      onClick={runAndClose(() => actions.onClearPageInk(currentPage))}
                    >
                      <Trash2 size={15} /> Xóa nét vẽ trang {currentPage} ({strokeCount})
                    </button>
                  </>
                )}
                <button type="button" role="menuitem" onClick={runAndClose(actions.onRemove)}>
                  <MinusCircle size={15} /> Gỡ khỏi trang
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {pages.map((pageBox, i) => {
        const page = i + 1;
        const key = pageKey(docId, page);
        return status === 'ready' && pdf && renderedPages.has(key) ? (
          <PdfPageCanvas
            key={page}
            docId={docId}
            pdfDoc={pdf}
            pageNumber={page}
            box={pageBox}
            renderScale={renderScale}
            pageAnnotations={annotationsByPage.get(key) ?? EMPTY_ANNOTATIONS}
            pageStrokes={strokesByPage.get(key) ?? EMPTY_STROKES}
            {...tools}
            {...pageHandlers}
            selectedInkIds={
              selection?.surfaceId === docId && selection.page === page ? selection.ids : EMPTY_IDS
            }
          />
        ) : (
          <div
            key={page}
            data-page-number={page}
            className="pdf-page-wrapper"
            style={{
              left: pageBox.x * scale,
              top: pageBox.y * scale,
              width: pageBox.width * scale,
              height: pageBox.height * scale,
            }}
          >
            <div className="pdf-page-badge">Trang {page}</div>
          </div>
        );
      })}

      {(pages.length === 0 || status === 'error') && (
        <div
          className="pdf-page-wrapper pdf-block-state"
          role={status === 'error' ? 'alert' : undefined}
          style={{
            left: box.x * scale,
            top: contentTop * scale,
            width: box.width * scale,
            height: (pages[0]?.height ?? box.height) * scale,
          }}
        >
          {status === 'error' ? (
            <>
              <p>Không tải được PDF này. {item.error}</p>
              <button type="button" className="btn-primary-sm" onClick={actions.onRetry}>
                <RotateCw size={14} /> Thử lại
              </button>
            </>
          ) : (
            <LoadingSpinner size={24} label="Đang tải PDF..." />
          )}
        </div>
      )}
    </div>
  );
};
