import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  Highlighter,
  Plus,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AnnotationItem, ItemType, NormalizedRect, PdfDocument } from '../types/erd';
import { PdfPageCanvas } from './PdfPageCanvas';
import { extractSurroundingContext, getPagePlainText } from '../services/pdfService';

interface PdfWorkspaceProps {
  doc: PdfDocument;
  pdfDoc: PDFDocumentProxy;
  pageTextCache: Map<number, string>;
  annotations: AnnotationItem[];
  focusedPage: number | null;
  isScanning: boolean;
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
  onScanFlagged: () => Promise<void>;
}

interface PendingSelection {
  pageNumber: number;
  selectedText: string;
  rects: NormalizedRect[];
  anchorRect: DOMRect;
}

type FilterTab = 'all' | 'flagged' | 'highlight' | 'note';

const COLOR_OPTIONS = [
  { id: 'amber', label: 'Vàng', hex: '#fbbf24' },
  { id: 'emerald', label: 'Xanh lá', hex: '#34d399' },
  { id: 'sky', label: 'Xanh dương', hex: '#38bdf8' },
  { id: 'rose', label: 'Hồng', hex: '#fb7185' },
];

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  doc,
  pdfDoc,
  pageTextCache,
  annotations,
  focusedPage,
  isScanning,
  onCreateAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onScanFlagged,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1.25);
  const [ctrlWheelZoom, setCtrlWheelZoom] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('dekipdf_ctrl_wheel_zoom');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [currentPageInput, setCurrentPageInput] = useState('1');
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [composerMode, setComposerMode] = useState<ItemType | null>(null);
  const [draftInput, setDraftInput] = useState('');
  const [draftColor, setDraftColor] = useState('amber');
  const [draftFlagged, setDraftFlagged] = useState(true);

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [focusedAnnId, setFocusedAnnId] = useState<string | null>(null);
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem('dekipdf_ctrl_wheel_zoom', String(ctrlWheelZoom));
    } catch {
      // ignore
    }
  }, [ctrlWheelZoom]);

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
        <div className="pdf-toolbar">
          <div className="toolbar-group">
            <button
              type="button"
              className="btn-icon"
              onClick={() => setScale((s) => Math.max(0.5, +(s - 0.15).toFixed(2)))}
              title="Thu nhỏ"
            >
              <ZoomOut size={16} />
            </button>
            <button
              type="button"
              className="zoom-label-btn"
              onClick={() => setScale(1.25)}
              title="Nhấn để đặt lại 125%"
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={() => setScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)))}
              title="Phóng to"
            >
              <ZoomIn size={16} />
            </button>
            <label
              className={`zoom-option-toggle ${ctrlWheelZoom ? 'active' : ''}`}
              title="Cho phép giữ Ctrl + cuộn chuột trên trang PDF để phóng to/thu nhỏ"
            >
              <input
                type="checkbox"
                checked={ctrlWheelZoom}
                onChange={(e) => setCtrlWheelZoom(e.target.checked)}
              />
              <span>Ctrl + Cuộn</span>
            </label>
          </div>

          <div className="toolbar-group">
            <span className="toolbar-label">Trang</span>
            <input
              type="number"
              min={1}
              max={doc.total_pages}
              value={currentPageInput}
              onChange={(e) => setCurrentPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') jumpToPage(Number(currentPageInput));
              }}
              className="page-input"
            />
            <span className="toolbar-label">/ {doc.total_pages}</span>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => jumpToPage(Number(currentPageInput))}
            >
              Đi tới
            </button>
          </div>

          <button type="button" className="btn-secondary-sm" onClick={handleOpenPageNote}>
            <Plus size={15} /> Thêm Note trang
          </button>
        </div>

        {/* BR-01: Scanned PDF Warning Banner */}
        {!doc.has_text_layer && (
          <div className="br01-warning-banner">
            <AlertTriangle size={18} />
            <div>
              <strong>Cảnh báo Sprint 1 (BR-01):</strong> File PDF này có vẻ là dạng{' '}
              <em>ảnh scan (không có text layer)</em>. Sprint 1 chỉ hỗ trợ bôi đen trực tiếp trên
              PDF có text layer; bạn vẫn có thể dùng nút <strong>“Thêm Note trang”</strong> để ghi
              chú thủ công.
            </div>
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

      {/* Right Sidebar: Annotations & AI Scan CTA */}
      <aside className="annotation-sidebar">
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
            <Sparkles size={15} />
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
                <div
                  key={ann.id}
                  className={`annotation-card ${focusedAnnId === ann.id ? 'focused' : ''} ${ann.is_flagged ? 'flagged' : ''}`}
                  onClick={() => {
                    setFocusedAnnId(ann.id);
                    jumpToPage(ann.page_number);
                  }}
                >
                  <div className="ann-card-top">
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

                    <div className="ann-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`flag-toggle-btn ${ann.is_flagged ? 'active' : ''}`}
                        title={ann.is_flagged ? 'Tắt cờ (không quét AI)' : 'Cắm cờ để quét AI'}
                        onClick={() => onUpdateAnnotation(ann.id, { is_flagged: !ann.is_flagged })}
                      >
                        <Flag size={14} />
                      </button>
                      <button
                        type="button"
                        className="icon-danger-btn"
                        title="Xóa mục đánh dấu"
                        onClick={() => onDeleteAnnotation(ann.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {ann.selected_text && (
                    <div className="ann-selected-text">“{ann.selected_text}”</div>
                  )}

                  {isEditing ? (
                    <div className="ann-inline-edit" onClick={(e) => e.stopPropagation()}>
                      <textarea
                        rows={2}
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
                    <div
                      className="ann-user-input"
                      onClick={(e) => {
                        e.stopPropagation();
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
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
