import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import {
  createBoard,
  deleteBoard,
  listBoards,
  renameBoard,
  type BoardSummary,
} from '../../shared/api';

/** The server sends UTC without a suffix. */
export const openedAt = (utc: string) =>
  new Date(/Z|[+-]\d\d:\d\d$/.test(utc) ? utc : `${utc}Z`).toLocaleString('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  });

export const BoardList: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { recentDocs } = useDocuments();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [toDelete, setToDelete] = useState<BoardSummary | null>(null);

  const showError = (err: unknown) =>
    pushToast('error', err instanceof Error ? err.message : 'Lỗi không xác định');

  const load = useCallback(async (isStale: () => boolean = () => false) => {
    try {
      const all = await listBoards();
      if (isStale()) return;
      // A board made just to read one PDF opens through that PDF; it would only repeat the list below
      setBoards(all.filter((b) => !b.is_auto || b.document_count > 1 || b.has_ink));
      setHasFailed(false);
    } catch {
      if (!isStale()) setHasFailed(true);
    }
  }, []);

  // Deleting a PDF takes it off its boards, so the counts follow the library
  useEffect(() => {
    let cancelled = false;
    void load(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [load, recentDocs.length]);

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
    try {
      await deleteBoard(toDelete.id);
      setBoards((prev) => prev && prev.filter((b) => b.id !== toDelete.id));
      setToDelete(null);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <section className="recent-docs-card" aria-labelledby="boards-title">
      <div className="board-list-head">
        <h2 id="boards-title">Trang ghi chú{boards && ` (${boards.length})`}</h2>
        <button
          type="button"
          className="btn-secondary-sm"
          disabled={isCreating}
          onClick={() => void handleCreate()}
        >
          <Plus size={14} /> Tạo trang
        </button>
      </div>

      {hasFailed && !boards ? (
        <div className="recent-docs-error" role="alert">
          <p>Chưa tải được các trang ghi chú.</p>
          <button type="button" className="btn-secondary-sm" onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      ) : !boards ? (
        <p className="recent-hint" role="status">
          Đang tải trang ghi chú...
        </p>
      ) : boards.length === 0 ? (
        <p className="recent-hint">
          Một trang lớn để đặt nhiều PDF cạnh nhau và viết ở khoảng trống xung quanh.
        </p>
      ) : (
        <ul className="recent-docs-list">
          {boards.map((b) => (
            <li key={b.id} className="recent-doc-item">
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
                  <Link to={`/board/${b.id}`} className="recent-doc-link">
                    {b.title}
                  </Link>
                )}
                <div className="recent-doc-meta">
                  {b.document_count} PDF · Mở {openedAt(b.last_opened_at)}
                </div>
              </div>
              <div className="recent-doc-actions">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  aria-label={`Đổi tên ${b.title}`}
                  onClick={() => setRenaming({ id: b.id, title: b.title })}
                >
                  <Pencil size={14} /> Đổi tên
                </button>
                <button
                  type="button"
                  className="icon-danger-btn"
                  title="Xóa trang ghi chú này"
                  aria-label={`Xóa trang ghi chú ${b.title}`}
                  onClick={() => setToDelete(b)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {toDelete && (
        <ConfirmDialog
          title={`Xóa trang “${toDelete.title}”?`}
          confirmLabel="Xóa trang"
          busyLabel="Đang xóa..."
          onConfirm={handleDelete}
          onCancel={() => setToDelete(null)}
        >
          Chữ viết trên khoảng trống sẽ mất. Các file PDF và nét vẽ trên PDF vẫn còn.
        </ConfirmDialog>
      )}
    </section>
  );
};
