import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  FileMinus2,
  FilePlus2,
  FolderPlus,
  Maximize2,
  MoreHorizontal,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface PdfToolbarProps {
  scale: number;
  totalPages: number;
  currentPageInput: string;
  onChangeScale: (updater: (prev: number) => number) => void;
  onResetScale: () => void;
  onFitWidth?: () => void;
  onChangePageInput: (value: string) => void;
  onPageInputFocusChange: (focused: boolean) => void;
  onJumpToPage: (pageNum: number) => void;
  onSaveToFolder?: () => void;
  currentPageNumber: number;
  currentPageStrokeCount: number;
  isExportingPdf: boolean;
  isSavingDrivePdf: boolean;
  onDownloadAnnotatedPdf: () => void;
  onSaveAnnotatedPdfToDrive?: () => void;
  onClearPageInk: (pageNumber: number) => void;
  onInsertPages: () => void;
  onDropPage: (pageNumber: number) => void;
}

export const PdfToolbar: React.FC<PdfToolbarProps> = ({
  scale,
  totalPages,
  currentPageInput,
  onChangeScale,
  onResetScale,
  onFitWidth,
  onChangePageInput,
  onPageInputFocusChange,
  onJumpToPage,
  onSaveToFolder,
  currentPageNumber,
  currentPageStrokeCount,
  isExportingPdf,
  isSavingDrivePdf,
  onDownloadAnnotatedPdf,
  onSaveAnnotatedPdfToDrive,
  onClearPageInk,
  onInsertPages,
  onDropPage,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsMenuOpen(false);
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setIsMenuOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    // capture phase: PdfPageCanvas stops propagation on note/typewriter taps
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [isMenuOpen]);

  const runAndClose = (action: () => void) => () => {
    setIsMenuOpen(false);
    action();
  };

  return (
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
    </div>

    <div className="toolbar-group toolbar-group-actions">
      {onSaveToFolder && (
        <button
          type="button"
          className="btn-primary-sm toolbar-save-btn"
          onClick={onSaveToFolder}
          title="Lưu các thẻ của tài liệu PDF này thành 1 bộ thẻ trong thư mục"
          aria-label="Lưu bộ thẻ"
        >
          <FolderPlus size={14} /> <span className="toolbar-action-label">Lưu bộ thẻ</span>
        </button>
      )}
      <div className="toolbar-more" ref={menuRef}>
        <button
          type="button"
          className="btn-icon toolbar-more-btn"
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          aria-label="Thêm thao tác"
          title="Thêm thao tác"
          onClick={() => setIsMenuOpen((v) => !v)}
        >
          <MoreHorizontal size={16} />
        </button>
        {isMenuOpen && (
          <div className="toolbar-more-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              disabled={isExportingPdf}
              onClick={runAndClose(onDownloadAnnotatedPdf)}
            >
              <Download size={15} /> {isExportingPdf ? 'Đang xuất...' : 'Tải PDF đã vẽ'}
            </button>
            {onSaveAnnotatedPdfToDrive && (
              <button
                type="button"
                role="menuitem"
                disabled={isSavingDrivePdf}
                onClick={runAndClose(onSaveAnnotatedPdfToDrive)}
              >
                <CloudUpload size={15} /> {isSavingDrivePdf ? 'Đang lưu...' : 'Lưu PDF lên Drive'}
              </button>
            )}
            <button type="button" role="menuitem" onClick={runAndClose(onInsertPages)}>
              <FilePlus2 size={15} /> Chèn PDF hoặc ảnh
            </button>
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              disabled={totalPages <= 1}
              onClick={runAndClose(() => onDropPage(currentPageNumber))}
            >
              <FileMinus2 size={15} /> Bỏ trang {currentPageNumber}
            </button>
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              disabled={currentPageStrokeCount === 0}
              onClick={runAndClose(() => onClearPageInk(currentPageNumber))}
            >
              <Trash2 size={15} /> Xóa nét vẽ trang {currentPageNumber} ({currentPageStrokeCount})
            </button>
          </div>
        )}
      </div>
    </div>
  </div>
  );
};
