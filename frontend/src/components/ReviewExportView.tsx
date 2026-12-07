import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Copy,
  Cpu,
  Download,
  FolderPlus,
  Plus,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  EscapeStrategy,
  ExportFormat,
  ExportPreset,
  ExtractionBatch,
  FlashcardDraft,
  PdfDocument,
  SourceType,
} from '../types/erd';
import {
  buildDelimitedPreview,
  detectDelimiterConflicts,
  formatDelimiterLabel,
} from '../utils/exportUtils';

interface ReviewExportViewProps {
  doc: PdfDocument;
  latestBatch: ExtractionBatch | null;
  drafts: FlashcardDraft[];
  presets: ExportPreset[];
  activePreset: ExportPreset;
  isExporting: boolean;
  onUpdateDraft: (id: string, patch: Partial<FlashcardDraft>) => Promise<void>;
  onDeleteDraft: (id: string) => Promise<void>;
  onAddManualDraft: (term: string, definition: string, pageNumber: number | null) => Promise<void>;
  onToggleAllSelection: (selected: boolean) => Promise<void>;
  onSelectPreset: (presetId: string) => Promise<void>;
  onUpdateActivePreset: (patch: Partial<ExportPreset>) => Promise<void>;
  onSaveAsNewPreset: (name: string) => Promise<void>;
  onDownloadExport: () => Promise<void>;
  onSaveToFolder?: () => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  onBackToPdf: () => void;
}

type SourceFilter = 'all' | 'selected' | SourceType | 'edited';

const TERM_DELIM_OPTIONS = [
  { label: 'Tab (\\t)', value: '\t' },
  { label: 'Chấm phẩy (;)', value: ';' },
  { label: 'Gạch ngang (-)', value: '-' },
  { label: 'Hai chấm kép (::)', value: '::' },
  { label: 'Dấu phẩy (,)', value: ',' },
];

const CARD_DELIM_OPTIONS = [
  { label: 'Xuống dòng (\\n)', value: '\n' },
  { label: 'Hai chấm phẩy (;;)', value: ';;' },
  { label: 'Gạch đứng (|)', value: '|' },
];

