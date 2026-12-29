import React, { useEffect, useState } from 'react';
import type { VocabFolder } from '../../types/erd';
import {
  createVocabFileApi,
  createVocabFolderApi,
  importPdfToVocabFileApi,
  listVocabFoldersApi,
} from '../../shared/api';
import { useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';

/** Decks already made from this PDF, the last used first. */
const decksOf = (folders: VocabFolder[], docId: string) =>
  folders
    .flatMap((f) => f.files)
    .filter((deck) => deck.document_id === docId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

export const SaveToFolderModal: React.FC = () => {
  const { saveToFolderTarget, closeSaveToFolder, refreshRecentDocs } = useDocuments();
  const { pushToast } = useToast();

  const [saveFolders, setSaveFolders] = useState<VocabFolder[]>([]);
  const [saveFolderId, setSaveFolderId] = useState('');
  /** Deck of this PDF that takes the new cards; '' = make a new deck. */
  const [deckId, setDeckId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [saveNewFolderName, setSaveNewFolderName] = useState('');
  const [saveDeckName, setSaveDeckName] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!saveToFolderTarget) return;
    setSaveDeckName(saveToFolderTarget.doc.title);
    setSaveNewFolderName('');
    setDeckId('');
    setIsLoading(true);

    let active = true;
    listVocabFoldersApi()
      .then((list) => {
        if (!active) return;
        setSaveFolders(list);
        setSaveFolderId(list[0]?.id || '');
        setDeckId(decksOf(list, saveToFolderTarget.doc.id)[0]?.id ?? '');
      })
      .catch((err) => {
        if (!active) return;
        pushToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách thư mục');
      })
      .finally(() => active && setIsLoading(false));

    return () => {
      active = false;
    };
  }, [saveToFolderTarget, pushToast]);

  if (!saveToFolderTarget) return null;

  const { doc, draftCount, onSaved } = saveToFolderTarget;
  const decks = decksOf(saveFolders, doc.id);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!deckId && !saveDeckName.trim()) || isLoading || isSaving) return;
    setIsSaving(true);
    try {
      if (deckId) {
        const res = await importPdfToVocabFileApi(deckId, doc.id);
        closeSaveToFolder();
        void refreshRecentDocs();
        onSaved?.();
        if (res.imported_count > 0) {
          pushToast('success', `Đã thêm ${res.imported_count} thẻ mới vào bộ thẻ "${res.file.name}".`);
        } else {
          pushToast('info', `Bộ thẻ "${res.file.name}" đã có đủ thẻ của tài liệu này.`);
        }
        return;
      }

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
      void refreshRecentDocs();
      onSaved?.();
      pushToast(
        'success',
        `Đã lưu bộ thẻ "${res.file.name}" (${res.imported_count} thẻ) vào thư mục "${targetFolderName}".`,
      );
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
          {deckId ? (
            <>
              Tài liệu <strong>{doc.title}</strong> đã có bộ thẻ. Chỉ thẻ chưa có trong bộ được thêm
              vào, tiến độ học giữ nguyên.
            </>
          ) : (
            <>
              Tạo 1 bộ thẻ ghi nhớ từ tài liệu <strong>{doc.title}</strong> ({draftCount} thẻ) và lưu
              vào thư mục để xuất hiện trong <strong>Thư viện của bạn</strong>.
            </>
          )}
        </p>
        <form onSubmit={handleConfirm} className="settings-form">
          {decks.length > 0 && (
            <label className="form-field">
              <span>Lưu thẻ vào</span>
              <select value={deckId} onChange={(e) => setDeckId(e.target.value)}>
                {decks.map((deck) => (
                  <option key={deck.id} value={deck.id}>
                    Bộ thẻ "{deck.name}" ({deck.card_count} thẻ)
                  </option>
                ))}
                <option value="">+ Tạo bộ thẻ mới</option>
              </select>
            </label>
          )}
          {!deckId && (
            <>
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
            </>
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
              disabled={(!deckId && !saveDeckName.trim()) || isLoading || isSaving}
            >
              {isSaving ? 'Đang lưu...' : deckId ? 'Thêm thẻ mới' : 'Lưu vào thư mục'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
};
