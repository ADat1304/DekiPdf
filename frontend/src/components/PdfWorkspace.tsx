import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Flag,
  FolderPlus,
  Highlighter,
  Layers,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  ScanText,
  Search,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ActiveDrawTool,
  AnnotationItem,
  InkPoint,
  InkStroke,
  InkTool,
  ItemType,
  NormalizedRect,
  PdfDocument,
} from '../types/erd';
import { PdfPageCanvas } from './PdfPageCanvas';
import { extractSurroundingContext, getPagePlainText } from '../services/pdfService';

interface PdfWorkspaceProps {
  doc: PdfDocument;
  pdfDoc: PDFDocumentProxy;
  pageTextCache: Map<number, string>;
  annotations: AnnotationItem[];
  inkStrokes: InkStroke[];
  focusedPage: number | null;
  ctrlWheelZoom: boolean;
  isScanning: boolean;
  isRunningOcr?: boolean;
  isExportingPdf?: boolean;
  onCreateAnnotation: (payload: {
    pageNumber: number;
    itemType: ItemType;
    selectedText: string | null;
    userInput: string | null;
    contextText: string | null;
    rects: NormalizedRect[];
    color: string;
    isFlagged: boolean;
  }) => Promise<void>;
  onUpdateAnnotation: (id: string, patch: Partial<AnnotationItem>) => Promise<void>;
  onDeleteAnnotation: (id: string) => Promise<void>;
  onCreateInkStroke: (payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  }) => Promise<InkStroke | null>;
  onUpdateInkStroke: (
    strokeId: string,
    patch: Partial<Pick<InkStroke, 'text_content' | 'color' | 'stroke_width'>>,
  ) => Promise<void>;
  onDeleteInkStroke: (strokeId: string) => Promise<void>;
  onClearPageInkStrokes: (pageNumber: number) => Promise<void>;
  onDownloadAnnotatedPdf: () => Promise<void>;
  onSaveToFolder?: () => void;
  onScanFlagged: () => Promise<void>;
  onRunOcr?: () => Promise<void>;
}

interface PendingSelection {
  pageNumber: number;
  selectedText: string;
  rects: NormalizedRect[];
  anchorRect: DOMRect;
}

type FilterTab = 'all' | 'flagged' | 'highlight' | 'note';
type SidebarTab = 'annotations' | 'tools';

const COLOR_OPTIONS = [
  { id: 'amber', label: 'Vàng', hex: '#fbbf24' },
  { id: 'emerald', label: 'Xanh lá', hex: '#34d399' },
  { id: 'sky', label: 'Xanh dương', hex: '#38bdf8' },
  { id: 'rose', label: 'Hồng', hex: '#fb7185' },
];

const DRAW_COLORS = [
  { label: 'Đen than', hex: '#1c1917' },
  { label: 'Đỏ', hex: '#dc2626' },
  { label: 'Xanh ngọc', hex: '#0f5c52' },
  { label: 'Xanh dương', hex: '#2563eb' },
  { label: 'Vàng cam', hex: '#d97706' },
  { label: 'Tím', hex: '#7c3aed' },
];

const STROKE_WIDTH_PRESETS = [
  { label: 'Mảnh', value: 1.8 },
  { label: 'Vừa', value: 3.2 },
  { label: 'Dày', value: 5.5 },
];

const FONT_SIZE_PRESETS = [
  { label: 'Nhỏ', value: 13 },
  { label: 'Vừa', value: 16 },
  { label: 'Lớn', value: 22 },
];

