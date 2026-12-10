import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FolderPlus,
  Maximize2,
  StickyNote,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ActiveDrawTool } from '../../../types/erd';

const TOOL_LABELS: Record<ActiveDrawTool, string> = {
  select: 'Chọn chữ',
  pencil: 'Pencil',
  highlighter: 'Dạ quang',
  eraser: 'Eraser',
  rectangle: 'Rectangle',
  typewriter: 'Typewriter',
  note: 'Ghim Note',
};

interface PdfToolbarProps {
  scale: number;
  totalPages: number;
  currentPageInput: string;
  activeTool: ActiveDrawTool;
  onChangeScale: (updater: (prev: number) => number) => void;
  onResetScale: () => void;
  onFitWidth?: () => void;
  onChangePageInput: (value: string) => void;
  onPageInputFocusChange: (focused: boolean) => void;
  onJumpToPage: (pageNum: number) => void;
  onResetTool: () => void;
  onSaveToFolder?: () => void;
  onOpenPageNote: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
}

export const PdfToolbar: React.FC<PdfToolbarProps> = ({
  scale,
  totalPages,
  currentPageInput,
  activeTool,
  onChangeScale,
  onResetScale,
  onFitWidth,
  onChangePageInput,
  onPageInputFocusChange,
  onJumpToPage,
  onResetTool,
  onSaveToFolder,
  onOpenPageNote,
  canUndo,
  onUndo,
}) => (
  <div className="pdf-toolbar" role="toolbar" aria-label="Công cụ trang PDF">
    <div className="toolbar-group toolbar-group-zoom">
      <div className="toolbar-segmented" role="group" aria-label="Phóng to và thu nhỏ">
        <button
          type="button"
          className="btn-icon toolbar-seg-btn"
          onClick={() => onChangeScale((s) => Math.max(0.25, +(s - 0.15).toFixed(2)))}
          title="Thu nhỏ"
          aria-label="Thu nhỏ"
          disabled={scale <= 0.25}
        >
          <ZoomOut size={15} />
        </button>
        <button
          type="button"
          className="zoom-label-btn"
          onClick={onResetScale}
          title="Nhấn để đặt lại tỷ lệ tự động"
          aria-label={`Tỷ lệ hiển thị ${Math.round(scale * 100)}%, nhấn để đặt lại tỷ lệ tự động`}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          className="btn-icon toolbar-seg-btn"
          onClick={() => onChangeScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)))}
          title="Phóng to"
          aria-label="Phóng to"
          disabled={scale >= 2.5}
        >
          <ZoomIn size={15} />
        </button>
        {onFitWidth && (
          <button
            type="button"
            className="btn-icon toolbar-seg-btn toolbar-fit-btn"
            onClick={onFitWidth}
            title="Vừa chiều rộng màn hình"
            aria-label="Vừa chiều rộng màn hình"
          >
            <Maximize2 size={14} />
          </button>
        )}
      </div>
    </div>

    <div className="toolbar-group toolbar-group-page">
      <button
        type="button"
        className="btn-icon toolbar-nav-btn"
        onClick={() => onJumpToPage((Number(currentPageInput) || 1) - 1)}
        disabled={(Number(currentPageInput) || 1) <= 1}
        title="Trang trước"
        aria-label="Trang trước"
      >
        <ChevronLeft size={15} />
      </button>
      <label className="toolbar-page-field">
        <span className="toolbar-label toolbar-page-prefix">Trang</span>
        <input
          type="number"
          min={1}
          max={totalPages}
          value={currentPageInput}
          aria-label="Số trang hiện tại"
          onFocus={() => onPageInputFocusChange(true)}
          onBlur={() => {
            onPageInputFocusChange(false);
            const parsed = Number(currentPageInput);
            if (Number.isFinite(parsed) && parsed >= 1 && parsed <= totalPages) {
              onJumpToPage(parsed);
            }
          }}
          onChange={(e) => onChangePageInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onJumpToPage(Number(currentPageInput));
          }}
          className="page-input"
        />
        <span className="toolbar-label toolbar-page-total">/ {totalPages}</span>
      </label>
      <button
        type="button"
        className="btn-icon toolbar-nav-btn"
        onClick={() => onJumpToPage((Number(currentPageInput) || 1) + 1)}
        disabled={(Number(currentPageInput) || 1) >= totalPages}
        title="Trang sau"
        aria-label="Trang sau"
      >
        <ChevronRight size={15} />
      </button>
      <button
        type="button"
        className="btn-ghost-sm toolbar-go-btn"
        onClick={() => onJumpToPage(Number(currentPageInput))}
      >
        Đi tới
      </button>
    </div>

    <div className="toolbar-group toolbar-group-actions">
      {activeTool !== 'select' && (
        <button
          type="button"
          className="toolbar-active-tool-pill"
          onClick={onResetTool}
          title="Nhấn hoặc bấm Esc để quay lại chế độ chọn chữ"
        >
          Đang dùng: <strong>{TOOL_LABELS[activeTool]}</strong> · Esc
        </button>
      )}
      {onUndo && canUndo && (
        <button
          type="button"
          className="btn-icon toolbar-mobile-undo-btn"
          onClick={onUndo}
          title="Hoàn tác nét vẽ gần nhất"
          aria-label="Hoàn tác nét vẽ gần nhất"
        >
          <Undo2 size={15} />
        </button>
      )}
      {onSaveToFolder && (
        <button
          type="button"
          className="btn-primary-sm toolbar-save-btn"
          onClick={onSaveToFolder}
          title="Lưu các thẻ của tài liệu PDF này thành 1 bộ thẻ trong thư mục"
          aria-label="Lưu vào thư mục"
        >
          <FolderPlus size={14} /> <span className="toolbar-action-label">Lưu vào thư mục</span>
        </button>
      )}
      <button
        type="button"
        className={`btn-secondary-sm toolbar-note-btn ${activeTool === 'note' ? 'active' : ''}`}
        onClick={onOpenPageNote}
        title={
          activeTool === 'note'
            ? 'Đang ở chế độ ghim Note — bấm vào vị trí bất kỳ trên PDF để đặt Note (Esc để thoát)'
            : 'Bật chế độ Ghim Note: bấm vào bất kỳ vị trí nào trên trang PDF để tạo Note không cần chọn chữ'
        }
        aria-label="Ghim Note lên trang"
        aria-pressed={activeTool === 'note'}
      >
        <StickyNote size={15} />{' '}
        <span className="toolbar-action-label">
          {activeTool === 'note' ? 'Đang ghim Note...' : 'Ghim Note'}
        </span>
      </button>
    </div>
  </div>
);
