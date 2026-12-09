import React, { useEffect, useState } from 'react';
import type { VocabFolder } from '../../types/erd';
import { createVocabFileApi, createVocabFolderApi, listVocabFoldersApi } from '../../shared/api';
import { useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';

export const SaveToFolderModal: React.FC = () => {
  const { saveToFolderTarget, closeSaveToFolder } = useDocuments();
  const { pushToast } = useToast();

  const [saveFolders, setSaveFolders] = useState<VocabFolder[]>([]);
  const [saveFolderId, setSaveFolderId] = useState('');
  const [saveNewFolderName, setSaveNewFolderName] = useState('');
  const [saveDeckName, setSaveDeckName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!saveToFolderTarget) return;
    setSaveDeckName(saveToFolderTarget.doc.title);
    setSaveNewFolderName('');

    let active = true;
    listVocabFoldersApi()
      .then((list) => {
        if (!active) return;
        setSaveFolders(list);
        setSaveFolderId(list[0]?.id || '');
      })
      .catch((err) => {
        if (!active) return;
        pushToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách thư mục');
      });

    return () => {
      active = false;
    };
  }, [saveToFolderTarget, pushToast]);

  if (!saveToFolderTarget) return null;

  const { doc, draftCount } = saveToFolderTarget;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveDeckName.trim() || isSaving) return;
    setIsSaving(true);
    try {
      let targetFolderId = saveFolderId;
      let targetFolderName = saveFolders.find((f) => f.id === targetFolderId)?.name || '';
      if (!targetFolderId) {
        const folderName = saveNewFolderName.trim() || 'Từ tài liệu PDF';
        const existing = saveFolders.find(
          (f) => f.name.trim().toLowerCase() === folderName.toLowerCase(),
        );
        if (existing) {
          targetFolderId = existing.id;
          targetFolderName = existing.name;
        } else {
          const created = await createVocabFolderApi({ name: folderName });
          targetFolderId = created.id;
          targetFolderName = created.name;
        }
      }

      const res = await createVocabFileApi(targetFolderId, {
        name: saveDeckName.trim(),
        document_id: doc.id,
      });
      closeSaveToFolder();
      pushToast(
        'success',
        `Đã lưu bộ thẻ "${res.file.name}" (${res.imported_count} thẻ) vào thư mục "${targetFolderName}".`,
      );
      if (res.drive_warning) {
        pushToast('info', res.drive_warning);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu bộ thẻ vào thư mục');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <dialog
      open
      className="modal-backdrop"
      aria-modal="true"
      aria-labelledby="save-folder-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSaving) closeSaveToFolder();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !isSaving) closeSaveToFolder();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3 id="save-folder-modal-title">Lưu bộ thẻ vào thư mục</h3>
          <button
            type="button"
            className="btn-icon"
            aria-label="Đóng"
            onClick={closeSaveToFolder}
          >
            ✕
          </button>
        </div>
        <p className="modal-desc">
          Tạo 1 bộ thẻ ghi nhớ từ tài liệu <strong>{doc.title}</strong> ({draftCount} thẻ) và lưu
          vào thư mục để xuất hiện trong <strong>Thư viện của bạn</strong>.
        </p>
        <form onSubmit={handleConfirm} className="settings-form">
          <label className="form-field">
            <span>Tên bộ thẻ ghi nhớ</span>
            <input
              type="text"
              value={saveDeckName}
              onChange={(e) => setSaveDeckName(e.target.value)}
              placeholder="Nhập tên bộ thẻ..."
              autoFocus
              required
            />
          </label>
          <label className="form-field">
            <span>Chọn thư mục</span>
            <select
              value={saveFolderId}
              onChange={(e) => setSaveFolderId(e.target.value)}
            >
              <option value="">+ Tạo thư mục mới</option>
              {saveFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.files.length} bộ thẻ)
                </option>
              ))}
            </select>
          </label>
          {!saveFolderId && (
            <label className="form-field">
              <span>Tên thư mục mới</span>
              <input
                type="text"
                value={saveNewFolderName}
                onChange={(e) => setSaveNewFolderName(e.target.value)}
                placeholder="Mặc định: Từ tài liệu PDF"
              />
            </label>
          )}
          <div className="modal-footer">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={closeSaveToFolder}
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn-primary-sm"
              disabled={!saveDeckName.trim() || isSaving}
            >
              {isSaving ? 'Đang lưu...' : 'Lưu vào thư mục'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
