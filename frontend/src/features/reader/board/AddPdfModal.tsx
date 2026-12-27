import React, { useRef, useState } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import { isManualDeckDoc, useDocuments } from '../../../app/providers/DocumentsProvider';
import { isPdfFile } from '../../../shared/utils/notebookFiles';
import { MAX_BOARD_DOCS } from './layout';

interface AddPdfModalProps {
  onBoard: Set<string>;
  /** Puts a saved PDF on the board; settles once it is loaded. */
  onAdd: (docId: string) => Promise<void>;
  onShow: (docId: string) => void;
  onClose: () => void;
}

const FULL = `Tối đa ${MAX_BOARD_DOCS} PDF mỗi trang.`;

const reason = (err: unknown) => (err instanceof Error ? err.message : 'Lỗi không xác định');

export const AddPdfModal: React.FC<AddPdfModalProps> = ({ onBoard, onAdd, onShow, onClose }) => {
  const { recentDocs, uploadPdf } = useDocuments();
  const [query, setQuery] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isBusy = progress !== null;
  const isFull = onBoard.size >= MAX_BOARD_DOCS;
  const words = query.trim().toLowerCase();
  const found = recentDocs.filter((d) => !isManualDeckDoc(d) && d.title.toLowerCase().includes(words));

  const addFiles = async (files: File[]) => {
    const problems: string[] = [];
    const here = new Set(onBoard);
    for (const [i, file] of files.entries()) {
      setProgress(`Đang thêm ${i + 1}/${files.length}: ${file.name}`);
      try {
        if (!isPdfFile(file)) throw new Error('Không phải file PDF.');
        if (here.size >= MAX_BOARD_DOCS) throw new Error(FULL);
        const doc = await uploadPdf(await file.arrayBuffer(), file.name);
        await onAdd(doc.id);
        here.add(doc.id);
      } catch (err) {
        problems.push(`${file.name}: ${reason(err)}`);
      }
    }
    setProgress(null);
    setFailed(problems);
    if (files.length > 0 && problems.length === 0) onClose();
  };

  const addSaved = async (docId: string, title: string) => {
    setProgress(`Đang thêm: ${title}`);
    setFailed([]);
    try {
      await onAdd(docId);
    } catch (err) {
      setFailed([`${title}: ${reason(err)}`]);
    }
    setProgress(null);
  };

  return (
    <dialog
      open
      className="modal-backdrop"
      aria-modal="true"
      aria-labelledby="add-pdf-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !isBusy) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3 id="add-pdf-title">Thêm PDF vào trang</h3>
          <button type="button" className="btn-icon" aria-label="Đóng" disabled={isBusy} onClick={onClose}>
            ✕
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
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
          className="btn-primary-sm"
          autoFocus
          disabled={isBusy || isFull}
          onClick={() => fileInputRef.current?.click()}
        >
          <FolderOpen size={15} /> Chọn từ máy
        </button>
        <p className="modal-desc" role="status">
          {progress ?? (isFull ? FULL : 'Chọn được nhiều file cùng lúc, hoặc lấy từ Thư viện bên dưới.')}
        </p>
        {failed.length > 0 && (
          <div className="add-pdf-failed" role="alert">
            Không thêm được:
            <ul>
              {failed.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}

        <input
          type="search"
          className="add-pdf-search"
          placeholder="Tìm trong Thư viện..."
          aria-label="Tìm trong Thư viện"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <ul className="add-pdf-list">
          {found.map((d) => (
            <li key={d.id}>
              <span className="add-pdf-name" title={d.title}>
                {d.title} <small>{d.total_pages} trang</small>
              </span>
              {onBoard.has(d.id) ? (
                <button type="button" className="btn-ghost-sm" disabled={isBusy} onClick={() => onShow(d.id)}>
                  Đã có · Xem
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={isBusy || isFull}
                  aria-label={`Thêm ${d.title}`}
                  onClick={() => void addSaved(d.id, d.title)}
                >
                  <Plus size={13} /> Thêm
                </button>
              )}
            </li>
          ))}
          {found.length === 0 && <li>Không có PDF nào phù hợp.</li>}
        </ul>
      </div>
    </dialog>
  );
};
