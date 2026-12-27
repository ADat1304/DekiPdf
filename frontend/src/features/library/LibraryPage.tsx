import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  BookOpen,
  Cloud,
  FileSpreadsheet,
  FolderOpen,
  GraduationCap,
  HardDrive,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { usePreferences } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import {
  fetchGdrivePickerToken,
  fetchGdriveStatus,
  importPdfsFromGdriveApi,
  syncGdriveRootFolderApi,
} from '../../shared/api';
import { BoardList, openedAt } from './BoardList';
import { NOTEBOOK_ACCEPT } from '../../shared/utils/notebookFiles';
import { openDrivePdfPicker } from '../../shared/services/googlePicker';

export const LibraryPage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { preferences } = usePreferences();
  const { pushToast } = useToast();
  const [isImportingDrive, setIsImportingDrive] = useState(false);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const {
    recentDocs,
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
    void fetchGdriveStatus()
      .then((st) => setDriveConnected(st.connected))
      .catch(() => setDriveConnected(false));
  }, [clearActiveDoc, refreshRecentDocs]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await openFiles(files);
  };

  const handleImportFromGoogleDrive = async () => {
    if (isImportingDrive) return;
    setIsImportingDrive(true);
    try {
      const status = await fetchGdriveStatus();
      if (!status.connected) {
        pushToast('info', 'Hãy kết nối Google Drive cá nhân trong trang Cài đặt trước khi nhập file.');
        navigate('/settings');
        return;
      }
      const tokenCfg = await fetchGdrivePickerToken();
      const picked = await openDrivePdfPicker(tokenCfg);
      if (!picked || (picked.fileIds.length === 0 && !picked.folderId)) {
        return;
      }

      pushToast('info', 'Đang tải và nhập PDF / Flashcard từ Google Drive...');
      const result = await importPdfsFromGdriveApi({
        file_ids: picked.fileIds,
        folder_id: picked.folderId,
        auto_ocr: preferences.autoOcrOnUpload,
      });

      await refreshRecentDocs();
      if (result.warnings.length > 0) {
        pushToast('info', result.warnings[0]);
      }
      const vocabFiles = result.imported_vocab_files || 0;
      const vocabCards = result.imported_vocab_cards || 0;
      const totalPdfs = result.imported_count + result.restored_count;
      if (totalPdfs > 0 || vocabFiles > 0) {
        const parts: string[] = [];
        if (totalPdfs > 0) parts.push(`${totalPdfs} file PDF`);
        if (vocabFiles > 0) parts.push(`${vocabFiles} bộ thẻ Flashcard (${vocabCards} thẻ mới)`);
        pushToast('success', `Đã nhập từ Google Drive: ${parts.join(' và ')}.`);
        if (result.documents.length === 1 && vocabFiles === 0) {
          navigate(`/reader/${result.documents[0].id}`);
        }
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi nhập file từ Google Drive');
    } finally {
      setIsImportingDrive(false);
    }
  };

  const handleSyncDriveFolder = async () => {
    if (isSyncingDrive) return;
    setIsSyncingDrive(true);
    try {
      pushToast('info', 'Đang quét file PDF & bộ thẻ Flashcard trong thư mục Google Drive...');
      const result = await syncGdriveRootFolderApi(preferences.autoOcrOnUpload);
      await refreshRecentDocs();
      const vocabFiles = result.imported_vocab_files || 0;
      const vocabCards = result.imported_vocab_cards || 0;
      if (result.imported_count > 0 || vocabFiles > 0) {
        const parts: string[] = [];
        if (result.imported_count > 0) parts.push(`${result.imported_count} PDF mới`);
        if (vocabFiles > 0) parts.push(`${vocabFiles} bộ thẻ Flashcard (${vocabCards} thẻ mới)`);
        pushToast('success', `Đã đồng bộ từ Drive: ${parts.join(', ')}.`);
      } else if (result.restored_count > 0) {
        pushToast(
          'info',
          `Tất cả ${result.restored_count} file PDF trong thư mục Drive đã có sẵn trong Thư viện.`,
        );
      } else if (result.warnings.length > 0) {
        pushToast('info', result.warnings[0]);
      } else {
        pushToast('info', 'Không tìm thấy file PDF hay bộ thẻ mới nào trong thư mục Google Drive đã chọn.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi đồng bộ thư mục Google Drive');
    } finally {
      setIsSyncingDrive(false);
    }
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
              disabled={isUploadingPdf || isImportingDrive}
            >
              <FolderOpen size={15} /> Chọn PDF hoặc ảnh
            </button>
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => void handleImportFromGoogleDrive()}
              disabled={isUploadingPdf || isImportingDrive || isSyncingDrive}
              title="Duyệt thư mục trên Google Drive và nhập file PDF vào DekiPdf"
            >
              <Cloud size={15} /> {isImportingDrive ? 'Đang nhập Drive...' : 'Nhập từ Google Drive'}
            </button>
            {driveConnected && (
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => void handleSyncDriveFolder()}
                disabled={isUploadingPdf || isImportingDrive || isSyncingDrive}
                title="Quét và đồng bộ toàn bộ file PDF trong thư mục gốc Google Drive vào Thư viện"
              >
                <RefreshCw size={14} className={isSyncingDrive ? 'icon-spin' : undefined} />{' '}
                {isSyncingDrive ? 'Đang đồng bộ...' : 'Đồng bộ Drive'}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => void loadSamplePdf()}
              disabled={isUploadingPdf || isImportingDrive}
            >
              <BookOpen size={15} /> Mở PDF mẫu
            </button>
          </div>
        </div>
      </div>

      <BoardList />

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
                      ) : d.storage_type === 'r2' ? (
                        <>
                          <Cloud size={11} /> R2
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
                    Mở: {openedAt(d.last_opened_at)}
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
