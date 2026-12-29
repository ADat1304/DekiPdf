import React, { useEffect, useRef } from 'react';
import { Flag, Highlighter, StickyNote } from 'lucide-react';
import type { ItemType, NormalizedRect } from '../../../types/erd';

export interface PendingSelection {
  pageNumber: number;
  selectedText: string;
  rects: NormalizedRect[];
  anchorRect: DOMRect;
  notePosition?: { x: number; y: number };
}

const COLOR_OPTIONS = [
  { id: 'amber', label: 'Vàng', hex: '#fbbf24' },
  { id: 'emerald', label: 'Xanh lá', hex: '#34d399' },
  { id: 'sky', label: 'Xanh dương', hex: '#38bdf8' },
  { id: 'rose', label: 'Hồng', hex: '#fb7185' },
];

interface SelectionPopoverProps {
  pendingSelection: PendingSelection;
  composerMode: ItemType | null;
  draftTitle?: string;
  draftInput: string;
  draftColor: string;
  draftFlagged: boolean;
  onSelectComposerMode: (mode: ItemType) => void;
  onQuickHighlight: (flagged: boolean) => void;
  onChangeDraftTitle?: (value: string) => void;
  onChangeDraftInput: (value: string) => void;
  onChangeDraftColor: (color: string) => void;
  onChangeDraftFlagged: (flagged: boolean) => void;
  onSaveComposer: () => void;
  onCancel: () => void;
}

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  pendingSelection,
  composerMode,
  draftTitle = '',
  draftInput,
  draftColor,
  draftFlagged,
  onSelectComposerMode,
  onQuickHighlight,
  onChangeDraftTitle,
  onChangeDraftInput,
  onChangeDraftColor,
  onChangeDraftFlagged,
  onSaveComposer,
  onCancel,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  // A stray click must not throw away what was typed; that takes "Hủy"
  const hasDraft = Boolean(draftTitle.trim() || draftInput.trim());

  // Close on Esc or a press anywhere outside
  useEffect(() => {
    if (hasDraft) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onCancel();
    };
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    // capture phase: the ink layer stops propagation on note and text taps
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [hasDraft, onCancel]);

  return (
    <div
      ref={rootRef}
      className="selection-popover"
      style={{
        left: `${Math.max(12, Math.min(window.innerWidth - Math.min(352, window.innerWidth - 24), pendingSelection.anchorRect.left))}px`,
        top: `${Math.max(64, Math.min(window.innerHeight - 260, pendingSelection.anchorRect.bottom + 8))}px`,
      }}
    >
      {!composerMode ? (
        <div className="popover-quick-actions">
          <button
            type="button"
            className="popover-btn primary"
            onClick={() => onSelectComposerMode('highlight')}
          >
            <Highlighter size={14} /> Highlight + Nghĩa
          </button>
          <button
            type="button"
            className="popover-btn"
            onClick={() => onQuickHighlight(true)}
            title="Tạo highlight và cắm cờ ngay (AI tự bổ sung nghĩa nếu cần)"
          >
            <Flag size={14} /> Highlight &amp; Cắm cờ
          </button>
          <button
            type="button"
            className="popover-btn violet"
            onClick={() => onSelectComposerMode('note')}
          >
            <StickyNote size={14} /> Thêm Note
          </button>
          <button type="button" className="popover-btn close" onClick={onCancel}>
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

          {pendingSelection.selectedText ? (
            <div className="composer-selected-quote">“{pendingSelection.selectedText}”</div>
          ) : (
            composerMode === 'note' &&
            onChangeDraftTitle && (
              <input
                type="text"
                className="composer-title-input"
                aria-label="Tiêu đề hoặc từ khóa (tùy chọn)"
                placeholder="Tiêu đề / Từ khóa (tùy chọn, VD: Ngữ pháp đảo ngữ)..."
                value={draftTitle}
                onChange={(e) => onChangeDraftTitle(e.target.value)}
              />
            )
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
            onChange={(e) => onChangeDraftInput(e.target.value)}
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
                  onClick={() => onChangeDraftColor(c.id)}
                  title={c.label}
                />
              ))}
            </div>
          )}

          <label className="composer-flag-check">
            <input
              type="checkbox"
              checked={draftFlagged}
              onChange={(e) => onChangeDraftFlagged(e.target.checked)}
            />
            <Flag size={13} /> Cắm cờ để đưa vào quét AI tạo Flashcard
          </label>

          <div className="composer-actions">
            <button type="button" className="btn-ghost-sm" onClick={onCancel}>
              Hủy
            </button>
            <button
              type="button"
              className="btn-primary-sm"
              disabled={composerMode === 'note' && !draftInput.trim()}
              onClick={onSaveComposer}
            >
              Lưu mục đánh dấu
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
