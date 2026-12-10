import React, { useState } from 'react';
import {
  CloudUpload,
  Download,
  Eraser,
  Highlighter,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import type { ActiveDrawTool } from '../../../types/erd';
import {
  formatShortcutLabel,
  type KeyboardShortcutsMap,
} from '../../../shared/constants/shortcuts';
import { CustomColorPicker } from './CustomColorPicker';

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

const ERASER_SIZE_PRESETS = [
  { label: 'Nhỏ', value: 1.8 },
  { label: 'Vừa', value: 3.2 },
  { label: 'Lớn', value: 5.5 },
];

interface DrawingToolsSidebarProps {
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  typewriterFontSize: number;
  shortcuts?: KeyboardShortcutsMap;
  currentPageNumber: number;
  currentPageStrokeCount: number;
  totalStrokeCount: number;
  totalHighlightCount?: number;
  canUndo: boolean;
  canRedo: boolean;
  isExportingPdf: boolean;
  isSavingDrivePdf?: boolean;
  onSelectTool: (tool: ActiveDrawTool) => void;
  onChangeDrawColor: (color: string) => void;
  onChangeStrokeWidth: (width: number) => void;
  onChangeTypewriterFontSize: (size: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearPageInk: (pageNumber: number) => void;
  onDownloadAnnotatedPdf: () => void;
  onSaveAnnotatedPdfToDrive?: () => void;
}

export const DrawingToolsSidebar: React.FC<DrawingToolsSidebarProps> = ({
  activeTool,
  drawColor,
  strokeWidth,
  typewriterFontSize,
  shortcuts,
  currentPageNumber,
  currentPageStrokeCount,
  totalStrokeCount,
  totalHighlightCount = 0,
  canUndo,
  canRedo,
  isExportingPdf,
  isSavingDrivePdf = false,
  onSelectTool,
  onChangeDrawColor,
  onChangeStrokeWidth,
  onChangeTypewriterFontSize,
  onUndo,
  onRedo,
  onClearPageInk,
  onDownloadAnnotatedPdf,
  onSaveAnnotatedPdfToDrive,
}) => {
  const [isColorPickerOpen, setIsColorPickerOpen] = useState(false);
  const isPresetColor = DRAW_COLORS.some((c) => c.hex === drawColor.toLowerCase());
  const showColorOptions =
    activeTool === 'pencil' || activeTool === 'highlighter' || activeTool === 'typewriter';
  const showSizeOptions = activeTool !== 'select' && activeTool !== 'note';

  return (
    <div className="tools-sidebar-body" role="tabpanel" aria-label="Công cụ vẽ và ghi chú PDF">
      <div className="tools-desktop-picker-group">
        <div className="tools-section">
          <div className="tools-section-title">Tương tác</div>
          <button
            type="button"
            className={`tool-choice-btn full ${activeTool === 'select' ? 'active' : ''}`}
            onClick={() => onSelectTool('select')}
          >
            <MousePointer2 size={15} />
            <span>Chọn chữ (Highlight / Note)</span>
            {shortcuts?.toolSelect && (
              <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolSelect)}</kbd>
            )}
          </button>
        </div>

        <div className="tools-section">
          <div className="tools-section-title">Draw</div>
          <div className="tool-choice-grid">
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'pencil' ? 'active' : ''}`}
              onClick={() => onSelectTool('pencil')}
            >
              <Pencil size={15} />
              <span>Pencil</span>
              {shortcuts?.toolPencil && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolPencil)}</kbd>
              )}
            </button>
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'highlighter' ? 'active' : ''}`}
              onClick={() => {
                onSelectTool('highlighter');
                if (drawColor === '#1c1917') onChangeDrawColor('#d97706');
              }}
            >
              <Highlighter size={15} />
              <span>Dạ quang</span>
              {shortcuts?.toolHighlighter && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolHighlighter)}</kbd>
              )}
            </button>
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'eraser' ? 'active' : ''}`}
              onClick={() => onSelectTool('eraser')}
            >
              <Eraser size={15} />
              <span>Eraser</span>
              {shortcuts?.toolEraser && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolEraser)}</kbd>
              )}
            </button>
          </div>
        </div>

        <div className="tools-section">
          <div className="tools-section-title">Hình khối &amp; Chữ</div>
          <div className="tool-choice-grid two-col">
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'rectangle' ? 'active' : ''}`}
              onClick={() => onSelectTool('rectangle')}
            >
              <Square size={15} />
              <span>Rectangle</span>
              {shortcuts?.toolRectangle && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolRectangle)}</kbd>
              )}
            </button>
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'typewriter' ? 'active' : ''}`}
              onClick={() => onSelectTool('typewriter')}
            >
              <Type size={15} />
              <span>Typewriter</span>
              {shortcuts?.toolTypewriter && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.toolTypewriter)}</kbd>
              )}
            </button>
            <button
              type="button"
              className={`tool-choice-btn ${activeTool === 'note' ? 'active' : ''}`}
              onClick={() => onSelectTool('note')}
            >
              <StickyNote size={15} />
              <span>Ghim Note</span>
              {shortcuts?.addPageNote && (
                <kbd className="tool-kbd">{formatShortcutLabel(shortcuts.addPageNote)}</kbd>
              )}
            </button>
          </div>
          {activeTool === 'note' && (
            <p className="tools-hint">
              Nhấn vào bất kỳ vị trí nào trên trang PDF để ghim Note mà không cần bôi đen chữ.
            </p>
          )}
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
      </div>

      {showColorOptions && (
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
                onClick={() => onChangeDrawColor(c.hex)}
              />
            ))}
            <button
              type="button"
              className={`tool-color-custom ${!isPresetColor || isColorPickerOpen ? 'active' : ''}`}
              title="Chọn màu khác"
              aria-label="Chọn màu tùy chỉnh"
              aria-expanded={isColorPickerOpen}
              onClick={() => setIsColorPickerOpen((prev) => !prev)}
            >
              <span
                className="tool-color-custom-dot"
                style={{ backgroundColor: drawColor }}
                aria-hidden="true"
              />
              <span>Khác</span>
            </button>
          </div>
          {isColorPickerOpen && (
            <CustomColorPicker
              value={drawColor}
              onChange={onChangeDrawColor}
              onClose={() => setIsColorPickerOpen(false)}
            />
          )}
        </div>
      )}

      {showSizeOptions &&
        (activeTool === 'typewriter' ? (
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
                  onClick={() => onChangeTypewriterFontSize(p.value)}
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
              onChange={(e) => onChangeTypewriterFontSize(Number(e.target.value))}
            />
          </div>
        ) : (
          <div className="tools-section">
            <div className="tools-section-row">
              <span className="tools-section-title">
                {activeTool === 'eraser' ? 'Độ dày tẩy' : 'Độ dày nét'}
              </span>
              <span className="tools-value-badge">{strokeWidth.toFixed(1)}</span>
            </div>
            <div className="tool-preset-row">
              {(activeTool === 'eraser' ? ERASER_SIZE_PRESETS : STROKE_WIDTH_PRESETS).map((p) => (
                <button
                  key={p.value}
                  type="button"
                  className={`pill-btn ${Math.abs(strokeWidth - p.value) < 0.2 ? 'active' : ''}`}
                  onClick={() => onChangeStrokeWidth(p.value)}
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
              aria-label={activeTool === 'eraser' ? 'Độ dày tẩy' : 'Độ dày nét vẽ'}
              className="tools-range"
              onChange={(e) => onChangeStrokeWidth(Number(e.target.value))}
            />
          </div>
        ))}

      <div className="tools-desktop-extras-group">
        <div className="tools-section">
          <div className="tools-section-title">Lịch sử &amp; Trang hiện tại</div>
          <div className="tool-history-row">
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={!canUndo}
              onClick={onUndo}
              title={`Hoàn tác${shortcuts?.undo ? ` (${formatShortcutLabel(shortcuts.undo)})` : ''}`}
            >
              <Undo2 size={14} /> Hoàn tác
            </button>
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={!canRedo}
              onClick={onRedo}
              title={`Làm lại${shortcuts?.redo ? ` (${formatShortcutLabel(shortcuts.redo)})` : ''}`}
            >
              <Redo2 size={14} /> Làm lại
            </button>
          </div>
          <button
            type="button"
            className="btn-ghost-sm tools-clear-page-btn"
            disabled={currentPageStrokeCount === 0}
            onClick={() => onClearPageInk(currentPageNumber)}
          >
            <Trash2 size={14} /> Xóa hết nét ở Trang {currentPageNumber} ({currentPageStrokeCount})
          </button>
        </div>

        <div className="tools-export-box">
          <button
            type="button"
            className="btn-primary-full"
            disabled={isExportingPdf || isSavingDrivePdf}
            onClick={onDownloadAnnotatedPdf}
          >
            <Download size={15} />
            {isExportingPdf
              ? 'Đang nhúng vào PDF...'
              : `Tải PDF kèm Highlight & Nét vẽ (${totalHighlightCount + totalStrokeCount})`}
          </button>
          {onSaveAnnotatedPdfToDrive && (
            <button
              type="button"
              className="btn-secondary-full"
              disabled={isExportingPdf || isSavingDrivePdf}
              onClick={onSaveAnnotatedPdfToDrive}
            >
              <CloudUpload size={15} />
              {isSavingDrivePdf ? 'Đang lưu lên Google Drive...' : 'Lưu bản có Highlight lên Drive'}
            </button>
          )}
          <p className="tools-hint">
            Nhúng toàn bộ Highlight bôi đen, nét vẽ, khung chữ nhật và chữ Typewriter vào bản sao{' '}
            <code>-annotated.pdf</code> (giữ nguyên file gốc sạch trong DekiPdf).
          </p>
        </div>
      </div>
    </div>
  );
};
