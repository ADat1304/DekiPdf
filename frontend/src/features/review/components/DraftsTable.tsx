import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Cpu,
  Download,
  FolderPlus,
  Plus,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import type { ExtractionBatch, FlashcardDraft, PdfDocument, SourceType } from '../../../types/erd';

type SourceFilter = 'all' | 'selected' | SourceType | 'edited';

interface DraftsTableProps {
  doc: PdfDocument;
  latestBatch: ExtractionBatch | null;
  drafts: FlashcardDraft[];
  onChangeDraftText: (id: string, patch: Partial<FlashcardDraft>) => void;
  onFlushDraft: (id: string) => void;
  onToggleDraftSelection: (id: string, isSelected: boolean) => Promise<void>;
  onDeleteDraft: (id: string) => Promise<void>;
  onAddManualDraft: (term: string, definition: string, pageNumber: number | null) => Promise<void>;
  onToggleAllSelection: (selected: boolean) => Promise<void>;
  onSaveToFolder?: () => void;
  isExportOpen: boolean;
  onOpenExport: () => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  onBackToPdf: () => void;
}

export const DraftsTable: React.FC<DraftsTableProps> = ({
  doc,
  latestBatch,
  drafts,
  onChangeDraftText,
  onFlushDraft,
  onToggleDraftSelection,
  onDeleteDraft,
  onAddManualDraft,
  onToggleAllSelection,
  onSaveToFolder,
  isExportOpen,
  onOpenExport,
  onJumpToPdfPage,
  onBackToPdf,
}) => {
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTerm, setManualTerm] = useState('');
  const [manualDef, setManualDef] = useState('');
  const [manualPage, setManualPage] = useState('');

  const selectedCount = useMemo(() => drafts.filter((d) => d.is_selected).length, [drafts]);
  const allSelected = drafts.length > 0 && selectedCount === drafts.length;

  const filteredDrafts = useMemo(() => {
    return drafts.filter((d) => {
      if (filter === 'selected' && !d.is_selected) return false;
      if (filter === 'highlight' && d.source_type !== 'highlight') return false;
      if (filter === 'note' && d.source_type !== 'note') return false;
      if (filter === 'manual' && d.source_type !== 'manual') return false;
      if (filter === 'edited' && d.review_status !== 'edited') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!`${d.term} ${d.definition}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [drafts, filter, searchQuery]);

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTerm.trim() || !manualDef.trim()) return;
    const pNum = manualPage.trim() ? Math.max(1, Number(manualPage)) : null;
    await onAddManualDraft(manualTerm.trim(), manualDef.trim(), pNum);
    setManualTerm('');
    setManualDef('');
    setManualPage('');
    setShowManualForm(false);
  };

  return (
    <section className="review-pane">
      <div className="review-header-card">
        <div>
          <h2>Bảng Review &amp; Chỉnh Sửa Thẻ ({drafts.length})</h2>
          <div className="batch-meta-row">
            {latestBatch ? (
              <>
                <span className="meta-chip">
                  <Cpu size={12} /> Model: <strong>{latestBatch.ai_model}</strong>
                </span>
                <span className={`status-chip ${latestBatch.status}`}>
                  Batch: {latestBatch.status} ({latestBatch.flagged_count} mục)
                </span>
              </>
            ) : (
              <span className="meta-chip">Chưa có lượt quét AI nào cho tài liệu này</span>
            )}
          </div>
        </div>

        <div className="review-header-actions">
          <button type="button" className="btn-ghost-sm" onClick={onBackToPdf}>
            ← Quay lại đọc PDF
          </button>
          {onSaveToFolder && (
            <button
              type="button"
              className="btn-primary-sm"
              onClick={onSaveToFolder}
              title="Lưu bộ thẻ từ tài liệu PDF này vào thư mục"
            >
              <FolderPlus size={14} /> Lưu vào thư mục
            </button>
          )}
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => setShowManualForm((v) => !v)}
          >
            <Plus size={14} /> Thêm thẻ thủ công
          </button>
          <button
            type="button"
            className="btn-secondary-sm review-export-btn"
            aria-expanded={isExportOpen}
            aria-controls="export-sidebar"
            onClick={onOpenExport}
          >
            <Download size={14} /> Xuất file
          </button>
        </div>
      </div>

      {showManualForm && (
        <form className="manual-card-form" onSubmit={handleCreateManual}>
          <div className="manual-form-grid">
            <input
              type="text"
              aria-label="Thuật ngữ hoặc cấu trúc"
              placeholder="Term (Từ vựng / Cấu trúc)"
              value={manualTerm}
              onChange={(e) => setManualTerm(e.target.value)}
              required
            />
            <input
              type="text"
              aria-label="Định nghĩa hoặc giải thích"
              placeholder="Definition (Nghĩa / Giải thích)"
              value={manualDef}
              onChange={(e) => setManualDef(e.target.value)}
              required
            />
            <input
              type="number"
              min={1}
              max={doc.total_pages}
              aria-label="Số trang nguồn"
              placeholder="Trang"
              value={manualPage}
              onChange={(e) => setManualPage(e.target.value)}
              className="manual-page-input"
            />
          </div>
          <div className="manual-form-actions">
            <button type="button" className="btn-ghost-sm" onClick={() => setShowManualForm(false)}>
              Hủy
            </button>
            <button type="submit" className="btn-primary-sm">
              Thêm vào bảng Review
            </button>
          </div>
        </form>
      )}

      <div className="review-toolbar">
        <div className="filter-pills">
          {(
            [
              ['all', `Tất cả (${drafts.length})`],
              ['selected', `Đã chọn (${selectedCount})`],
              ['highlight', 'Highlight'],
              ['note', 'Note'],
              ['manual', 'Thủ công'],
              ['edited', 'Đã sửa'],
            ] as Array<[SourceFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`pill-btn ${filter === key ? 'active' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="review-right-tools">
          <div className="search-input-wrap compact">
            <Search size={14} />
            <input
              type="text"
              aria-label="Lọc thuật ngữ"
              placeholder="Lọc thuật ngữ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => void onToggleAllSelection(!allSelected)}
            disabled={drafts.length === 0}
          >
            {allSelected ? <CheckSquare size={15} /> : <Square size={15} />}
            {allSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
          </button>
        </div>
      </div>

      <div className="review-table-wrap">
        {filteredDrafts.length === 0 ? (
          <div className="empty-state-lg">
            <p>
              Chưa có thẻ nháp nào phù hợp bộ lọc. Hãy cắm cờ các Highlight/Note ở tab{' '}
              <strong>Đọc PDF</strong> rồi bấm <strong>Quét AI</strong>.
            </p>
            <button type="button" className="btn-primary-sm" onClick={onBackToPdf}>
              Mở màn hình đọc PDF
            </button>
          </div>
        ) : (
          <table className="review-table">
            <thead>
              <tr>
                <th style={{ width: '42px' }}>Xuất</th>
                <th style={{ width: '32%' }}>Thuật ngữ / Cấu trúc (Term)</th>
                <th>Định nghĩa / Giải thích (Definition)</th>
                <th style={{ width: '150px' }}>Đã có trong bộ thẻ</th>
                <th style={{ width: '110px' }}>Nguồn</th>
                <th style={{ width: '54px' }}></th>
              </tr>
            </thead>
            <tbody>
              {filteredDrafts.map((card) => (
                <tr key={card.id} className={!card.is_selected ? 'row-unselected' : ''}>
                  <td className="td-center">
                    <input
                      type="checkbox"
                      aria-label={`Xuất thẻ ${card.term}`}
                      checked={card.is_selected}
                      onChange={(e) => void onToggleDraftSelection(card.id, e.target.checked)}
                    />
                  </td>
                  <td>
                    <textarea
                      rows={2}
                      className="cell-textarea term-input"
                      value={card.term}
                      onChange={(e) =>
                        onChangeDraftText(card.id, {
                          term: e.target.value,
                          review_status: 'edited',
                        })
                      }
                      onBlur={() => onFlushDraft(card.id)}
                    />
                  </td>
                  <td>
                    <textarea
                      rows={2}
                      className="cell-textarea"
                      value={card.definition}
                      onChange={(e) =>
                        onChangeDraftText(card.id, {
                          definition: e.target.value,
                          review_status: 'edited',
                        })
                      }
                      onBlur={() => onFlushDraft(card.id)}
                    />
                  </td>
                  <td>
                    <div className="source-meta-cell">
                      {card.deck_names.map((name) => (
                        <span key={name} className="sync-badge done">
                          <CheckCircle2 size={11} /> {name}
                        </span>
                      ))}
                      {card.deck_names.length === 0 && <span className="review-badge">Chưa có</span>}
                    </div>
                  </td>
                  <td>
                    <div className="source-meta-cell">
                      <span className={`type-badge ${card.source_type}`}>{card.source_type}</span>
                      {card.page_number !== null && (
                        <button
                          type="button"
                          className="page-jump-pill"
                          onClick={() => onJumpToPdfPage(card.page_number!)}
                          title="Mở trang PDF nguồn"
                        >
                          Tr. {card.page_number}
                        </button>
                      )}
                      <span className={`review-badge ${card.review_status}`}>
                        {card.review_status === 'edited' ? 'Đã sửa' : 'Nháp AI'}
                      </span>
                    </div>
                  </td>
                  <td className="td-center">
                    <button
                      type="button"
                      className="icon-danger-btn"
                      title="Xóa thẻ này"
                      onClick={() => void onDeleteDraft(card.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
