import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, ChevronDown, Download, Upload } from 'lucide-react';
import type { DocumentSummary, VocabFile } from '../../../types/erd';
import {
  exportVocabFileExcelApi,
  exportVocabFileZipApi,
  importExcelToVocabFileApi,
  importPdfToVocabFileApi,
  type VocabExcelExportMode,
} from '../../../shared/api';
import { useToast } from '../../../app/providers/ToastProvider';

interface DeckTransferMenuProps {
  file: VocabFile;
  totalCards: number;
  pdfDocs: DocumentSummary[];
  onImported: () => Promise<void>;
}

/** Every way to get cards into or out of a deck, behind one button. */
export const DeckTransferMenu: React.FC<DeckTransferMenuProps> = ({
  file,
  totalCards,
  pdfDocs,
  onImported,
}) => {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [docId, setDocId] = useState('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (!wrapRef.current?.contains(ev.target as Node)) setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const run = async (label: string, fallbackError: string, action: () => Promise<string>) => {
    setOpen(false);
    setBusyLabel(label);
    try {
      pushToast('success', await action());
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : fallbackError);
    } finally {
      setBusyLabel(null);
    }
  };

  const importPdf = () =>
    run('Đang nhập...', 'Lỗi nhập thẻ từ PDF', async () => {
      const res = await importPdfToVocabFileApi(file.id, docId);
      setDocId('');
      await onImported();
      return `Đã nhập ${res.imported_count} thẻ từ PDF vào "${file.name}".`;
    });

  const importExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    void run('Đang nhập...', 'Lỗi nhập từ vựng từ Excel', async () => {
      const res = await importExcelToVocabFileApi(file.id, picked);
      await onImported();
      const skipNote = res.skipped_count > 0 ? ` (bỏ qua ${res.skipped_count} dòng trùng/thiếu)` : '';
      return `Đã nhập ${res.imported_count} thẻ từ Excel${skipNote}.`;
    });
  };

  const exportExcel = (mode: VocabExcelExportMode) =>
    run('Đang xuất...', 'Lỗi xuất file Excel', async () => {
      await exportVocabFileExcelApi(file.id, file.name, mode);
      return mode === 'template'
        ? `Đã tải file mẫu Excel cho bộ thẻ "${file.name}".`
        : `Đã xuất file Excel "${file.name}.xlsx" kèm danh sách từ.`;
    });

  const exportZip = () =>
    run('Đang xuất...', 'Lỗi xuất bộ thẻ', async () => {
      await exportVocabFileZipApi(file.id, file.name);
      return `Đã xuất bộ thẻ "${file.name}" kèm tiến độ học.`;
    });

  return (
    <div ref={wrapRef} className="deck-transfer">
      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={importExcel}
      />
      <button
        ref={triggerRef}
        type="button"
        className="btn-secondary-sm"
        disabled={busyLabel !== null}
        aria-expanded={open}
        aria-controls="deck-transfer-panel"
        onClick={() => setOpen((v) => !v)}
      >
        <ArrowDownUp size={14} aria-hidden="true" /> {busyLabel ?? 'Nhập / Xuất'}{' '}
        <ChevronDown size={13} aria-hidden="true" />
      </button>

      {open && (
        <div id="deck-transfer-panel" className="deck-transfer-panel">
          <h3>Nhập thẻ vào bộ này</h3>
          {pdfDocs.length > 0 && (
            <div className="deck-transfer-pdf">
              <select
                aria-label="Chọn PDF để nhập thẻ"
                value={docId}
                onChange={(e) => setDocId(e.target.value)}
              >
                <option value="">Chọn PDF...</option>
                {pdfDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.draft_count} thẻ)
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-secondary-sm"
                disabled={!docId}
                onClick={() => void importPdf()}
              >
                Nhập
              </button>
            </div>
          )}
          <button
            type="button"
            className="deck-transfer-option"
            onClick={() => excelInputRef.current?.click()}
          >
            <Upload size={14} aria-hidden="true" />
            <span>
              Từ file Excel
              <small>File .xlsx có 2 cột Term và Definition</small>
            </span>
          </button>
          <button
            type="button"
            className="deck-transfer-option"
            onClick={() => void exportExcel('template')}
          >
            <Download size={14} aria-hidden="true" />
            <span>Tải file Excel mẫu</span>
          </button>

          <h3>Xuất bộ thẻ</h3>
          <button
            type="button"
            className="deck-transfer-option"
            disabled={totalCards === 0}
            onClick={() => void exportExcel('with_cards')}
          >
            <Download size={14} aria-hidden="true" />
            <span>
              Ra file Excel
              <small>{totalCards > 0 ? `Danh sách ${totalCards} thẻ` : 'Bộ thẻ chưa có từ nào'}</small>
            </span>
          </button>
          <button type="button" className="deck-transfer-option" onClick={() => void exportZip()}>
            <Download size={14} aria-hidden="true" />
            <span>
              Ra file .zip
              <small>Kèm tiến độ học. Nhập lại bằng nút tải lên cạnh tên thư mục</small>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
