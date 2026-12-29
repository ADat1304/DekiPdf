import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import {
  addCardToVocabFileApi,
  createVocabFileApi,
  createVocabFolderApi,
  downloadVocabExcelTemplateApi,
  importExcelToVocabFileApi,
} from '../../../shared/api';
import type { VocabFile } from '../../../types/erd';
import { useToast } from '../../../app/providers/ToastProvider';
import { useStudyContext } from '../studyContext';

export const CreateDeckPage: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { folders, pdfDocsForImport, refreshFolders } = useStudyContext();

  const [deckName, setDeckName] = useState('');
  const [folderId, setFolderId] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [importDocId, setImportDocId] = useState('');
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<Array<{ term: string; definition: string }>>([
    { term: '', definition: '' },
    { term: '', definition: '' },
  ]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Set when the deck was made but its cards were not all saved: the next try carries on with it
  const [createdDeck, setCreatedDeck] = useState<VocabFile | null>(null);
  const addedCountRef = useRef(0);

  const clearExcelFile = () => {
    setExcelFile(null);
    if (excelInputRef.current) excelInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = deckName.trim();
    if (!trimmedName || isSubmitting) return;

    const halfIdx = rows.findIndex((r) => Boolean(r.term.trim()) !== Boolean(r.definition.trim()));
    if (halfIdx >= 0) {
      setFormError(`Thẻ số ${halfIdx + 1} mới điền một ô. Hãy điền nốt hoặc xóa dòng đó.`);
      const field = rows[halfIdx].term.trim() ? 'def' : 'term';
      document.getElementById(`new-deck-${field}-${halfIdx}`)?.focus();
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    let deck = createdDeck;
    try {
      if (!deck) {
        let targetFolderId = folderId;
        if (!targetFolderId) {
          const fname = newFolderName.trim() || 'Bộ thẻ ghi nhớ';
          const existing = folders.find(
            (f) => f.name.trim().toLowerCase() === fname.toLowerCase(),
          );
          targetFolderId = existing?.id ?? (await createVocabFolderApi({ name: fname })).id;
        }
        const res = await createVocabFileApi(targetFolderId, {
          name: trimmedName,
          document_id: importDocId || null,
        });
        deck = res.file;
        setCreatedDeck(deck);
        addedCountRef.current = res.imported_count;
      }

      let skippedCount = 0;
      if (excelFile) {
        const res = await importExcelToVocabFileApi(deck.id, excelFile);
        addedCountRef.current += res.imported_count;
        skippedCount = res.skipped_count;
        clearExcelFile();
      }

      for (const row of rows) {
        if (!row.term.trim()) continue;
        await addCardToVocabFileApi(deck.id, {
          term: row.term.trim(),
          definition: row.definition.trim(),
        });
        addedCountRef.current += 1;
        setRows((prev) => prev.filter((r) => r !== row));
      }

      await refreshFolders();
      const added = addedCountRef.current;
      const skipNote = skippedCount > 0 ? `, bỏ qua ${skippedCount} dòng trùng/thiếu` : '';
      pushToast(
        'success',
        `Đã tạo bộ thẻ "${deck.name}"${added > 0 ? ` (${added} thẻ${skipNote})` : ''}.`,
      );
      navigate(`/study/file/${deck.id}`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Lỗi tạo bộ thẻ ghi nhớ';
      setFormError(
        deck
          ? `Bộ thẻ "${deck.name}" đã được tạo nhưng chưa lưu hết thẻ: ${reason} Sửa lại rồi bấm "Lưu tiếp".`
          : reason,
      );
      void refreshFolders();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="study-home-container">
      <div className="study-home-header">
        <div>
          <h2>Tạo bộ thẻ mới</h2>
        </div>
      </div>

      <form className="study-create-deck-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="study-create-deck-meta">
          <label className="form-field">
            <span>Tên bộ thẻ</span>
            <input
              type="text"
              placeholder="VD: IELTS Reading Unit 1, Từ vựng TOEIC..."
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              disabled={createdDeck !== null}
              autoFocus
              required
            />
          </label>

          <label className="form-field">
            <span>Lưu vào thư mục</span>
            <select
              value={folderId}
              disabled={createdDeck !== null}
              onChange={(e) => setFolderId(e.target.value)}
            >
              <option value="">Thư mục mới</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.files.length} bộ thẻ)
                </option>
              ))}
            </select>
          </label>

          {!folderId && (
            <label className="form-field">
              <span>Tên thư mục mới (tùy chọn)</span>
              <input
                type="text"
                placeholder="Mặc định: Bộ thẻ ghi nhớ"
                value={newFolderName}
                disabled={createdDeck !== null}
                onChange={(e) => setNewFolderName(e.target.value)}
              />
            </label>
          )}

          {pdfDocsForImport.length > 0 && (
            <label className="form-field">
              <span>Lấy thẻ từ PDF (tùy chọn)</span>
              <select
                value={importDocId}
                disabled={createdDeck !== null}
                onChange={(e) => setImportDocId(e.target.value)}
              >
                <option value="">Không lấy, tự nhập bên dưới</option>
                {pdfDocsForImport.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.draft_count} thẻ)
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="form-field">
            <span>Lấy thẻ từ Excel (cột Term và Definition)</span>
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              hidden
              onChange={(e) => setExcelFile(e.target.files?.[0] || null)}
            />
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => excelInputRef.current?.click()}
              >
                <Upload size={14} /> {excelFile ? excelFile.name : 'Chọn file Excel (.xlsx)'}
              </button>
              {excelFile && (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={clearExcelFile}
                >
                  Bỏ chọn
                </button>
              )}
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() =>
                  void downloadVocabExcelTemplateApi(deckName.trim()).catch((err) =>
                    pushToast('error', err instanceof Error ? err.message : 'Lỗi tải file mẫu'),
                  )
                }
              >
                <Download size={14} /> Tải file mẫu (.xlsx)
              </button>
            </div>
          </div>
        </div>

        <div className="study-create-rows-head">
          <strong>Danh sách thẻ</strong>
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => setRows((prev) => [...prev, { term: '', definition: '' }])}
          >
            <Plus size={14} /> Thêm thẻ
          </button>
        </div>

        <div className="study-create-rows">
          {rows.map((row, idx) => (
            <div key={idx} className="study-create-row">
              <span className="study-create-row-num">{idx + 1}</span>
              <input
                type="text"
                id={`new-deck-term-${idx}`}
                aria-label={`Thuật ngữ ${idx + 1}`}
                disabled={isSubmitting}
                placeholder="Thuật ngữ (VD: ubiquitous)"
                value={row.term}
                onChange={(e) =>
                  setRows((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, term: e.target.value } : item)),
                  )
                }
              />
              <input
                type="text"
                id={`new-deck-def-${idx}`}
                aria-label={`Định nghĩa ${idx + 1}`}
                disabled={isSubmitting}
                placeholder="Định nghĩa / Nghĩa tiếng Việt"
                value={row.definition}
                onChange={(e) =>
                  setRows((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, definition: e.target.value } : item,
                    ),
                  )
                }
              />
              <button
                type="button"
                className="tiny-icon-btn danger"
                aria-label={`Xóa dòng ${idx + 1}`}
                disabled={rows.length <= 1 || isSubmitting}
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>

        {formError && (
          <div className="study-add-feedback error" role="alert">
            {formError}
          </div>
        )}

        <div className="study-create-footer">
          <button type="button" className="btn-ghost-sm" onClick={() => navigate('/study')}>
            Hủy
          </button>
          <button
            type="submit"
            className="btn-primary-sm"
            disabled={!deckName.trim() || isSubmitting}
          >
            {isSubmitting ? 'Đang lưu...' : createdDeck ? 'Lưu tiếp' : 'Tạo bộ thẻ'}
          </button>
        </div>
      </form>
    </div>
  );
};
