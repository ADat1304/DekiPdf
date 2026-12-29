import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ChevronLeft, ChevronRight, FilePlus2, Maximize, Pencil, ZoomIn, ZoomOut } from 'lucide-react';
import { MAX_SCALE, MIN_SCALE } from '../board/layout';

interface PdfToolbarProps {
  title: string;
  onRename: (title: string) => void;
  onAddPdf: () => void;
  scale: number;
  onZoomBy: (factor: number) => void;
  onResetScale: () => void;
  onFitAll: () => void;
  /** The PDF being read; null when the board has none. */
  active: { title: string; page: number; totalPages: number; isOnlyPdf: boolean } | null;
  onJumpToPage: (pageNum: number) => void;
}

export const ZOOM_STEP = 1.2;

export const PdfToolbar: React.FC<PdfToolbarProps> = ({
  title,
  onRename,
  onAddPdf,
  scale,
  onZoomBy,
  onResetScale,
  onFitAll,
  active,
  onJumpToPage,
}) => {
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [pageDraft, setPageDraft] = useState<string | null>(null);

  // The input belongs to one PDF; when another becomes active, what was typed no longer applies
  useEffect(() => setPageDraft(null), [active?.title]);

  const saveTitle = () => {
    const next = titleDraft?.trim();
    setTitleDraft(null);
    if (next && next !== title) onRename(next);
  };

  const goToTypedPage = () => {
    const page = Number(pageDraft);
    setPageDraft(null);
    if (active && Number.isInteger(page) && page >= 1 && page <= active.totalPages) onJumpToPage(page);
  };

  const percent = Math.round(scale * 100);

  return (
    <div className="pdf-toolbar" role="toolbar" aria-label="Công cụ trang ghi chú">
      <div className="toolbar-group toolbar-group-title">
        <Link to="/library" className="btn-icon toolbar-back-btn" aria-label="Về thư viện" title="Về thư viện">
          <ArrowLeft size={16} />
        </Link>
        {titleDraft === null ? (
          <button
            type="button"
            className="board-title-btn"
            title="Đổi tên trang ghi chú"
            aria-label={`Trang ghi chú ${title}, nhấn để đổi tên`}
            onClick={() => setTitleDraft(title)}
          >
            <span>{title}</span>
            <Pencil size={12} />
          </button>
        ) : (
          <input
            className="board-title-input"
            aria-label="Tên trang ghi chú"
            maxLength={255}
            autoFocus
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveTitle();
              else if (e.key === 'Escape') setTitleDraft(null);
            }}
          />
        )}
        <button type="button" className="btn-secondary-sm board-add-btn" title="Thêm PDF vào trang này" aria-label="Thêm PDF" onClick={onAddPdf}>
          <FilePlus2 size={14} /> <span className="toolbar-action-label">Thêm PDF</span>
        </button>
      </div>

      <div className="toolbar-group toolbar-group-zoom">
        <div className="toolbar-segmented" role="group" aria-label="Phóng to và thu nhỏ">
          <button
            type="button"
            className="btn-icon toolbar-seg-btn"
            onClick={() => onZoomBy(1 / ZOOM_STEP)}
            title="Thu nhỏ"
            aria-label="Thu nhỏ"
            disabled={scale <= MIN_SCALE}
          >
            <ZoomOut size={15} />
          </button>
          <button
            type="button"
            className="zoom-label-btn"
            onClick={onResetScale}
            title="Nhấn để về cỡ dễ đọc"
            aria-label={`Tỷ lệ hiển thị ${percent}%, nhấn để về cỡ dễ đọc`}
          >
            {percent}%
          </button>
          <button
            type="button"
            className="btn-icon toolbar-seg-btn"
            onClick={() => onZoomBy(ZOOM_STEP)}
            title="Phóng to"
            aria-label="Phóng to"
            disabled={scale >= MAX_SCALE}
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className="btn-icon toolbar-seg-btn"
            onClick={onFitAll}
            title="Vừa màn hình: xem toàn bộ trang ghi chú"
            aria-label="Vừa màn hình"
          >
            <Maximize size={14} />
          </button>
        </div>
      </div>

      {active && (
        <div className="toolbar-group toolbar-group-page">
          {/* With several PDFs side by side, say which one the page number is about */}
          {!active.isOnlyPdf && (
            <span className="toolbar-label toolbar-doc-name" title={active.title}>
              {active.title}
            </span>
          )}
          <button
            type="button"
            className="btn-icon toolbar-nav-btn"
            onClick={() => onJumpToPage(active.page - 1)}
            disabled={active.page <= 1}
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
              max={active.totalPages}
              value={pageDraft ?? active.page}
              aria-label="Số trang hiện tại"
              onBlur={() => pageDraft !== null && goToTypedPage()}
              onChange={(e) => setPageDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') goToTypedPage();
              }}
              className="page-input"
            />
            <span className="toolbar-label toolbar-page-total">/ {active.totalPages}</span>
          </label>
          <button
            type="button"
            className="btn-icon toolbar-nav-btn"
            onClick={() => onJumpToPage(active.page + 1)}
            disabled={active.page >= active.totalPages}
            title="Trang sau"
            aria-label="Trang sau"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  );
};
