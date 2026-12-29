import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BookOpen, FileSpreadsheet, FolderOpen, GraduationCap, Trash2 } from 'lucide-react';
import type { DocumentSummary } from '../../types/erd';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { ConfirmDialog } from '../../shared/components/ConfirmDialog';
import { BoardList, openedAt } from './BoardList';
import { NOTEBOOK_ACCEPT } from '../../shared/utils/notebookFiles';

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;

/** What there is to know about a document; counts of nothing are left out. */
const describe = (d: DocumentSummary) =>
  [
    !isManualDeckDoc(d) && `${d.total_pages} trang`,
    !isManualDeckDoc(d) && formatSize(d.file_size_bytes),
    d.annotation_count > 0 &&
      `${d.annotation_count} đánh dấu${d.flagged_count > 0 ? ` (${d.flagged_count} cờ)` : ''}`,
    d.draft_count > 0 && `${d.draft_count} thẻ`,
    `Mở ${openedAt(d.last_opened_at)}`,
  ]
    .filter(Boolean)
    .join(' · ');

export const LibraryPage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [toDelete, setToDelete] = useState<DocumentSummary | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  const {
    recentDocs,
    docsStatus,
    isUploadingPdf,
    clearActiveDoc,
    refreshRecentDocs,
    openFiles,
    loadSamplePdf,
    deleteSavedDocument,
  } = useDocuments();

  useEffect(() => {
    clearActiveDoc();
    void refreshRecentDocs();
  }, [clearActiveDoc, refreshRecentDocs]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await openFiles(files);
  };

  const handleRetry = async () => {
    setIsRetrying(true);
    await refreshRecentDocs();
    setIsRetrying(false);
  };

  return (
    <div className="welcome-screen">
      <input
        ref={fileInputRef}
        type="file"
        accept={NOTEBOOK_ACCEPT}
        multiple
        hidden
        onChange={handleFileChange}
      />

      <div className="workspace-home-header">
        <h1>Thư viện PDF &amp; Sổ từ vựng</h1>
        <div className="workspace-home-buttons">
          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploadingPdf}
          >
            <FolderOpen size={15} /> Chọn PDF hoặc ảnh
          </button>
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => void loadSamplePdf()}
            disabled={isUploadingPdf}
          >
            <BookOpen size={15} /> Mở PDF mẫu
          </button>
        </div>
      </div>

      <BoardList />

      <section className="recent-docs-card" aria-labelledby="docs-title">
        <h2 id="docs-title">Tài liệu đã lưu{docsStatus === 'ready' && ` (${recentDocs.length})`}</h2>
        {docsStatus === 'loading' ? (
          <p className="recent-hint" role="status">
            Đang tải danh sách tài liệu...
          </p>
        ) : docsStatus === 'error' ? (
          <div className="recent-docs-error" role="alert">
            <p>
              <strong>Chưa tải được danh sách tài liệu.</strong> Các file đã lưu không bị ảnh hưởng. Hãy
              kiểm tra mạng rồi thử lại.
            </p>
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={isRetrying}
              onClick={() => void handleRetry()}
            >
              {isRetrying ? 'Đang tải lại...' : 'Thử lại'}
            </button>
          </div>
        ) : recentDocs.length === 0 ? (
          <p className="recent-hint">
            Chưa có tài liệu nào. Chọn một file PDF để đọc, đánh dấu từ mới và tạo flashcard từ đó.
          </p>
        ) : (
          <ul className="recent-docs-list">
            {recentDocs.map((d) => (
              <li key={d.id} className="recent-doc-item">
                <div className="recent-doc-info">
                  <Link
                    to={isManualDeckDoc(d) ? `/study/doc/${d.id}` : `/reader/${d.id}`}
                    className="recent-doc-link"
                    aria-disabled={isUploadingPdf}
                    onClick={(e) => {
                      if (isUploadingPdf) e.preventDefault();
                    }}
                  >
                    {d.title}
                  </Link>
                  <div className="recent-doc-meta">{describe(d)}</div>
                </div>
                <div className="recent-doc-actions">
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    disabled={isUploadingPdf}
                    aria-label={`Học thẻ của ${d.title}`}
                    onClick={() => navigate(`/study/doc/${d.id}`)}
                  >
                    <GraduationCap size={14} /> Học thẻ
                  </button>
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    disabled={isUploadingPdf}
                    aria-label={`Review thẻ của ${d.title}`}
                    onClick={() => navigate(`/review/${d.id}`)}
                  >
                    <FileSpreadsheet size={14} /> Review
                  </button>
                  <button
                    type="button"
                    className="icon-danger-btn"
                    title="Xóa tài liệu này"
                    aria-label={`Xóa tài liệu ${d.title}`}
                    onClick={() => setToDelete(d)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {toDelete && (
        <ConfirmDialog
          title={`Xóa “${toDelete.title}”?`}
          confirmLabel="Xóa hẳn"
          busyLabel="Đang xóa..."
          onConfirm={async () => {
            await deleteSavedDocument(toDelete);
            setToDelete(null);
          }}
          onCancel={() => setToDelete(null)}
        >
          {isManualDeckDoc(toDelete)
            ? `${toDelete.draft_count} thẻ`
            : `File PDF, nét vẽ, ${toDelete.annotation_count} mục đánh dấu và ${toDelete.draft_count} thẻ`}{' '}
          sẽ bị xóa, kể cả thẻ đã đưa vào bộ thẻ. Không hoàn tác được.
        </ConfirmDialog>
      )}
    </div>
  );
};
