import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import {
  BookOpen,
  Cloud,
  FileSpreadsheet,
  FolderOpen,
  GraduationCap,
  HardDrive,
  Trash2,
} from 'lucide-react';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';

export const LibraryPage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const {
    recentDocs,
    isUploadingPdf,
    clearActiveDoc,
    refreshRecentDocs,
    uploadAndOpenPdf,
    loadSamplePdf,
    deleteSavedDocument,
  } = useDocuments();

  useEffect(() => {
    clearActiveDoc();
    void refreshRecentDocs();
  }, [clearActiveDoc, refreshRecentDocs]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await uploadAndOpenPdf(buffer, file.name);
    e.target.value = '';
  };

  return (
    <div className="welcome-screen">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={handleFileChange}
      />

      <div className="workspace-home-header">
        <div className="workspace-home-title">
          <h1>Thư viện PDF &amp; Sổ từ vựng</h1>
          <p>
            Mở file PDF để đánh dấu từ mới, cắm cờ chuẩn hóa flashcard hoặc mở lại tài liệu đã lưu
            bên dưới.
          </p>
        </div>
        <div className="workspace-home-actions">
          <div className="workspace-home-buttons">
            <button
              type="button"
              className="btn-primary-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingPdf}
            >
              <FolderOpen size={15} /> Chọn file PDF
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
      </div>

      <div className="recent-docs-card">
        <h3>Tài liệu đã lưu ({recentDocs.length})</h3>
        <p className="recent-hint">
          Bấm <strong>Mở lại PDF</strong> để tiếp tục đọc và đánh dấu tại đúng trạng thái đã lưu,
          hoặc <strong>Mở Review</strong> để xem/xuất nhanh các thẻ flashcard.
        </p>
        {recentDocs.length === 0 ? (
          <div className="empty-state-sm">
            Chưa có tài liệu nào được lưu trong database. Hãy chọn một file PDF để bắt đầu.
          </div>
        ) : (
          <div className="recent-docs-list">
            {recentDocs.map((d) => (
              <div key={d.id} className="recent-doc-item">
                <div className="recent-doc-info">
                  <div className="recent-doc-title-row">
                    <strong>{d.title}</strong>
                    <span className={`storage-badge ${d.storage_type || 'local'}`}>
                      {d.storage_type === 'gdrive' ? (
                        <>
                          <Cloud size={11} /> Google Drive
                        </>
                      ) : (
                        <>
                          <HardDrive size={11} /> Local
                        </>
                      )}
                    </span>
                  </div>
                  <div className="recent-doc-meta">
                    {d.total_pages} trang · {(d.file_size_bytes / 1024).toFixed(0)} KB ·{' '}
                    {d.annotation_count} đánh dấu ({d.flagged_count} cờ) · {d.draft_count} thẻ ·
                    Mở: {new Date(d.last_opened_at).toLocaleString('vi-VN')}
                  </div>
                </div>
                <div className="recent-doc-actions">
                  {!isManualDeckDoc(d) && (
                    <button
                      type="button"
                      className="btn-primary-sm"
                      disabled={isUploadingPdf}
                      onClick={() => navigate(`/reader/${d.id}`)}
                    >
                      <BookOpen size={13} /> Mở lại PDF
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    disabled={isUploadingPdf}
                    onClick={() => navigate(`/study/doc/${d.id}`)}
                  >
                    <GraduationCap size={13} /> Học thẻ
                  </button>
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    disabled={isUploadingPdf}
                    onClick={() => navigate(`/review/${d.id}`)}
                  >
                    <FileSpreadsheet size={13} /> Review
                  </button>
                  <button
                    type="button"
                    className="icon-danger-btn"
                    title="Xóa tài liệu này"
                    onClick={() => void deleteSavedDocument(d)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
