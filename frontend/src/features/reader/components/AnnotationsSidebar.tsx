import React, { useMemo, useState } from 'react';
import { CheckCircle2, Flag, Layers, Search, Trash2 } from 'lucide-react';
import type { AnnotationItem } from '../../../types/erd';

type FilterTab = 'all' | 'flagged' | 'highlight' | 'note';

interface AnnotationsSidebarProps {
  annotations: AnnotationItem[];
  focusedAnnId: string | null;
  isScanning: boolean;
  onFocusAnnotation: (id: string, pageNumber: number) => void;
  onUpdateAnnotation: (id: string, patch: Partial<AnnotationItem>) => Promise<void>;
  onDeleteAnnotation: (id: string) => Promise<void>;
  onScanFlagged: () => Promise<void>;
}

export const AnnotationsSidebar: React.FC<AnnotationsSidebarProps> = ({
  annotations,
  focusedAnnId,
  isScanning,
  onFocusAnnotation,
  onUpdateAnnotation,
  onDeleteAnnotation,
  onScanFlagged,
}) => {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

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

  return (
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
          onClick={() => void onScanFlagged()}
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
                    onClick={() => onFocusAnnotation(ann.id, ann.page_number)}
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
                      onClick={() => void onUpdateAnnotation(ann.id, { is_flagged: !ann.is_flagged })}
                    >
                      <Flag size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-danger-btn"
                      aria-label="Xóa mục đánh dấu"
                      title="Xóa mục đánh dấu"
                      onClick={() => void onDeleteAnnotation(ann.id)}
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
