import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, Download, Plus, Trash2, Upload } from 'lucide-react';
import {
  addCardToVocabFileApi,
  createVocabFileApi,
  createVocabFolderApi,
  downloadVocabExcelTemplateApi,
  importExcelToVocabFileApi,
} from '../../../shared/api';
import { useGoBack } from '../../../shared/hooks/useGoBack';
import { useToast } from '../../../app/providers/ToastProvider';
import { useStudyContext } from '../studyContext';

export const CreateDeckPage: React.FC = () => {
  const navigate = useNavigate();
  const goBackOrFallback = useGoBack();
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = deckName.trim();
    if (!trimmedName || isSubmitting) return;

    setIsSubmitting(true);
    try {
      let targetFolderId = folderId;
      if (!targetFolderId) {
        const fname = newFolderName.trim() || 'Bộ thẻ ghi nhớ';
        const existing = folders.find(
          (f) => f.name.trim().toLowerCase() === fname.toLowerCase(),
        );
        if (existing) {
          targetFolderId = existing.id;
        } else {
          const createdFolder = await createVocabFolderApi({ name: fname });
          targetFolderId = createdFolder.id;
        }
      }

      const createdRes = await createVocabFileApi(targetFolderId, {
        name: trimmedName,
        document_id: importDocId || null,
      });
      const createdFile = createdRes.file;

      let excelImportedCount = 0;
      let excelSkippedCount = 0;
      if (excelFile) {
        const excelRes = await importExcelToVocabFileApi(createdFile.id, excelFile);
        excelImportedCount = excelRes.imported_count;
        excelSkippedCount = excelRes.skipped_count;
      }

      const validRows = rows.filter((r) => r.term.trim() && r.definition.trim());
      for (const row of validRows) {
        await addCardToVocabFileApi(createdFile.id, {
          term: row.term.trim(),
          definition: row.definition.trim(),
        });
      }

      await refreshFolders();
      const totalAdded = createdRes.imported_count + excelImportedCount + validRows.length;
      const skipNote = excelSkippedCount > 0 ? `, bỏ qua ${excelSkippedCount} dòng trùng/thiếu` : '';
      pushToast(
        'success',
        `Đã tạo bộ thẻ "${createdFile.name}"${totalAdded > 0 ? ` (${totalAdded} thẻ${skipNote})` : ''}.`,
      );
      navigate(`/study/file/${createdFile.id}`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tạo bộ thẻ ghi nhớ');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="study-home-container">
      <div className="study-home-header">
        <div>
          <h2>Tạo bộ thẻ ghi nhớ mới</h2>
          <p>
            Đặt tên bộ thẻ, chọn thư mục lưu và thêm các cặp thuật ngữ — định nghĩa để bắt đầu học
            ngay.
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost-sm"
          onClick={() => goBackOrFallback('/study/library')}
          title="Quay lại trang trước đó"
        >
          <ArrowLeft size={14} /> Quay lại
        </button>
      </div>

      <form className="study-create-deck-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="study-create-deck-meta">
          <label className="form-field">
            <span>Tên bộ thẻ ghi nhớ</span>
            <input
              type="text"
              placeholder="VD: IELTS Reading Unit 1, Từ vựng TOEIC..."
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              autoFocus
              required
            />
          </label>

          <label className="form-field">
            <span>Lưu vào thư mục</span>
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">+ Tạo / dùng thư mục mới bên dưới</option>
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
                onChange={(e) => setNewFolderName(e.target.value)}
              />
            </label>
          )}

          {pdfDocsForImport.length > 0 && (
            <label className="form-field">
              <span>Import sẵn thẻ từ PDF (tùy chọn)</span>
              <select value={importDocId} onChange={(e) => setImportDocId(e.target.value)}>
                <option value="">-- Không import, tự nhập bên dưới --</option>
                {pdfDocsForImport.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.draft_count} thẻ)
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="form-field">
            <span>Import từ file Excel (.xlsx — cột Term &amp; Definition)</span>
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
                  onClick={() => {
                    setExcelFile(null);
                    if (excelInputRef.current) excelInputRef.current.value = '';
                  }}
                >
                  Bỏ chọn
                </button>
              )}
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() =>
                  void downloadVocabExcelTemplateApi().catch((err) =>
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
          <strong>Danh sách thẻ ({rows.length})</strong>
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
                aria-label={`Thuật ngữ ${idx + 1}`}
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
                aria-label={`Định nghĩa ${idx + 1}`}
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
                disabled={rows.length <= 1}
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>

        <div className="study-create-footer">
          <button type="button" className="btn-ghost-sm" onClick={() => navigate('/study')}>
            Hủy
          </button>
          <button
            type="submit"
            className="btn-primary-sm"
            disabled={!deckName.trim() || isSubmitting}
          >
            <Plus size={14} />
            {isSubmitting ? 'Đang tạo bộ thẻ...' : 'Tạo bộ thẻ & Học ngay'}
          </button>
        </div>
      </form>
    </div>
  );
};
