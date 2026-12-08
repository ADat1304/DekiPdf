import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DocumentSummary, ExportPreset, PdfDocument } from '../../types/erd';
import { DEFAULT_PRESETS } from '../../shared/constants/presets';
import {
  deleteDocument,
  fetchDocumentPdfBuffer,
  listDocuments,
  listPresetsApi,
  uploadDocument,
} from '../../shared/api';
import { useAuth } from './AuthProvider';
import { usePreferences } from './PreferencesProvider';
import { useToast } from './ToastProvider';

export function isManualDeckDoc(
  doc: Pick<PdfDocument, 'file_hash' | 'storage_ref'> | null | undefined,
): boolean {
  return Boolean(doc && (doc.file_hash === 'manual-deck-default' || doc.storage_ref === 'manual'));
}

export interface PendingLoadedPdf {
  docId: string;
  pdfDoc: PDFDocumentProxy;
  pageTextCache: Map<number, string>;
}

export interface ActiveDocStats {
  flaggedCount: number;
  draftCount: number;
}

export interface SaveToFolderTarget {
  doc: PdfDocument;
  draftCount: number;
}

interface DocumentsContextValue {
  recentDocs: DocumentSummary[];
  presets: ExportPreset[];
  setPresets: React.Dispatch<React.SetStateAction<ExportPreset[]>>;
  activeDoc: PdfDocument | null;
  setActiveDoc: React.Dispatch<React.SetStateAction<PdfDocument | null>>;
  activeDocStats: ActiveDocStats;
  setActiveDocStats: React.Dispatch<React.SetStateAction<ActiveDocStats>>;
  isUploadingPdf: boolean;
  refreshRecentDocs: () => Promise<void>;
  uploadAndOpenPdf: (buffer: ArrayBuffer, fileName: string) => Promise<void>;
  loadSamplePdf: () => Promise<void>;
  deleteSavedDocument: (docSummary: DocumentSummary) => Promise<void>;
  consumePendingPdf: (docId: string) => PendingLoadedPdf | null;
  clearActiveDoc: () => void;
  saveToFolderTarget: SaveToFolderTarget | null;
  openSaveToFolder: (doc: PdfDocument, draftCount: number) => void;
  closeSaveToFolder: () => void;
}

const DocumentsContext = createContext<DocumentsContextValue | null>(null);

