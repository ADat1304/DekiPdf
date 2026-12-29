import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, X } from 'lucide-react';
import type { EscapeStrategy, ExportFormat, ExportPreset, FlashcardDraft } from '../../../types/erd';
import {
  buildDelimitedPreview,
  detectDelimiterConflicts,
  formatDelimiterLabel,
  unescapeDelimiter,
} from '../../../utils/exportUtils';
import { SlidingPillTabs } from '../../../shared/components/SlidingPillTabs';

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

interface ExportConfigSidebarProps {
  selectedDrafts: FlashcardDraft[];
  presets: ExportPreset[];
  activePreset: ExportPreset;
  isExporting: boolean;
  /** Phones and tablets only: there it is a sheet over the table. Wide screens always show it. */
  isOpen: boolean;
  onClose: () => void;
  onSelectPreset: (presetId: string) => Promise<void>;
  onUpdateActivePreset: (patch: Partial<ExportPreset>, debounced?: boolean) => void;
  onFlushPresetUpdate: () => void;
  onSaveAsNewPreset: (name: string) => Promise<void>;
  onDownloadExport: () => Promise<void>;
}

export const ExportConfigSidebar: React.FC<ExportConfigSidebarProps> = ({
  selectedDrafts,
  presets,
  activePreset,
  isExporting,
  isOpen,
  onClose,
  onSelectPreset,
  onUpdateActivePreset,
  onFlushPresetUpdate,
  onSaveAsNewPreset,
  onDownloadExport,
}) => {
  const [copiedQuick, setCopiedQuick] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);

  const normalizedTermDelim = unescapeDelimiter(activePreset.term_def_delimiter);
  const normalizedCardDelim = unescapeDelimiter(activePreset.card_delimiter);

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

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleCopyQuizlet = async () => {
    if (selectedDrafts.length === 0) return;
    const text = buildDelimitedPreview(selectedDrafts, activePreset);
    await navigator.clipboard.writeText(text);
    setCopiedQuick(true);
    setTimeout(() => setCopiedQuick(false), 2000);
  };

  return (
    <aside
      id="export-sidebar"
      aria-label="Cấu hình xuất file"
      className={`export-sidebar ${isOpen ? 'is-mobile-open' : ''}`}
    >
      <div className="export-panel-header">
        <h3>Cấu hình Xuất File</h3>
        <span className="selected-counter">{selectedDrafts.length} thẻ được chọn</span>
        <button
          type="button"
          className="mobile-sidebar-collapse-btn"
          aria-label="Đóng cấu hình xuất file"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div className="form-field">
        <label>Mẫu cấu hình (EXPORT_PRESET)</label>
        <div className="preset-row">
          <select value={activePreset.id} onChange={(e) => void onSelectPreset(e.target.value)}>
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
        <SlidingPillTabs<ExportFormat>
          ariaLabel="Định dạng xuất file"
          size="sm"
          fullWidth
          activeId={activePreset.export_format}
          onChange={(fmt) => onUpdateActivePreset({ export_format: fmt })}
          items={[
            { id: 'xlsx', label: '.XLSX' },
            { id: 'txt', label: '.TXT' },
            { id: 'csv', label: '.CSV' },
          ]}
        />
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
                  className={`chip-btn ${normalizedTermDelim === opt.value ? 'active' : ''}`}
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
                normalizedTermDelim === '\t' ? '\\t' : activePreset.term_def_delimiter
              }
              onChange={(e) =>
                onUpdateActivePreset(
                  { term_def_delimiter: unescapeDelimiter(e.target.value) },
                  true,
                )
              }
              onBlur={onFlushPresetUpdate}
            />
          </div>

          <div className="form-field">
            <label>Phân tách giữa các Thẻ</label>
            <div className="chip-group">
              {CARD_DELIM_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`chip-btn ${normalizedCardDelim === opt.value ? 'active' : ''}`}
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
              value={normalizedCardDelim === '\n' ? '\\n' : activePreset.card_delimiter}
              onChange={(e) =>
                onUpdateActivePreset(
                  { card_delimiter: unescapeDelimiter(e.target.value) },
                  true,
                )
              }
              onBlur={onFlushPresetUpdate}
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
              <option value="quote">Bọc ngoặc kép &quot;...&quot; (Chuẩn CSV/Anki)</option>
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

      {delimiterConflicts.length > 0 && (
        <div className="br05-alert">
          <AlertTriangle size={16} />
          <div>
            <strong>Cảnh báo BR-05:</strong> Thẻ số{' '}
            <code>{delimiterConflicts.join(', ')}</code> có chứa ký tự trùng với delimiter (
            {formatDelimiterLabel(normalizedTermDelim)} /{' '}
            {formatDelimiterLabel(normalizedCardDelim)}). Đang áp dụng chế độ:{' '}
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
          onClick={() => void handleCopyQuizlet()}
        >
          {copiedQuick ? <Check size={16} /> : <Copy size={16} />}
          {copiedQuick ? 'Đã copy để dán vào Quizlet!' : 'Copy nhanh (Dán vào Quizlet)'}
        </button>
        <button
          type="button"
          className="btn-primary-full"
          disabled={selectedDrafts.length === 0 || isExporting}
          onClick={() => void onDownloadExport()}
        >
          <Download size={16} />
          {isExporting
            ? 'Đang tạo file...'
            : `Tải file .${activePreset.export_format.toUpperCase()}`}
        </button>
      </div>
    </aside>
  );
};
