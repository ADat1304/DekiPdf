import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { PanelsTopLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import { useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';
import {
  createBoard,
  deleteBoard,
  listBoards,
  renameBoard,
  type BoardSummary,
} from '../../shared/api';

/** The server sends UTC without a suffix. */
export const openedAt = (utc: string) =>
  new Date(/Z|[+-]\d\d:\d\d$/.test(utc) ? utc : `${utc}Z`).toLocaleString('vi-VN');

export const BoardList: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { recentDocs } = useDocuments();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [toDelete, setToDelete] = useState<BoardSummary | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const showError = (err: unknown) =>
    pushToast('error', err instanceof Error ? err.message : 'Lỗi không xác định');

  // Deleting a PDF takes it off its boards, so the counts follow the library
  useEffect(() => {
    let cancelled = false;
    listBoards()
      .then((all) => {
        // A board made just to read one PDF opens through that PDF; it would only repeat the list below
        if (!cancelled) setBoards(all.filter((b) => !b.is_auto || b.document_count > 1 || b.has_ink));
      })
      .catch((err) => {
        if (!cancelled) showError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [recentDocs.length]);

  const handleCreate = async () => {
    setIsCreating(true);
    try {
      navigate(`/board/${(await createBoard('Trang ghi chú mới')).id}`);
    } catch (err) {
      showError(err);
      setIsCreating(false);
    }
  };

  const handleRename = async () => {
    const title = renaming?.title.trim();
    const board = boards?.find((b) => b.id === renaming?.id);
    setRenaming(null);
    if (!board || !title || title === board.title) return;
    try {
      await renameBoard(board.id, title);
      setBoards((prev) => prev && prev.map((b) => (b.id === board.id ? { ...b, title } : b)));
    } catch (err) {
      showError(err);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      await deleteBoard(toDelete.id);
      setBoards((prev) => prev && prev.filter((b) => b.id !== toDelete.id));
      setToDelete(null);
    } catch (err) {
      showError(err);
    }
    setIsDeleting(false);
  };

  return (
    <div className="recent-docs-card">
      <div className="board-list-head">
        <h3>Trang ghi chú{boards && ` (${boards.length})`}</h3>
        <button
          type="button"
          className="btn-primary-sm"
          disabled={isCreating}
          onClick={() => void handleCreate()}
        >
          <Plus size={14} /> Tạo trang
        </button>
      </div>
      <p className="recent-hint">
        Một trang lớn để đặt nhiều PDF cạnh nhau và viết ở khoảng trống xung quanh.
      </p>
      <div className="recent-docs-list">
        {boards?.map((b) => (
          <div key={b.id} className="recent-doc-item">
            <div className="recent-doc-info">
              {renaming?.id === b.id ? (
                <input
                  className="board-title-input"
                  aria-label="Tên trang ghi chú"
                  maxLength={255}
                  autoFocus
                  value={renaming.title}
                  onChange={(e) => setRenaming({ id: b.id, title: e.target.value })}
                  onBlur={() => void handleRename()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    else if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <div className="recent-doc-title-row">
                  <strong>{b.title}</strong>
                </div>
              )}
              <div className="recent-doc-meta">
                {b.document_count} PDF · Mở: {openedAt(b.last_opened_at)}
              </div>
            </div>
            <div className="recent-doc-actions">
              <button type="button" className="btn-primary-sm" onClick={() => navigate(`/board/${b.id}`)}>
                <PanelsTopLeft size={13} /> Mở trang
              </button>
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => setRenaming({ id: b.id, title: b.title })}
              >
                <Pencil size={13} /> Đổi tên
              </button>
              <button
                type="button"
                className="icon-danger-btn"
                title="Xóa trang ghi chú này"
                aria-label={`Xóa trang ghi chú ${b.title}`}
                onClick={() => setToDelete(b)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {toDelete && (
        <dialog
          open
          className="modal-backdrop"
          aria-modal="true"
          aria-labelledby="delete-board-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isDeleting) setToDelete(null);
          }}
        >
          <div className="modal-card">
            <div className="modal-header">
              <h3 id="delete-board-title">Xóa trang “{toDelete.title}”?</h3>
            </div>
            <p className="modal-desc">
              Chữ viết trên khoảng trống sẽ mất. Các file PDF và nét vẽ trên PDF vẫn còn.
            </p>
            <div className="modal-footer">
              <button
                type="button"
                className="btn-ghost-sm"
                autoFocus
                disabled={isDeleting}
                onClick={() => setToDelete(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn-primary-sm"
                disabled={isDeleting}
                onClick={() => void handleDelete()}
              >
                {isDeleting ? 'Đang xóa...' : 'Xóa trang'}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
};
