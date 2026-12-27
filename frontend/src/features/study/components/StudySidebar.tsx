import React, { useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Cloud,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Layers,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentSummary, VocabFile, VocabFolder, VocabFolderWithProgress } from '../../../types/erd';
import {
  createVocabFileApi,
  createVocabFolderApi,
  deleteVocabFileApi,
  deleteVocabFolderApi,
  importVocabFileZipApi,
} from '../../../shared/api';
import { useToast } from '../../../app/providers/ToastProvider';

interface StudySidebarProps {
  folders: VocabFolderWithProgress[];
  expandedFolders: Record<string, boolean>;
  onToggleFolder: (folderId: string) => void;
  onExpandFolder: (folderId: string) => void;
  pdfDocsForImport: DocumentSummary[];
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onRefreshFolders: () => Promise<void>;
}

export const StudySidebar: React.FC<StudySidebarProps> = ({
  folders,
  expandedFolders,
  onToggleFolder,
  onExpandFolder,
  pdfDocsForImport,
  mobileOpen,
  onCloseMobile,
  onRefreshFolders,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [addingFileInFolderId, setAddingFileInFolderId] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState('');
  const [newFileImportDocId, setNewFileImportDocId] = useState('');

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const zipFolderIdRef = useRef('');
  const [isImportingZip, setIsImportingZip] = useState(false);

  const fileMatch = matchPath('/study/file/:fileId', location.pathname);
  const activeFileId = fileMatch?.params.fileId ?? null;

  const go = (path: string) => {
    onCloseMobile();
    navigate(path);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const created = await createVocabFolderApi({ name: newFolderName.trim() });
      setNewFolderName('');
      setShowNewFolderForm(false);
      await onRefreshFolders();
      if (created.drive_warning) {
        pushToast('info', created.drive_warning);
      } else if (created.drive_folder_id) {
        pushToast('success', `Đã tạo thư mục "${created.name}" trên MySQL & Google Drive.`);
      } else {
        pushToast('success', `Đã tạo thư mục "${created.name}".`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tạo thư mục');
    }
  };

  const handleDeleteFolder = async (folder: VocabFolder, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteVocabFolderApi(folder.id);
      if (activeFileId && folder.files.some((f) => f.id === activeFileId)) {
        go('/study');
      }
      await onRefreshFolders();
      pushToast('info', `Đã xóa thư mục "${folder.name}".`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa thư mục');
    }
  };

  const handleCreateFile = async (folderId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    try {
      const res = await createVocabFileApi(folderId, {
        name: newFileName.trim(),
        document_id: newFileImportDocId || null,
      });
      setNewFileName('');
      setNewFileImportDocId('');
      setAddingFileInFolderId(null);
      await onRefreshFolders();
      go(`/study/file/${res.file.id}`);
      if (res.drive_warning) {
        pushToast('info', res.drive_warning);
      } else if (res.file.drive_file_id) {
        pushToast(
          'success',
          `Đã tạo file "${res.file.name}" (${res.imported_count} thẻ) và đồng bộ lên Google Drive.`,
        );
      } else {
        pushToast('success', `Đã tạo file "${res.file.name}".`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tạo file từ vựng');
    }
  };

  const handleImportZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsImportingZip(true);
    try {
      const res = await importVocabFileZipApi(zipFolderIdRef.current, file);
      await onRefreshFolders();
      go(`/study/file/${res.file.id}`);
      pushToast('success', `Đã nhập bộ thẻ "${res.file.name}" (${res.imported_count} thẻ).`);
      if (res.drive_warning) pushToast('info', res.drive_warning);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi nhập bộ thẻ từ file .zip');
    } finally {
      setIsImportingZip(false);
    }
  };

  const handleDeleteFile = async (file: VocabFile, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteVocabFileApi(file.id);
      if (activeFileId === file.id) {
        go('/study');
      }
      await onRefreshFolders();
      pushToast('info', `Đã xóa file "${file.name}".`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa file từ vựng');
    }
  };

  return (
    <aside className={`vocab-explorer-sidebar ${mobileOpen ? 'open' : ''}`}>
      <div className="explorer-header">
        <h3>Thư mục từ vựng</h3>
        <button
          type="button"
          className="btn-icon mobile-drawer-close-btn"
          aria-label="Đóng thư mục"
          onClick={onCloseMobile}
        >
          <X size={16} />
        </button>
      </div>

      <div className="explorer-scroll">
        <div className="explorer-nav-group">
          <button
            type="button"
            className={`explorer-item ${location.pathname === '/study' ? 'active' : ''}`}
            onClick={() => go('/study')}
          >
            <Home size={15} />
            <span className="explorer-item-name">Trang chủ</span>
          </button>
          <button
            type="button"
            className={`explorer-item ${location.pathname === '/study/library' ? 'active' : ''}`}
            onClick={() => go('/study/library')}
          >
            <BookOpen size={15} />
            <span className="explorer-item-name">Thư viện của bạn</span>
          </button>
          <button
            type="button"
            className={`explorer-item ${location.pathname === '/study/create' ? 'active' : ''}`}
            onClick={() => go('/study/create')}
          >
            <Layers size={15} />
            <span className="explorer-item-name">Thẻ ghi nhớ</span>
            <Plus size={13} className="explorer-item-trailing" />
          </button>
        </div>

        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => void handleImportZip(e)}
        />
        <div className="explorer-section-label">THƯ MỤC ({folders.length})</div>
        {folders.length === 0 ? (
          <div className="explorer-empty">
            Chưa có thư mục nào. Bấm <strong>+ Thư mục</strong> để chia chủ đề học (VD: TOEIC,
            IELTS...).
          </div>
        ) : (
          folders.map((folder) => {
            const isOpen = expandedFolders[folder.id] ?? true;
            return (
              <div key={folder.id} className="folder-node">
                <div className="folder-row">
                  <button
                    type="button"
                    className="folder-toggle-btn"
                    aria-expanded={isOpen}
                    onClick={() => onToggleFolder(folder.id)}
                  >
                    <span className="folder-chevron">
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </span>
                    <Folder size={15} className="folder-icon" />
                    <span className="folder-name" title={folder.name}>
                      {folder.name}
                    </span>
                    {folder.drive_folder_id && (
                      <span title="Đã tạo thư mục trên Google Drive">
                        <Cloud size={12} className="drive-cloud-icon" />
                      </span>
                    )}
                  </button>
                  <div className="folder-row-actions">
                    <button
                      type="button"
                      className="tiny-icon-btn"
                      aria-label={`Tạo file từ vựng trong ${folder.name}`}
                      title="Tạo file từ vựng mới trong thư mục này"
                      onClick={() => {
                        onExpandFolder(folder.id);
                        setAddingFileInFolderId(
                          addingFileInFolderId === folder.id ? null : folder.id,
                        );
                        setNewFileName('');
                        setNewFileImportDocId('');
                      }}
                    >
                      <Plus size={13} />
                    </button>
                    <button
                      type="button"
                      className="tiny-icon-btn"
                      aria-label={`Nhập bộ thẻ .zip vào ${folder.name}`}
                      title="Nhập bộ thẻ từ file .zip vào thư mục này"
                      disabled={isImportingZip}
                      onClick={() => {
                        zipFolderIdRef.current = folder.id;
                        zipInputRef.current?.click();
                      }}
                    >
                      <Upload size={13} />
                    </button>
                    <button
                      type="button"
                      className="tiny-icon-btn danger"
                      aria-label={`Xóa thư mục ${folder.name}`}
                      title="Xóa thư mục"
                      onClick={(e) => void handleDeleteFolder(folder, e)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="folder-children">
                    {addingFileInFolderId === folder.id && (
                      <form
                        className="explorer-inline-form nested"
                        onSubmit={(e) => void handleCreateFile(folder.id, e)}
                      >
                        <input
                          type="text"
                          aria-label="Tên file từ vựng mới"
                          placeholder="Tên file từ vựng (VD: Unit 1)..."
                          value={newFileName}
                          onChange={(e) => setNewFileName(e.target.value)}
                          autoFocus
                          required
                        />
                        {pdfDocsForImport.length > 0 && (
                          <select
                            aria-label="Import thẻ từ PDF"
                            value={newFileImportDocId}
                            onChange={(e) => setNewFileImportDocId(e.target.value)}
                          >
                            <option value="">-- Tạo file trống --</option>
                            {pdfDocsForImport.map((d) => (
                              <option key={d.id} value={d.id}>
                                Import từ PDF: {d.title} ({d.draft_count} thẻ)
                              </option>
                            ))}
                          </select>
                        )}
                        <div className="explorer-inline-actions">
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            onClick={() => setAddingFileInFolderId(null)}
                          >
                            Hủy
                          </button>
                          <button type="submit" className="btn-primary-sm">
                            Tạo file
                          </button>
                        </div>
                      </form>
                    )}

                    {folder.files.length === 0 ? (
                      <div className="folder-empty-hint">Chưa có file — bấm + để tạo</div>
                    ) : (
                      folder.files.map((vf) => (
                        <div
                          key={vf.id}
                          className={`explorer-file-row ${activeFileId === vf.id ? 'active' : ''}`}
                        >
                          <button
                            type="button"
                            className="explorer-file-btn"
                            onClick={() => go(`/study/file/${vf.id}`)}
                          >
                            <FileText size={13} className="file-icon" />
                            <span className="explorer-item-name" title={vf.name}>
                              {vf.name}
                            </span>
                            <span className="count-pill">{vf.card_count}</span>
                            {vf.drive_file_id && (
                              <span title="Đã đồng bộ file JSON lên Google Drive">
                                <Cloud size={11} className="drive-cloud-icon" />
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            className="tiny-icon-btn danger"
                            aria-label={`Xóa file ${vf.name}`}
                            title="Xóa file từ vựng"
                            onClick={(e) => void handleDeleteFile(vf, e)}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        <div className="folder-node">
          <div className="folder-row">
            <button
              type="button"
              className="folder-toggle-btn"
              onClick={() => setShowNewFolderForm((v) => !v)}
            >
              <FolderPlus size={15} className="folder-icon" />
              <span className="folder-name">Tạo thư mục</span>
            </button>
          </div>
          {showNewFolderForm && (
            <form className="explorer-inline-form nested" onSubmit={(e) => void handleCreateFolder(e)}>
              <input
                type="text"
                aria-label="Tên thư mục mới"
                placeholder="Tên thư mục (VD: TOEIC Part 5)..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                autoFocus
                required
              />
              <div className="explorer-inline-actions">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => setShowNewFolderForm(false)}
                >
                  Hủy
                </button>
                <button type="submit" className="btn-primary-sm">
                  Tạo
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </aside>
  );
};
