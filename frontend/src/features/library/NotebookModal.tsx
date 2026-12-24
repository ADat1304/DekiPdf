import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, FilePlus2, X } from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider';
import type { NotebookPart } from '../../services/notebook';
import { NOTEBOOK_ACCEPT } from '../../shared/utils/notebookFiles';

interface NotebookModalProps {
  initialFiles?: File[];
  /** Set when adding pages to an open document instead of making a new notebook. */
  insertInto?: { totalPages: number; currentPage: number; sizeBytes: number };
  /** Rejects with a message to show; the modal then stays open. `after` = page the new ones follow. */
  onSubmit: (parts: NotebookPart[], target: { name: string; after: number }) => Promise<void>;
  onClose: () => void;
}

const NO_FILES: File[] = [];
const toMb = (bytes: number) => (bytes ? Math.max(0.1, bytes / 1024 / 1024) : 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 });

export const NotebookModal: React.FC<NotebookModalProps> = ({
  initialFiles = NO_FILES,
  insertInto,
  onSubmit,
  onClose,
}) => {
  const maxMb = useAuth().backendInfo?.maxPdfMb ?? 0;
  const [parts, setParts] = useState<NotebookPart[]>([]);
  const [name, setName] = useState(() => initialFiles[0]?.name.replace(/\.[^.]+$/, '') ?? '');
  const [after, setAfter] = useState(insertInto?.currentPage ?? 0);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const startedRef = useRef(false);

  const addFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;
    setBusy('reading');
    setErrors([]);
    const failed: string[] = [];
    try {
      const { readPart } = await import('../../services/notebook');
      // One at a time: several camera photos decoded together can exhaust an iPad's memory
      for (const file of files) {
        try {
          const part = await readPart(file);
          setParts((prev) => [...prev, part]);
        } catch (err) {
          failed.push(err instanceof Error ? err.message : `Không đọc được "${file.name}".`);
        }
      }
    } catch {
      failed.push('Không tải được công cụ ghép file. Hãy kiểm tra mạng rồi thử lại.');
    }
    setErrors(failed);
    setBusy(null);
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void addFiles(initialFiles);
  }, [addFiles, initialFiles]);

  const move = (index: number, step: -1 | 1) =>
    setParts((prev) => {
      const next = [...prev];
      [next[index], next[index + step]] = [next[index + step], next[index]];
      return next;
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || parts.length === 0) return;
    setBusy('saving');
    setErrors([]);
    try {
      await onSubmit(parts, { name: name.trim(), after });
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Không ghép được, hãy thử lại.']);
    }
    setBusy(null);
  };

  const pageTotal = parts.reduce((sum, p) => sum + p.pageCount, 0);
  const sizeTotal = parts.reduce((sum, p) => sum + p.size, insertInto?.sizeBytes ?? 0);
  const isTooBig = maxMb > 0 && sizeTotal > maxMb * 1024 * 1024;
  const close = () => {
    if (busy !== 'saving') onClose();
  };

  return (
    <dialog
      open
      className="modal-backdrop"
      aria-modal="true"
      aria-labelledby="notebook-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <div className="modal-card notebook-modal">
        <div className="modal-header">
          <h3 id="notebook-modal-title">{insertInto ? 'Chèn trang' : 'Ghép thành một cuốn'}</h3>
          <button type="button" className="btn-icon" aria-label="Đóng" onClick={close} disabled={busy === 'saving'}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="settings-form">
          {insertInto ? (
            <label className="form-field">
              <span>Vị trí</span>
              <select value={after} onChange={(e) => setAfter(Number(e.target.value))} disabled={busy === 'saving'}>
                <option value={0}>Đầu cuốn</option>
                {insertInto.currentPage < insertInto.totalPages && (
                  <option value={insertInto.currentPage}>Sau trang {insertInto.currentPage} (đang xem)</option>
                )}
                <option value={insertInto.totalPages}>Cuối cuốn</option>
              </select>
            </label>
          ) : (
            <label className="form-field">
              <span>Tên</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
                disabled={busy === 'saving'}
              />
            </label>
          )}

          <ol className="notebook-parts" aria-label="Các file sẽ ghép">
            {parts.map((part, i) => (
              <li key={part.key}>
                <span className="notebook-part-name" title={part.name}>{part.name}</span>
                <span className="notebook-part-pages">{part.pageCount} trang</span>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Đưa ${part.name} lên`}
                  disabled={i === 0 || busy !== null}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Đưa ${part.name} xuống`}
                  disabled={i === parts.length - 1 || busy !== null}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={16} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Bỏ ${part.name}`}
                  disabled={busy !== null}
                  onClick={() => setParts((prev) => prev.filter((p) => p.key !== part.key))}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ol>

          <input
            ref={inputRef}
            type="file"
            accept={NOTEBOOK_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void addFiles(files);
            }}
          />
          <button
            type="button"
            className="btn-secondary-sm"
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
          >
            <FilePlus2 size={15} /> {busy === 'reading' ? 'Đang đọc file...' : 'Thêm PDF hoặc ảnh'}
          </button>

          <p className={`modal-desc ${isTooBig ? 'is-too-big' : ''}`}>
            {insertInto ? `Thêm ${pageTotal} trang` : `${pageTotal} trang`} · cả cuốn khoảng {toMb(sizeTotal)}
            {maxMb > 0 && ` / ${maxMb}`} MB
          </p>
          {errors.length > 0 && (
            <div className="notebook-errors" role="alert">
              {errors.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}

          <div className="modal-footer">
            <button type="button" className="btn-ghost-sm" onClick={close} disabled={busy === 'saving'}>
              Hủy
            </button>
            <button
              type="submit"
              className="btn-primary-sm"
              disabled={busy !== null || parts.length === 0 || (!insertInto && !name.trim())}
            >
              {busy === 'saving' ? 'Đang ghép...' : insertInto ? 'Chèn' : 'Ghép'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
