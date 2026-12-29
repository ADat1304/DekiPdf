import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Flag, Layers, Plus, Search, StickyNote, Trash2, X } from 'lucide-react';
import type { AnnotationItem } from '../../../types/erd';
import { isChangedSinceScan, needsScan } from '../needsScan';

type FilterTab = 'all' | 'flagged' | 'highlight' | 'note';

interface AnnotationsSidebarProps {
  annotations: AnnotationItem[];
  focusedAnnId: string | null;
  isScanning: boolean;
  /** Flashcards already made from this PDF */
  cardCount: number;
  currentPageNumber?: number;
  totalPages?: number;
  onFocusAnnotation: (id: string, pageNumber: number) => void;
  onUpdateAnnotation: (id: string, patch: Partial<AnnotationItem>) => Promise<void>;
  onDeleteAnnotation: (id: string) => void;
  onCreateQuickNote?: (payload: {
    pageNumber: number;
    title: string;
    content: string;
    isFlagged: boolean;
  }) => Promise<void>;
  onScanFlagged: () => Promise<void>;
  /** Closes the panel where it opens over the page (phones and tablets). */
  onClose: () => void;
}

export const AnnotationsSidebar: React.FC<AnnotationsSidebarProps> = ({
  annotations,
  focusedAnnId,
  isScanning,
  cardCount,
  currentPageNumber = 1,
  totalPages = 1,
  onFocusAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onCreateQuickNote,
  onScanFlagged,
  onClose,
}) => {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [showQuickNoteForm, setShowQuickNoteForm] = useState(false);
  const [quickNotePage, setQuickNotePage] = useState(currentPageNumber);
  const [quickNoteTitle, setQuickNoteTitle] = useState('');
  const [quickNoteContent, setQuickNoteContent] = useState('');
  const [quickNoteFlagged, setQuickNoteFlagged] = useState(true);
  const [isSavingQuickNote, setIsSavingQuickNote] = useState(false);

  // Bring the focused card into view (e.g. opened from a note pin on the page)
  useEffect(() => {
    if (!focusedAnnId) return;
    document
      .querySelector<HTMLElement>(`.annotation-card[data-ann-id="${CSS.escape(focusedAnnId)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focusedAnnId]);

  useEffect(() => {
    if (!showQuickNoteForm) {
      setQuickNotePage(currentPageNumber);
    }
  }, [currentPageNumber, showQuickNoteForm]);

  const handleSubmitQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateQuickNote || !quickNoteContent.trim() || isSavingQuickNote) return;
    setIsSavingQuickNote(true);
    try {
      const safePage = Math.max(1, Math.min(totalPages || 1, quickNotePage || currentPageNumber || 1));
      await onCreateQuickNote({
        pageNumber: safePage,
        title: quickNoteTitle.trim(),
        content: quickNoteContent.trim(),
        isFlagged: quickNoteFlagged,
      });
      setQuickNoteTitle('');
      setQuickNoteContent('');
      setShowQuickNoteForm(false);
    } finally {
      setIsSavingQuickNote(false);
    }
  };

  const flaggedCount = useMemo(
    () => annotations.filter((a) => a.is_flagged).length,
    [annotations],
  );

  const toScanCount = useMemo(() => annotations.filter(needsScan).length, [annotations]);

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

  return (
    <>
      <div className="sidebar-header">
        <div>
          <h3>Mục đánh dấu ({annotations.length})</h3>
          <p className="sidebar-subtitle">
            {flaggedCount > 0 && toScanCount === 0 ? (
              'Không còn mục mới để quét. Mở bảng thẻ để xem, sửa hoặc lưu vào bộ flashcard'
            ) : (
              <>
                Bật cờ <Flag size={12} className="inline-icon" /> trên mục muốn AI chuẩn hóa thành thẻ
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          className="btn-ai-scan"
          disabled={isScanning}
          onClick={() => void onScanFlagged()}
        >
          <Layers size={15} />
          {isScanning
            ? 'Đang quét AI...'
            : toScanCount === 0 && cardCount > 0
              ? `Xem thẻ (${cardCount})`
              : `Quét AI (${toScanCount})`}
        </button>
        <button
          type="button"
          className="mobile-sidebar-collapse-btn"
          aria-label="Đóng bảng đánh dấu"
          title="Đóng bảng để đọc tiếp"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div className="sidebar-filters">
        {onCreateQuickNote && (
          <div className="sidebar-quick-note-bar">
            <button
              type="button"
              className="btn-secondary-sm sidebar-add-note-btn"
              onClick={() => {
                setQuickNotePage(currentPageNumber);
                setShowQuickNoteForm((prev) => !prev);
              }}
            >
              <Plus size={14} />
              <StickyNote size={13} />
              <span>{showQuickNoteForm ? 'Đóng khung Note' : `Thêm Note nhanh (Trang ${currentPageNumber})`}</span>
            </button>

            {showQuickNoteForm && (
              <form className="sidebar-quick-note-form" onSubmit={(e) => void handleSubmitQuickNote(e)}>
                <div className="quick-note-top-row">
                  <input
                    type="text"
                    className="composer-title-input"
                    aria-label="Tiêu đề hoặc từ khóa (tùy chọn)"
                    placeholder="Tiêu đề / Từ khóa (tùy chọn)..."
                    value={quickNoteTitle}
                    onChange={(e) => setQuickNoteTitle(e.target.value)}
                  />
                  <label className="quick-note-page-field" title="Trang gắn Note">
                    <span>Tr.</span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, totalPages)}
                      value={quickNotePage}
                      onChange={(e) => setQuickNotePage(Number(e.target.value) || 1)}
                    />
                  </label>
                </div>
                <textarea
                  rows={3}
                  autoFocus
                  required
                  className="composer-textarea"
                  aria-label="Nội dung ghi chú"
                  placeholder="Nhập ghi chú, công thức ngữ pháp hoặc lưu ý (không cần chọn chữ trên PDF)..."
                  value={quickNoteContent}
                  onChange={(e) => setQuickNoteContent(e.target.value)}
                />
                <div className="quick-note-footer">
                  <label className="composer-flag-check">
                    <input
                      type="checkbox"
                      checked={quickNoteFlagged}
                      onChange={(e) => setQuickNoteFlagged(e.target.checked)}
                    />
                    <Flag size={12} /> Cắm cờ AI
                  </label>
                  <div className="quick-note-actions">
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => setShowQuickNoteForm(false)}
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      className="btn-primary-sm"
                      disabled={!quickNoteContent.trim() || isSavingQuickNote}
                    >
                      {isSavingQuickNote ? 'Đang lưu...' : 'Lưu Note'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}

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
        {filteredAnnotations.length === 0 && annotations.length > 0 ? (
          <div className="empty-state-sm">
            <p>Không có mục đánh dấu nào khớp.</p>
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => {
                setFilterTab('all');
                setSearchTerm('');
              }}
            >
              Xem tất cả ({annotations.length})
            </button>
          </div>
        ) : filteredAnnotations.length === 0 ? (
          <div className="empty-state-sm">
            Bôi đen từ/cụm từ trên trang PDF để tạo <strong>Highlight</strong> hoặc{' '}
            <strong>Note</strong>, sau đó bật cờ để quét AI.
          </div>
        ) : (
          filteredAnnotations.map((ann) => {
            const isModifiedAfterScan = !ann.in_deck && isChangedSinceScan(ann);
            const isEditing = editingAnnId === ann.id;

            return (
              <article
                key={ann.id}
                data-ann-id={ann.id}
                className={`annotation-card ${focusedAnnId === ann.id ? 'focused' : ''} ${ann.is_flagged ? 'flagged' : ''}`}
              >
                <div className="ann-card-top">
                  <button
                    type="button"
                    className="ann-jump-btn"
                    onClick={() => onFocusAnnotation(ann.id, ann.page_number)}
                  >
                    <div className="ann-badges">
                      <span className={`type-badge ${ann.item_type}`}>
                        {ann.item_type === 'highlight' ? 'Highlight' : 'Note'}
                      </span>
                      <span className="page-pill">Tr. {ann.page_number}</span>
                      {ann.in_deck && (
                        <span className="sync-badge done" title="Đã có thẻ trong bộ flashcard">
                          <CheckCircle2 size={11} /> Đã tạo thẻ
                        </span>
                      )}
                      {!ann.in_deck && ann.last_extracted_at && !isModifiedAfterScan && (
                        <span className="sync-badge scanned" title="Đã quét AI, chưa lưu vào bộ flashcard">
                          Đã quét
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
                      onClick={() => void onUpdateAnnotation(ann.id, { is_flagged: !ann.is_flagged })}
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
                    onClick={() => onFocusAnnotation(ann.id, ann.page_number)}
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
  );
};