export const ReviewExportView: React.FC<ReviewExportViewProps> = ({
  doc,
  latestBatch,
  drafts,
  presets,
  activePreset,
  isExporting,
  onUpdateDraft,
  onDeleteDraft,
  onAddManualDraft,
  onToggleAllSelection,
  onSelectPreset,
  onUpdateActivePreset,
  onSaveAsNewPreset,
  onDownloadExport,
  onSaveToFolder,
  onJumpToPdfPage,
  onBackToPdf,
}) => {
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTerm, setManualTerm] = useState('');
  const [manualDef, setManualDef] = useState('');
  const [manualPage, setManualPage] = useState('');
  const [copiedQuick, setCopiedQuick] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);

  const selectedDrafts = useMemo(
    () => drafts.filter((d) => d.is_selected),
    [drafts],
  );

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

  // BR-05 conflict detection for txt/csv formats
  const delimiterConflicts = useMemo(() => {
    if (activePreset.export_format === 'xlsx') return [];
    return detectDelimiterConflicts(
      selectedDrafts,
      activePreset.term_def_delimiter,
      activePreset.card_delimiter,
    );
  }, [selectedDrafts, activePreset]);

  const previewText = useMemo(() => {
    if (selectedDrafts.length === 0) return '';
    return buildDelimitedPreview(selectedDrafts.slice(0, 8), activePreset);
  }, [selectedDrafts, activePreset]);

  const handleCopyQuizlet = async () => {
    if (selectedDrafts.length === 0) return;
    const text = buildDelimitedPreview(selectedDrafts, activePreset);
    await navigator.clipboard.writeText(text);
    setCopiedQuick(true);
    setTimeout(() => setCopiedQuick(false), 2000);
  };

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

  const allSelected = drafts.length > 0 && selectedDrafts.length === drafts.length;

  return (
    <div className="review-export-grid">
      {/* Left: Review & Edit Flashcards */}
      <section className="review-pane">
        <div className="review-header-card">
          <div>
            <h2>Bảng Review & Chỉnh Sửa Thẻ ({drafts.length})</h2>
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
                ['selected', `Đã chọn (${selectedDrafts.length})`],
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
              onClick={() => onToggleAllSelection(!allSelected)}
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
                        checked={card.is_selected}
                        onChange={(e) =>
                          onUpdateDraft(card.id, { is_selected: e.target.checked })
                        }
                      />
                    </td>
                    <td>
                      <textarea
                        rows={2}
                        className="cell-textarea term-input"
                        value={card.term}
                        onChange={(e) =>
                          onUpdateDraft(card.id, {
                            term: e.target.value,
                            review_status: 'edited',
                          })
                        }
                      />
                    </td>
                    <td>
                      <textarea
                        rows={2}
                        className="cell-textarea"
                        value={card.definition}
                        onChange={(e) =>
                          onUpdateDraft(card.id, {
                            definition: e.target.value,
                            review_status: 'edited',
                          })
                        }
                      />
                    </td>
                    <td>
                      <div className="source-meta-cell">
                        <span className={`type-badge ${card.source_type}`}>
                          {card.source_type}
                        </span>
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
                        onClick={() => onDeleteDraft(card.id)}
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

      {/* Right: Export & Delimiter Configuration */}
      <aside className="export-sidebar">
        <div className="export-panel-header">
          <h3>Cấu hình Xuất File</h3>
          <span className="selected-counter">{selectedDrafts.length} thẻ được chọn</span>
        </div>

        <div className="form-field">
          <label>Mẫu cấu hình (EXPORT_PRESET)</label>
          <div className="preset-row">
            <select
              value={activePreset.id}
              onChange={(e) => onSelectPreset(e.target.value)}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setShowSavePreset((v) => !v)}
              title="Lưu thành preset mới"
            >
              + Lưu mẫu
            </button>
          </div>
          {showSavePreset && (
            <div className="save-preset-inline">
              <input
                type="text"
                aria-label="Tên preset mới"
                placeholder="Tên preset mới..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary-sm"
                disabled={!newPresetName.trim()}
                onClick={async () => {
                  await onSaveAsNewPreset(newPresetName.trim());
                  setNewPresetName('');
                  setShowSavePreset(false);
                }}
              >
                Lưu
              </button>
            </div>
          )}
        </div>

        <div className="form-field">
          <label>Định dạng xuất</label>
          <div className="format-segmented">
            {(['xlsx', 'txt', 'csv'] as ExportFormat[]).map((fmt) => (
              <button
                key={fmt}
                type="button"
                className={`seg-btn ${activePreset.export_format === fmt ? 'active' : ''}`}
                onClick={() => onUpdateActivePreset({ export_format: fmt })}
              >
                .{fmt.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {activePreset.export_format !== 'xlsx' && (
          <>
            <div className="form-field">
              <label>Phân tách Thuật ngữ – Định nghĩa</label>
              <div className="chip-group">
                {TERM_DELIM_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`chip-btn ${activePreset.term_def_delimiter === opt.value ? 'active' : ''}`}
                    onClick={() => onUpdateActivePreset({ term_def_delimiter: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="custom-delim-input"
                aria-label="Ký tự phân tách thuật ngữ và định nghĩa tùy chọn"
                placeholder="Hoặc nhập ký tự phân tách tùy chọn..."
                value={
                  activePreset.term_def_delimiter === '\t'
                    ? '\\t'
                    : activePreset.term_def_delimiter
                }
                onChange={(e) => onUpdateActivePreset({ term_def_delimiter: e.target.value })}
              />
            </div>

            <div className="form-field">
              <label>Phân tách giữa các Thẻ</label>
              <div className="chip-group">
                {CARD_DELIM_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={`chip-btn ${activePreset.card_delimiter === opt.value ? 'active' : ''}`}
                    onClick={() => onUpdateActivePreset({ card_delimiter: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                className="custom-delim-input"
                aria-label="Ký tự phân tách giữa các thẻ tùy chọn"
                placeholder="Hoặc nhập ký tự phân tách thẻ tùy chọn..."
                value={
                  activePreset.card_delimiter === '\n' ? '\\n' : activePreset.card_delimiter
                }
                onChange={(e) => onUpdateActivePreset({ card_delimiter: e.target.value })}
              />
            </div>

            <div className="form-field">
              <label>Xử lý trùng ký tự phân tách (BR-05)</label>
              <select
                value={activePreset.escape_strategy}
                onChange={(e) =>
                  onUpdateActivePreset({ escape_strategy: e.target.value as EscapeStrategy })
                }
              >
                <option value="quote">Bọc ngoặc kép "..." (Chuẩn CSV/Anki)</option>
                <option value="replace">Thay thế ký tự trùng (An toàn cho Quizlet)</option>
                <option value="warn_only">Chỉ cảnh báo, giữ nguyên text</option>
              </select>
            </div>
          </>
        )}

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={activePreset.include_header}
            onChange={(e) => onUpdateActivePreset({ include_header: e.target.checked })}
          />
          Bao gồm dòng tiêu đề (Term / Definition)
        </label>

        {/* BR-05 Delimiter Conflict Alert */}
        {delimiterConflicts.length > 0 && (
          <div className="br05-alert">
            <AlertTriangle size={16} />
            <div>
              <strong>Cảnh báo BR-05:</strong> Thẻ số{' '}
              <code>{delimiterConflicts.join(', ')}</code> có chứa ký tự trùng với delimiter (
              {formatDelimiterLabel(activePreset.term_def_delimiter)} /{' '}
              {formatDelimiterLabel(activePreset.card_delimiter)}). Đang áp dụng chế độ:{' '}
              <strong>{activePreset.escape_strategy}</strong>.
            </div>
          </div>
        )}

        {activePreset.export_format !== 'xlsx' && (
          <div className="preview-box-wrap">
            <div className="preview-header">
              <span>Xem trước chuỗi xuất ({Math.min(8, selectedDrafts.length)} thẻ đầu)</span>
            </div>
            <pre className="preview-code">
              {previewText || '(Chưa có thẻ nào được chọn)'}
            </pre>
          </div>
        )}

        <div className="export-cta-stack">
          <button
            type="button"
            className="btn-secondary-full"
            disabled={selectedDrafts.length === 0}
            onClick={handleCopyQuizlet}
          >
            {copiedQuick ? <Check size={16} /> : <Copy size={16} />}
            {copiedQuick ? 'Đã copy để dán vào Quizlet!' : 'Copy nhanh (Dán vào Quizlet)'}
          </button>
          <button
            type="button"
            className="btn-primary-full"
            disabled={selectedDrafts.length === 0 || isExporting}
            onClick={onDownloadExport}
          >
            <Download size={16} />
            {isExporting
              ? 'Đang tạo file...'
              : `Tải file .${activePreset.export_format.toUpperCase()}`}
          </button>
        </div>
      </aside>
    </div>
  );
};