const TOOL_LABELS: Record<ActiveDrawTool, string> = {
  select: 'Chọn chữ',
  pencil: 'Pencil',
  highlighter: 'Dạ quang',
  eraser: 'Eraser',
  rectangle: 'Rectangle',
  typewriter: 'Typewriter',
};

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  doc,
  pdfDoc,
  pageTextCache,
  annotations,
  inkStrokes,
  focusedPage,
  ctrlWheelZoom,
  isScanning,
  isRunningOcr = false,
  isExportingPdf = false,
  onCreateAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onCreateInkStroke,
  onUpdateInkStroke,
  onDeleteInkStroke,
  onClearPageInkStrokes,
  onDownloadAnnotatedPdf,
  onSaveToFolder,
  onScanFlagged,
  onRunOcr,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1.25);
  const [currentPageInput, setCurrentPageInput] = useState('1');
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [composerMode, setComposerMode] = useState<ItemType | null>(null);
  const [draftInput, setDraftInput] = useState('');
  const [draftColor, setDraftColor] = useState('amber');
  const [draftFlagged, setDraftFlagged] = useState(true);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('annotations');
  const [activeTool, setActiveTool] = useState<ActiveDrawTool>('select');
  const [drawColor, setDrawColor] = useState('#1c1917');
  const [strokeWidth, setStrokeWidth] = useState(3.2);
  const [typewriterFontSize, setTypewriterFontSize] = useState(16);
  const [undoStack, setUndoStack] = useState<InkStroke[]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[]>([]);

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [focusedAnnId, setFocusedAnnId] = useState<string | null>(null);
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const handleCreateStrokeTracked = async (payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  }) => {
    const created = await onCreateInkStroke(payload);
    if (created) {
      setUndoStack((prev) => [...prev.slice(-39), created]);
      setRedoStack([]);
    }
  };

  const handleUndoStroke = async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, last]);
    await onDeleteInkStroke(last.id);
  };

  const handleRedoStroke = async () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((prev) => prev.slice(0, -1));
    const recreated = await onCreateInkStroke({
      page_number: last.page_number,
      tool: last.tool,
      color: last.color,
      stroke_width: last.stroke_width,
      opacity: last.opacity,
      points_json: last.points_json,
      text_content: last.text_content,
    });
    if (recreated) {
      setUndoStack((prev) => [...prev, recreated]);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape' && activeTool !== 'select' && !isInput) {
        setActiveTool('select');
        return;
      }
      if (isInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          void handleUndoStroke();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        if (redoStack.length > 0) {
          e.preventDefault();
          void handleRedoStroke();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, undoStack, redoStack]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (!ctrlWheelZoom || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const step = Math.abs(e.deltaY) < 40 ? 0.05 : 0.1;
      setScale((prev) => {
        const next = e.deltaY < 0 ? prev + step : prev - step;
        return Math.max(0.5, Math.min(2.5, +next.toFixed(2)));
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [ctrlWheelZoom]);

  React.useEffect(() => {
    if (focusedPage && focusedPage >= 1 && focusedPage <= doc.total_pages) {
      setCurrentPageInput(String(focusedPage));
      const el = document.getElementById(`pdf-page-${focusedPage}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [focusedPage, doc.total_pages]);

  const jumpToPage = (pageNum: number) => {
    const safePage = Math.max(1, Math.min(doc.total_pages, pageNum));
    setCurrentPageInput(String(safePage));
    const el = document.getElementById(`pdf-page-${safePage}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleOpenPageNote = () => {
    const pageNum = Math.max(1, Math.min(doc.total_pages, Number(currentPageInput) || 1));
    setPendingSelection({
      pageNumber: pageNum,
      selectedText: '',
      rects: [],
      anchorRect: new DOMRect(window.innerWidth / 2 - 160, 140, 320, 40),
    });
    setComposerMode('note');
    setDraftInput('');
    setDraftFlagged(true);
  };

  const handleSaveComposer = async (quickFlagOverride?: boolean) => {
    if (!pendingSelection || !composerMode) return;

    const pageText = await getPagePlainText(pdfDoc, pendingSelection.pageNumber, pageTextCache);
    const contextText = extractSurroundingContext(pageText, pendingSelection.selectedText);

    await onCreateAnnotation({
      pageNumber: pendingSelection.pageNumber,
      itemType: composerMode,
      selectedText: pendingSelection.selectedText || null,
      userInput: draftInput.trim() || null,
      contextText: contextText || null,
      rects: pendingSelection.rects,
      color: composerMode === 'highlight' ? draftColor : 'violet',
      isFlagged: quickFlagOverride ?? draftFlagged,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setComposerMode(null);
    setDraftInput('');
  };

  const handleQuickHighlight = async (flagged: boolean) => {
    if (!pendingSelection) return;
    const pageText = await getPagePlainText(pdfDoc, pendingSelection.pageNumber, pageTextCache);
    const contextText = extractSurroundingContext(pageText, pendingSelection.selectedText);

    await onCreateAnnotation({
      pageNumber: pendingSelection.pageNumber,
      itemType: 'highlight',
      selectedText: pendingSelection.selectedText,
      userInput: null,
      contextText: contextText || null,
      rects: pendingSelection.rects,
      color: draftColor,
      isFlagged: flagged,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setComposerMode(null);
  };

  const flaggedCount = useMemo(
    () => annotations.filter((a) => a.is_flagged).length,
    [annotations],
  );

  const filteredAnnotations = useMemo(() => {
    return annotations.filter((ann) => {
      if (filterTab === 'flagged' && !ann.is_flagged) return false;
      if (filterTab === 'highlight' && ann.item_type !== 'highlight') return false;
      if (filterTab === 'note' && ann.item_type !== 'note') return false;

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${ann.selected_text || ''} ${ann.user_input || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [annotations, filterTab, searchTerm]);

  const pageNumbers = useMemo(
    () => Array.from({ length: doc.total_pages }, (_, idx) => idx + 1),
    [doc.total_pages],
  );

  return (
    <div className="workspace-grid">
      {/* Left / Main PDF Reader */}
      <section className="pdf-reader-pane">
        <div className="pdf-toolbar" role="toolbar" aria-label="Công cụ trang PDF">
          <div className="toolbar-group toolbar-group-zoom">
            <div className="toolbar-segmented" role="group" aria-label="Phóng to và thu nhỏ">
              <button
                type="button"
                className="btn-icon toolbar-seg-btn"
                onClick={() => setScale((s) => Math.max(0.5, +(s - 0.15).toFixed(2)))}
                title="Thu nhỏ"
                aria-label="Thu nhỏ"
                disabled={scale <= 0.5}
              >
                <ZoomOut size={15} />
              </button>
              <button
                type="button"
                className="zoom-label-btn"
                onClick={() => setScale(1.25)}
                title="Nhấn để đặt lại 125%"
                aria-label={`Tỷ lệ hiển thị ${Math.round(scale * 100)}%, nhấn để đặt lại 125%`}
              >
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                className="btn-icon toolbar-seg-btn"
                onClick={() => setScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)))}
                title="Phóng to"
                aria-label="Phóng to"
                disabled={scale >= 2.5}
              >
                <ZoomIn size={15} />
              </button>
            </div>
          </div>

          <div className="toolbar-group toolbar-group-page">
            <button
              type="button"
              className="btn-icon toolbar-nav-btn"
              onClick={() => jumpToPage((Number(currentPageInput) || 1) - 1)}
              disabled={(Number(currentPageInput) || 1) <= 1}
              title="Trang trước"
              aria-label="Trang trước"
            >
              <ChevronLeft size={15} />
            </button>
            <label className="toolbar-page-field">
              <span className="toolbar-label">Trang</span>
              <input
                type="number"
                min={1}
                max={doc.total_pages}
                value={currentPageInput}
                aria-label="Số trang hiện tại"
                onChange={(e) => setCurrentPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') jumpToPage(Number(currentPageInput));
                }}
                className="page-input"
              />
              <span className="toolbar-label toolbar-page-total">/ {doc.total_pages}</span>
            </label>
            <button
              type="button"
              className="btn-icon toolbar-nav-btn"
              onClick={() => jumpToPage((Number(currentPageInput) || 1) + 1)}
              disabled={(Number(currentPageInput) || 1) >= doc.total_pages}
              title="Trang sau"
              aria-label="Trang sau"
            >
              <ChevronRight size={15} />
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => jumpToPage(Number(currentPageInput))}
            >
              Đi tới
            </button>
          </div>

          <div className="toolbar-group toolbar-group-actions">
            {activeTool !== 'select' && (
              <button
                type="button"
                className="toolbar-active-tool-pill"
                onClick={() => setActiveTool('select')}
                title="Nhấn hoặc bấm Esc để quay lại chế độ chọn chữ"
              >
                Đang dùng: <strong>{TOOL_LABELS[activeTool]}</strong> · Esc
              </button>
            )}
            {onSaveToFolder && (
              <button
                type="button"
                className="btn-primary-sm"
                onClick={onSaveToFolder}
                title="Lưu các thẻ của tài liệu PDF này thành 1 bộ thẻ trong thư mục"
              >
                <FolderPlus size={14} /> Lưu vào thư mục
              </button>
            )}
            <button type="button" className="btn-secondary-sm toolbar-note-btn" onClick={handleOpenPageNote}>
              <Plus size={15} /> Thêm Note trang
            </button>
          </div>
        </div>

        {/* BR-01: Scanned PDF Warning Banner + One-Click OCR */}
        {!doc.has_text_layer && (
          <div className="br01-warning-banner">
            <AlertTriangle size={18} />
            <div className="br01-warning-text">
              <strong>Phát hiện PDF scan ảnh (BR-01):</strong> File chưa có text layer để bôi đen
              trực tiếp. Bạn có thể chạy OCR tự động (Tesseract) để tạo lớp chữ, hoặc dùng nút{' '}
              <strong>“Thêm Note trang”</strong>.
            </div>
            {onRunOcr && (
              <button
                type="button"
                className="btn-primary-sm"
                disabled={isRunningOcr}
                onClick={onRunOcr}
              >
                <ScanText size={13} />
                {isRunningOcr ? 'Đang chạy OCR...' : 'Chạy OCR nhận diện chữ'}
              </button>
            )}
          </div>
        )}

        <div
          ref={scrollContainerRef}
          className="pdf-scroll-container"
          onScroll={() => {
            if (pendingSelection && !composerMode) setPendingSelection(null);
          }}
        >
          {pageNumbers.map((pageNum) => (
            <PdfPageCanvas
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              scale={scale}
              annotations={annotations}
              inkStrokes={inkStrokes}
              activeTool={activeTool}
              drawColor={drawColor}
              strokeWidth={strokeWidth}
              typewriterFontSize={typewriterFontSize}
              highlightedAnnotationId={focusedAnnId}
              onTextSelected={(sel) => {
                setPendingSelection(sel);
                setComposerMode(null);
                setDraftInput('');
                setDraftFlagged(true);
              }}
              onSelectAnnotation={(id) => {
                setFocusedAnnId(id);
              }}
              onCreateInkStroke={handleCreateStrokeTracked}
              onUpdateInkStroke={onUpdateInkStroke}
              onDeleteInkStroke={onDeleteInkStroke}
            />
          ))}
        </div>

        {/* Floating Selection Popover */}
        {pendingSelection && (
          <div
            className="selection-popover"
            style={{
              left: `${Math.max(16, Math.min(window.innerWidth - 360, pendingSelection.anchorRect.left))}px`,
              top: `${Math.max(72, Math.min(window.innerHeight - 280, pendingSelection.anchorRect.bottom + 8))}px`,
            }}
          >
            {!composerMode ? (
              <div className="popover-quick-actions">
                <button
                  type="button"
                  className="popover-btn primary"
                  onClick={() => setComposerMode('highlight')}
                >
                  <Highlighter size={14} /> Highlight + Nghĩa
                </button>
                <button
                  type="button"
                  className="popover-btn"
                  onClick={() => handleQuickHighlight(true)}
                  title="Tạo highlight và cắm cờ ngay (AI tự bổ sung nghĩa nếu cần)"
                >
                  <Flag size={14} /> Highlight & Cắm cờ
                </button>
                <button
                  type="button"
                  className="popover-btn violet"
                  onClick={() => setComposerMode('note')}
                >
                  <StickyNote size={14} /> Thêm Note
                </button>
                <button
                  type="button"
                  className="popover-btn close"
                  onClick={() => setPendingSelection(null)}
                >
                  ✕
                </button>
              </div>
            ) : (
              <div className="popover-composer">
                <div className="composer-header">
                  <span>
                    {composerMode === 'highlight'
                      ? 'Highlight Từ vựng / Cụm từ'
                      : 'Ghi chú Cấu trúc / Lưu ý'}
                  </span>
                  <span className="composer-page">Trang {pendingSelection.pageNumber}</span>
                </div>

                {pendingSelection.selectedText && (
                  <div className="composer-selected-quote">“{pendingSelection.selectedText}”</div>
                )}

                <textarea
                  autoFocus
                  rows={3}
                  className="composer-textarea"
                  aria-label={
                    composerMode === 'highlight'
                      ? 'Nghĩa tiếng Việt hoặc ghi chú cho Highlight'
                      : 'Nội dung ghi chú cấu trúc hoặc lưu ý'
                  }
                  placeholder={
                    composerMode === 'highlight'
                      ? 'Nhập nghĩa tiếng Việt / ghi chú (có thể bỏ trống để AI gợi ý từ ngữ cảnh)...'
                      : 'Nhập cấu trúc câu, mẹo làm bài hoặc lưu ý ngữ pháp (VD: Not only + aux + S + V: Đảo ngữ nhấn mạnh)...'
                  }
                  value={draftInput}
                  onChange={(e) => setDraftInput(e.target.value)}
                />

                {composerMode === 'highlight' && (
                  <div className="composer-colors">
                    <span>Màu:</span>
                    {COLOR_OPTIONS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`color-dot ${draftColor === c.id ? 'active' : ''}`}
                        style={{ backgroundColor: c.hex }}
                        onClick={() => setDraftColor(c.id)}
                        title={c.label}
                      />
                    ))}
                  </div>
                )}

                <label className="composer-flag-check">
                  <input
                    type="checkbox"
                    checked={draftFlagged}
                    onChange={(e) => setDraftFlagged(e.target.checked)}
                  />
                  <Flag size={13} /> Cắm cờ để đưa vào quét AI tạo Flashcard
                </label>

                <div className="composer-actions">
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={() => {
                      setPendingSelection(null);
                      setComposerMode(null);
                    }}
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    className="btn-primary-sm"
                    disabled={composerMode === 'note' && !draftInput.trim()}
                    onClick={() => handleSaveComposer()}
                  >
                    Lưu mục đánh dấu
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Right Sidebar: Annotations & Công cụ */}
      <aside className="annotation-sidebar">
        <div className="sidebar-mode-tabs" role="tablist" aria-label="Chế độ thanh bên">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'annotations'}
            className={`sidebar-mode-tab ${sidebarTab === 'annotations' ? 'active' : ''}`}
            onClick={() => setSidebarTab('annotations')}
          >
            <StickyNote size={14} />
            <span>Mục đánh dấu</span>
            <span className="sidebar-tab-count">{annotations.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'tools'}
            className={`sidebar-mode-tab ${sidebarTab === 'tools' ? 'active' : ''}`}
            onClick={() => setSidebarTab('tools')}
          >
            <Wrench size={14} />
            <span>Công cụ</span>
            {inkStrokes.length > 0 && <span className="sidebar-tab-count">{inkStrokes.length}</span>}
          </button>
        </div>

        {sidebarTab === 'tools' ? (
          <div className="tools-sidebar-body" role="tabpanel" aria-label="Công cụ vẽ và ghi chú PDF">
            <div className="tools-section">
              <div className="tools-section-title">Tương tác</div>
              <button
                type="button"
                className={`tool-choice-btn full ${activeTool === 'select' ? 'active' : ''}`}
                onClick={() => setActiveTool('select')}
              >
                <MousePointer2 size={15} />
                <span>Chọn chữ (Highlight / Note)</span>
              </button>
            </div>

            <div className="tools-section">
              <div className="tools-section-title">Draw</div>
              <div className="tool-choice-grid">
                <button
                  type="button"
                  className={`tool-choice-btn ${activeTool === 'pencil' ? 'active' : ''}`}
                  onClick={() => setActiveTool('pencil')}
                >
                  <Pencil size={15} />
                  <span>Pencil</span>
                </button>
                <button
                  type="button"
                  className={`tool-choice-btn ${activeTool === 'highlighter' ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTool('highlighter');
                    if (drawColor === '#1c1917') setDrawColor('#d97706');
                  }}
                >
                  <Highlighter size={15} />
                  <span>Dạ quang</span>
                </button>
                <button
                  type="button"
                  className={`tool-choice-btn ${activeTool === 'eraser' ? 'active' : ''}`}
                  onClick={() => setActiveTool('eraser')}
                >
                  <Eraser size={15} />
                  <span>Eraser</span>
                </button>
              </div>
            </div>

            <div className="tools-section">
              <div className="tools-section-title">Hình khối &amp; Chữ</div>
              <div className="tool-choice-grid two-col">
                <button
                  type="button"
                  className={`tool-choice-btn ${activeTool === 'rectangle' ? 'active' : ''}`}
                  onClick={() => setActiveTool('rectangle')}
                >
                  <Square size={15} />
                  <span>Rectangle</span>
                </button>
                <button
                  type="button"
                  className={`tool-choice-btn ${activeTool === 'typewriter' ? 'active' : ''}`}
                  onClick={() => setActiveTool('typewriter')}
                >
                  <Type size={15} />
                  <span>Typewriter</span>
                </button>
              </div>
              {activeTool === 'typewriter' && (
                <p className="tools-hint">
                  Nhấn vào vị trí bất kỳ trên trang PDF để gõ chữ, hoặc nhấn vào chữ đã viết để sửa.
                </p>
              )}
              {activeTool === 'eraser' && (
                <p className="tools-hint">
                  Nhấn hoặc kéo qua nét vẽ, khung chữ nhật hoặc chữ Typewriter để xóa.
                </p>
              )}
            </div>

            <div className="tools-section">
              <div className="tools-section-title">Màu sắc</div>
              <div className="tools-color-row">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    className={`tool-color-swatch ${drawColor.toLowerCase() === c.hex ? 'active' : ''}`}
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                    aria-label={c.label}
                    onClick={() => setDrawColor(c.hex)}
                  />
                ))}
                <label className="tool-color-custom" title="Chọn màu khác">
                  <input
                    type="color"
                    value={drawColor}
                    aria-label="Chọn màu tùy chỉnh"
                    onChange={(e) => setDrawColor(e.target.value)}
                  />
                  <span>Khác</span>
                </label>
              </div>
            </div>

            {activeTool === 'typewriter' ? (
              <div className="tools-section">
                <div className="tools-section-row">
                  <span className="tools-section-title">Cỡ chữ</span>
                  <span className="tools-value-badge">{typewriterFontSize}px</span>
                </div>
                <div className="tool-preset-row">
                  {FONT_SIZE_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`pill-btn ${typewriterFontSize === p.value ? 'active' : ''}`}
                      onClick={() => setTypewriterFontSize(p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={10}
                  max={32}
                  step={1}
                  value={typewriterFontSize}
                  aria-label="Cỡ chữ Typewriter"
                  className="tools-range"
                  onChange={(e) => setTypewriterFontSize(Number(e.target.value))}
                />
              </div>
            ) : (
              <div className="tools-section">
                <div className="tools-section-row">
                  <span className="tools-section-title">Độ dày nét</span>
                  <span className="tools-value-badge">{strokeWidth.toFixed(1)}</span>
                </div>
                <div className="tool-preset-row">
                  {STROKE_WIDTH_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`pill-btn ${Math.abs(strokeWidth - p.value) < 0.2 ? 'active' : ''}`}
                      onClick={() => setStrokeWidth(p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={0.5}
                  value={strokeWidth}
                  aria-label="Độ dày nét vẽ"
                  className="tools-range"
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                />
              </div>
            )}

            <div className="tools-section">
              <div className="tools-section-title">Lịch sử &amp; Trang hiện tại</div>
              <div className="tool-history-row">
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={undoStack.length === 0}
                  onClick={() => void handleUndoStroke()}
                  title="Hoàn tác (Ctrl+Z)"
                >
                  <Undo2 size={14} /> Hoàn tác
                </button>
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={redoStack.length === 0}
                  onClick={() => void handleRedoStroke()}
                  title="Làm lại (Ctrl+Y)"
                >
                  <Redo2 size={14} /> Làm lại
                </button>
              </div>
              {(() => {
                const pageNum = Math.max(1, Math.min(doc.total_pages, Number(currentPageInput) || 1));
                const pageStrokeCount = inkStrokes.filter((s) => s.page_number === pageNum).length;
                return (
                  <button
                    type="button"
                    className="btn-ghost-sm tools-clear-page-btn"
                    disabled={pageStrokeCount === 0}
                    onClick={() => void onClearPageInkStrokes(pageNum)}
                  >
                    <Trash2 size={14} /> Xóa hết nét ở Trang {pageNum} ({pageStrokeCount})
                  </button>
                );
              })()}
            </div>

            <div className="tools-export-box">
              <button
                type="button"
                className="btn-primary-full"
                disabled={isExportingPdf}
                onClick={() => void onDownloadAnnotatedPdf()}
              >
                <Download size={15} />
                {isExportingPdf ? 'Đang nhúng vào PDF...' : `Tải PDF đã vẽ (${inkStrokes.length})`}
              </button>
              <p className="tools-hint">
                Nhúng trực tiếp toàn bộ nét vẽ, khung chữ nhật và chữ Typewriter vào file PDF để mở trên iPad, Chrome hoặc Adobe.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="sidebar-header">
              <div>
                <h3>Mục đánh dấu ({annotations.length})</h3>
                <p className="sidebar-subtitle">
                  Bật cờ <Flag size={12} className="inline-icon" /> trên mục muốn AI chuẩn hóa thành thẻ
                </p>
              </div>
              <button
                type="button"
                className="btn-ai-scan"
                disabled={flaggedCount === 0 || isScanning}
                onClick={onScanFlagged}
              >
                <Layers size={15} />
                {isScanning ? 'Đang quét AI...' : `Quét AI (${flaggedCount})`}
              </button>
            </div>

        <div className="sidebar-filters">
          <div className="filter-pills">
            {(
              [
                ['all', `Tất cả (${annotations.length})`],
                ['flagged', `Cắm cờ (${flaggedCount})`],
                ['highlight', 'Highlight'],
                ['note', 'Note'],
              ] as Array<[FilterTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`pill-btn ${filterTab === key ? 'active' : ''}`}
                onClick={() => setFilterTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="search-input-wrap">
            <Search size={14} />
            <input
              type="text"
              aria-label="Tìm kiếm từ vựng hoặc ghi chú"
              placeholder="Tìm từ vựng hoặc ghi chú..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
        </div>

        <div className="annotation-list">
          {filteredAnnotations.length === 0 ? (
            <div className="empty-state-sm">
              Bôi đen từ/cụm từ trên trang PDF để tạo <strong>Highlight</strong> hoặc{' '}
              <strong>Note</strong>, sau đó bật cờ để quét AI.
            </div>
          ) : (
            filteredAnnotations.map((ann) => {
              const isModifiedAfterScan =
                Boolean(ann.last_extracted_at) && ann.updated_at > (ann.last_extracted_at || '');
              const isEditing = editingAnnId === ann.id;

              return (
                <article
                  key={ann.id}
                  className={`annotation-card ${focusedAnnId === ann.id ? 'focused' : ''} ${ann.is_flagged ? 'flagged' : ''}`}
                >
                  <div className="ann-card-top">
                    <button
                      type="button"
                      className="ann-jump-btn"
                      onClick={() => {
                        setFocusedAnnId(ann.id);
                        jumpToPage(ann.page_number);
                      }}
                    >
                      <div className="ann-badges">
                        <span className={`type-badge ${ann.item_type}`}>
                          {ann.item_type === 'highlight' ? 'Highlight' : 'Note'}
                        </span>
                        <span className="page-pill">Tr. {ann.page_number}</span>
                        {ann.last_extracted_at && !isModifiedAfterScan && (
                          <span className="sync-badge done" title="Đã quét AI">
                            <CheckCircle2 size={11} /> Đã quét
                          </span>
                        )}
                        {isModifiedAfterScan && (
                          <span className="sync-badge stale" title="Đã sửa sau lần quét gần nhất">
                            Cần quét lại
                          </span>
                        )}
                      </div>
                    </button>

                    <div className="ann-actions">
                      <button
                        type="button"
                        className={`flag-toggle-btn ${ann.is_flagged ? 'active' : ''}`}
                        aria-label={ann.is_flagged ? 'Tắt cờ' : 'Cắm cờ quét AI'}
                        title={ann.is_flagged ? 'Tắt cờ (không quét AI)' : 'Cắm cờ để quét AI'}
                        onClick={() => onUpdateAnnotation(ann.id, { is_flagged: !ann.is_flagged })}
                      >
                        <Flag size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-danger-btn"
                        aria-label="Xóa mục đánh dấu"
                        title="Xóa mục đánh dấu"
                        onClick={() => onDeleteAnnotation(ann.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {ann.selected_text && (
                    <button
                      type="button"
                      className="ann-jump-btn ann-selected-text"
                      onClick={() => {
                        setFocusedAnnId(ann.id);
                        jumpToPage(ann.page_number);
                      }}
                    >
                      “{ann.selected_text}”
                    </button>
                  )}

                  {isEditing ? (
                    <div className="ann-inline-edit">
                      <textarea
                        rows={2}
                        aria-label="Chỉnh sửa nghĩa hoặc ghi chú"
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                      />
                      <div className="inline-edit-actions">
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => setEditingAnnId(null)}
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          className="btn-primary-sm"
                          onClick={async () => {
                            await onUpdateAnnotation(ann.id, {
                              user_input: editingText.trim() || null,
                            });
                            setEditingAnnId(null);
                          }}
                        >
                          Lưu
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ann-user-input-btn"
                      onClick={() => {
                        setEditingAnnId(ann.id);
                        setEditingText(ann.user_input || '');
                      }}
                      title="Nhấn để sửa nghĩa / nội dung ghi chú"
                    >
                      {ann.user_input ? (
                        ann.user_input
                      ) : (
                        <span className="muted-placeholder">
                          + Nhấn để nhập nghĩa tiếng Việt (hoặc để trống cho AI gợi ý)
                        </span>
                      )}
                    </button>
                  )}
                </article>
              );
            })
          )}
        </div>
          </>
        )}
      </aside>
    </div>
  );
};
