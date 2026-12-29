import React, { useEffect, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentSummary, VocabFolderWithProgress } from '../../../types/erd';
import {
  createVocabFileApi,
  createVocabFolderApi,
  deleteVocabFileApi,
  deleteVocabFolderApi,
  importVocabFileZipApi,
} from '../../../shared/api';
import { useToast } from '../../../app/providers/ToastProvider';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog';
import type { StudyLoadStatus } from '../studyContext';

type PendingDelete =
  | { kind: 'folder'; folder: VocabFolderWithProgress }
  | { kind: 'file'; file: VocabFolderWithProgress['files'][number] };

interface StudySidebarProps {
  folders: VocabFolderWithProgress[];
  status: StudyLoadStatus;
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
  status,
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
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (mobileOpen) closeBtnRef.current?.focus();
  }, [mobileOpen]);

  const fileMatch = matchPath('/study/file/:fileId', location.pathname);
  const activeFileId = fileMatch?.params.fileId ?? null;

  const go = (path: string) => {
    if (mobileOpen) onCloseMobile();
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
      pushToast('success', `Đã tạo thư mục "${created.name}".`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tạo thư mục');
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      if (pendingDelete.kind === 'folder') {
        const { folder } = pendingDelete;
        await deleteVocabFolderApi(folder.id);
        if (folder.files.some((f) => f.id === activeFileId)) go('/study');
        pushToast('info', `Đã xóa thư mục "${folder.name}".`);
      } else {
        const { file } = pendingDelete;
        await deleteVocabFileApi(file.id);
        if (activeFileId === file.id) go('/study');
        pushToast('info', `Đã xóa bộ thẻ "${file.name}".`);
      }
      setPendingDelete(null);
      await onRefreshFolders();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa, hãy thử lại');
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
      pushToast('success', `Đã tạo file "${res.file.name}" (${res.imported_count} thẻ).`);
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
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi nhập bộ thẻ từ file .zip');
    } finally {
      setIsImportingZip(false);
    }
  };

  return (
    <aside className={`vocab-explorer-sidebar ${mobileOpen ? 'open' : ''}`}>
      <div className="explorer-header">
        <h3>Thư mục từ vựng</h3>
        <button
          ref={closeBtnRef}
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
            <Plus size={15} />
            <span className="explorer-item-name">Tạo bộ thẻ</span>
          </button>
        </div>

        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => void handleImportZip(e)}
        />
        <div className="explorer-section-label">Thư mục{status === 'ready' && ` (${folders.length})`}</div>
        {folders.length === 0 ? (
          <div className="explorer-empty">
            {status === 'loading' ? (
              'Đang tải...'
            ) : status === 'error' ? (
              'Chưa tải được thư mục.'
            ) : (
              <>
                Chưa có thư mục nào. Bấm <strong>Tạo thư mục</strong> để chia chủ đề học (VD: TOEIC,
                IELTS...).
              </>
            )}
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
                      onClick={() => setPendingDelete({ kind: 'folder', folder })}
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
                          </button>
                          <button
                            type="button"
                            className="tiny-icon-btn danger"
                            aria-label={`Xóa file ${vf.name}`}
                            title="Xóa file từ vựng"
                            onClick={() => setPendingDelete({ kind: 'file', file: vf })}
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

      {pendingDelete && (
        <ConfirmDialog
          title={pendingDelete.kind === 'folder' ? 'Xóa thư mục này?' : 'Xóa bộ thẻ này?'}
          confirmLabel={pendingDelete.kind === 'folder' ? 'Xóa thư mục' : 'Xóa bộ thẻ'}
          busyLabel="Đang xóa..."
          onConfirm={handleConfirmDelete}
          onCancel={() => setPendingDelete(null)}
        >
          {pendingDelete.kind === 'file' || pendingDelete.folder.files.length > 0 ? (
            <>
              {pendingDelete.kind === 'folder' ? (
                <>
                  Thư mục <strong>{pendingDelete.folder.name}</strong> và{' '}
                  {pendingDelete.folder.files.length} bộ thẻ bên trong
                </>
              ) : (
                <>
                  Bộ thẻ <strong>{pendingDelete.file.name}</strong>
                </>
              )}{' '}
              sẽ bị xóa cùng lịch ôn và lịch sử học, không lấy lại được. Các từ vẫn còn trong tài
              liệu gốc hoặc &quot;Bộ thẻ tự tạo&quot; ở trang Đọc PDF.
            </>
          ) : (
            <>
              Thư mục <strong>{pendingDelete.folder.name}</strong> đang trống.
            </>
          )}
        </ConfirmDialog>
      )}
    </aside>
  );
};