export const DocumentsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const { currentUser, backendInfo } = useAuth();
  const { preferences } = usePreferences();
  const { pushToast } = useToast();

  const [recentDocs, setRecentDocs] = useState<DocumentSummary[]>([]);
  const [presets, setPresets] = useState<ExportPreset[]>(DEFAULT_PRESETS);
  const [activeDoc, setActiveDoc] = useState<PdfDocument | null>(null);
  const [activeDocStats, setActiveDocStats] = useState<ActiveDocStats>({
    flaggedCount: 0,
    draftCount: 0,
  });
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [saveToFolderTarget, setSaveToFolderTarget] = useState<SaveToFolderTarget | null>(null);

  // Handoff cache so freshly uploaded PDF doesn't get downloaded twice on ReaderPage mount
  const pendingPdfRef = useRef<PendingLoadedPdf | null>(null);

  const destroyPendingPdf = useCallback(() => {
    if (pendingPdfRef.current) {
      void pendingPdfRef.current.pdfDoc.destroy().catch(() => {});
      pendingPdfRef.current = null;
    }
  }, []);

  const refreshRecentDocs = useCallback(async () => {
    try {
      const docs = await listDocuments();
      setRecentDocs(docs);
    } catch {
      // ignore transient boot error
    }
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setRecentDocs([]);
      setActiveDoc(null);
      setActiveDocStats({ flaggedCount: 0, draftCount: 0 });
      setSaveToFolderTarget(null);
      destroyPendingPdf();
      return;
    }

    let active = true;
    async function loadUserData() {
      const [loadedPresets, docs] = await Promise.all([
        listPresetsApi().catch(() => DEFAULT_PRESETS),
        listDocuments().catch(() => [] as DocumentSummary[]),
      ]);
      if (!active) return;
      setPresets(loadedPresets.length > 0 ? loadedPresets : DEFAULT_PRESETS);
      setRecentDocs(docs);
    }
    void loadUserData();
    return () => {
      active = false;
    };
  }, [currentUser, destroyPendingPdf]);

  useEffect(() => {
    return () => {
      destroyPendingPdf();
    };
  }, [destroyPendingPdf]);

  const consumePendingPdf = useCallback((docId: string): PendingLoadedPdf | null => {
    if (pendingPdfRef.current && pendingPdfRef.current.docId === docId) {
      const found = pendingPdfRef.current;
      pendingPdfRef.current = null;
      return found;
    }
    return null;
  }, []);

  const clearActiveDoc = useCallback(() => {
    setActiveDoc(null);
    setActiveDocStats({ flaggedCount: 0, draftCount: 0 });
    destroyPendingPdf();
  }, [destroyPendingPdf]);

  const uploadAndOpenPdf = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      setIsUploadingPdf(true);
      try {
        const { loadPdfFromBuffer } = await import('../../services/pdfService');
        let loaded = await loadPdfFromBuffer(buffer);
        if (!loaded.hasTextLayer && preferences.autoOcrOnUpload && backendInfo?.ocr) {
          pushToast(
            'info',
            'Phát hiện PDF scan ảnh — đang chạy OCR tạo text layer (vui lòng đợi vài giây)...',
          );
        }

        const { document: savedDoc, is_restored, ocr_applied } = await uploadDocument({
          buffer,
          fileName,
          totalPages: loaded.totalPages,
          hasTextLayer: loaded.hasTextLayer,
          autoOcr: preferences.autoOcrOnUpload,
        });

        if (ocr_applied || (is_restored && !loaded.hasTextLayer && savedDoc.has_text_layer)) {
          void loaded.pdfDoc.destroy().catch(() => {});
          const ocrBuffer = await fetchDocumentPdfBuffer(savedDoc.id);
          loaded = await loadPdfFromBuffer(ocrBuffer);
        }

        destroyPendingPdf();
        pendingPdfRef.current = {
          docId: savedDoc.id,
          pdfDoc: loaded.pdfDoc,
          pageTextCache: loaded.pageTextCache,
        };
        setActiveDoc(savedDoc);
        navigate(`/reader/${savedDoc.id}`, { state: { focusedPage: 1 } });

        await refreshRecentDocs();

        const storageLabel = savedDoc.storage_type === 'gdrive' ? 'Google Drive' : 'Server Disk';
        if (ocr_applied) {
          pushToast(
            'success',
            `Đã OCR xong "${savedDoc.title}" (${savedDoc.total_pages} trang) và lưu lên ${storageLabel}. Bạn có thể bôi đen chữ ngay!`,
          );
        } else if (is_restored) {
          pushToast('info', `Đã nhận diện & khôi phục dữ liệu đã lưu cho "${savedDoc.title}".`);
        } else {
          pushToast(
            'success',
            `Đã lưu "${savedDoc.title}" (${savedDoc.total_pages} trang) lên ${storageLabel}.`,
          );
        }
      } catch (err) {
        console.error(err);
        pushToast(
          'error',
          `Không thể mở/lưu file PDF: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
        );
      } finally {
        setIsUploadingPdf(false);
      }
    },
    [backendInfo?.ocr, destroyPendingPdf, navigate, preferences.autoOcrOnUpload, pushToast, refreshRecentDocs],
  );

  const loadSamplePdf = useCallback(async () => {
    try {
      const res = await fetch('/sample-english-reading.pdf');
      if (!res.ok) throw new Error('Không tìm thấy file PDF mẫu.');
      const buffer = await res.arrayBuffer();
      await uploadAndOpenPdf(buffer, 'sample-english-reading.pdf');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải PDF mẫu');
    }
  }, [pushToast, uploadAndOpenPdf]);

  const deleteSavedDocument = useCallback(
    async (docSummary: DocumentSummary) => {
      try {
        await deleteDocument(docSummary.id);
        if (activeDoc?.id === docSummary.id) {
          clearActiveDoc();
          navigate('/library', { replace: true });
        }
        await refreshRecentDocs();
        pushToast('info', `Đã xóa tài liệu "${docSummary.title}".`);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa tài liệu');
      }
    },
    [activeDoc?.id, clearActiveDoc, navigate, pushToast, refreshRecentDocs],
  );

  const openSaveToFolder = useCallback((doc: PdfDocument, draftCount: number) => {
    setSaveToFolderTarget({ doc, draftCount });
  }, []);

  const closeSaveToFolder = useCallback(() => {
    setSaveToFolderTarget(null);
  }, []);

  return (
    <DocumentsContext.Provider
      value={{
        recentDocs,
        presets,
        setPresets,
        activeDoc,
        setActiveDoc,
        activeDocStats,
        setActiveDocStats,
        isUploadingPdf,
        refreshRecentDocs,
        uploadAndOpenPdf,
        loadSamplePdf,
        deleteSavedDocument,
        consumePendingPdf,
        clearActiveDoc,
        saveToFolderTarget,
        openSaveToFolder,
        closeSaveToFolder,
      }}
    >
      {children}
    </DocumentsContext.Provider>
  );
};

export function useDocuments(): DocumentsContextValue {
  const ctx = useContext(DocumentsContext);
  if (!ctx) throw new Error('useDocuments must be used within DocumentsProvider');
  return ctx;
}
