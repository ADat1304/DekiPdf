import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Folder, Plus, Search, X } from 'lucide-react';
import type { VocabFolder } from '../../types/erd';
import { listVocabFoldersApi } from '../../shared/api';

interface AddDailyDeckModalProps {
  todayDate: string;
  targetDate?: string;
  onlyUnstarted?: boolean;
  existingDeckIds: string[];
  isSubmitting: boolean;
  onClose: () => void;
  onAddDeck: (vocabFileId: string) => Promise<void>;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export const AddDailyDeckModal: React.FC<AddDailyDeckModalProps> = ({
  todayDate,
  targetDate,
  onlyUnstarted = false,
  existingDeckIds,
  isSubmitting,
  onClose,
  onAddDeck,
}) => {
  const effectiveDate = targetDate || todayDate;
  const isFutureTarget = effectiveDate > todayDate;
  const [folders, setFolders] = useState<VocabFolder[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    void listVocabFoldersApi()
      .then((data) => {
        if (!cancelled) setFolders(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Không tải được thư mục từ vựng');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // showModal keeps Tab inside; closing before unmount gives the focus back to the page
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const existingSet = useMemo(() => new Set(existingDeckIds), [existingDeckIds]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return folders
      .map((folder) => {
        const files = folder.files.filter((f) => {
          if (existingSet.has(f.id)) return false;
          if (f.card_count <= 0) return false;
          if (onlyUnstarted) {
            const alreadyScheduled =
              Boolean(f.next_review_date) ||
              (f.srs_stage ?? 0) > 0 ||
              Boolean(f.last_completed_date);
            if (alreadyScheduled) return false;
          }
          if (!q) return true;
          return (
            f.name.toLowerCase().includes(q) || folder.name.toLowerCase().includes(q)
          );
        });
        return { folder, files };
      })
      .filter((g) => g.files.length > 0);
  }, [existingSet, folders, onlyUnstarted, query]);

  return (
    <dialog
      ref={dialogRef}
      className="dash-modal-backdrop"
      aria-labelledby="add-daily-deck-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dash-modal-scrim" aria-hidden="true" onClick={onClose} />
      <div className="dash-modal-dialog">
        <div className="dash-modal-header">
          <h2 id="add-daily-deck-title">
            {isFutureTarget
              ? `Lên lịch bài mới cho ngày ${formatShortDate(effectiveDate)}`
              : 'Thêm bài học vào hôm nay'}
          </h2>
          <button
            type="button"
            className="btn-icon dash-modal-close"
            aria-label="Đóng cửa sổ"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="dash-modal-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên bộ thẻ hoặc thư mục..."
            aria-label="Tìm bộ thẻ"
          />
        </div>

        <div className="dash-modal-body">
          {isLoading ? (
            <div className="dash-empty-inline">Đang tải danh sách bộ thẻ...</div>
          ) : error ? (
            <div className="dash-error-inline">{error}</div>
          ) : filteredGroups.length === 0 ? (
            <div className="dash-empty-inline">
              {query.trim()
                ? 'Không tìm thấy bộ thẻ phù hợp.'
                : onlyUnstarted
                  ? 'Không còn bộ thẻ mới nào chưa nằm trong lộ trình để lên lịch trước.'
                  : 'Tất cả bộ thẻ có từ vựng đều đã nằm trong lộ trình hôm nay (hoặc chưa có bộ thẻ nào).'}
            </div>
          ) : (
            filteredGroups.map(({ folder, files }) => (
              <div key={folder.id} className="dash-picker-group">
                <div className="dash-picker-folder">
                  <Folder size={13} aria-hidden="true" />
                  <span>{folder.name}</span>
                </div>
                <div className="dash-picker-list">
                  {files.map((file) => {
                    const isFuture =
                      Boolean(file.next_review_date) &&
                      (file.next_review_date as string) > todayDate;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        className="dash-picker-item"
                        disabled={isSubmitting}
                        onClick={() => void onAddDeck(file.id)}
                      >
                        <div className="dash-picker-item-main">
                          <span className="dash-picker-name">{file.name}</span>
                          <span className="dash-picker-meta">
                            {file.card_count} thẻ ·{' '}
                            {isFuture
                              ? `Hẹn ${formatShortDate(file.next_review_date)} (ôn sớm)`
                              : 'Bài mới'}
                          </span>
                        </div>
                        <span className="dash-picker-add-tag">
                          <Plus size={14} aria-hidden="true" /> Thêm
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </dialog>
  );
};
