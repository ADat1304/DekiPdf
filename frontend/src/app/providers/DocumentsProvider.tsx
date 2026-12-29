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
import type { NotebookPart } from '../../services/notebook';
import { isPdfFile } from '../../shared/utils/notebookFiles';
import { useAuth } from './AuthProvider';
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
}

export interface SaveToFolderTarget {
  doc: PdfDocument;
  draftCount: number;
  onSaved?: () => void;
}

/** `error` only while nothing was ever loaded; a failed refresh keeps the list it had. */
export type DocsStatus = 'loading' | 'ready' | 'error';

interface DocumentsContextValue {
  recentDocs: DocumentSummary[];
  docsStatus: DocsStatus;
  presets: ExportPreset[];
  setPresets: React.Dispatch<React.SetStateAction<ExportPreset[]>>;
  activeDoc: PdfDocument | null;
  setActiveDoc: React.Dispatch<React.SetStateAction<PdfDocument | null>>;
  activeDocStats: ActiveDocStats;
  setActiveDocStats: React.Dispatch<React.SetStateAction<ActiveDocStats>>;
  isUploadingPdf: boolean;
  refreshRecentDocs: () => Promise<void>;
  /** Set while a note page is open: files opened meanwhile are put on it. */
  addToOpenBoardRef: React.MutableRefObject<((docId: string) => Promise<void>) | null>;
  /** One PDF opens directly; several files or images go through the join dialog. */
  openFiles: (files: File[]) => Promise<void>;
  notebookFiles: File[] | null;
  createNotebook: (parts: NotebookPart[], name: string) => Promise<void>;
  closeNotebook: () => void;
  loadSamplePdf: () => Promise<void>;
  /** Save a PDF in the library without opening it; throws when that fails. */
  uploadPdf: (buffer: ArrayBuffer, fileName: string) => Promise<PdfDocument>;
  deleteSavedDocument: (docSummary: DocumentSummary) => Promise<void>;
  consumePendingPdf: (docId: string) => PendingLoadedPdf | null;
  clearActiveDoc: () => void;
  saveToFolderTarget: SaveToFolderTarget | null;
  openSaveToFolder: (doc: PdfDocument, draftCount: number, onSaved?: () => void) => void;
  closeSaveToFolder: () => void;
}

const DocumentsContext = createContext<DocumentsContextValue | null>(null);

export const DocumentsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const { currentUser, backendInfo } = useAuth();
  const { pushToast } = useToast();

  const [recentDocs, setRecentDocs] = useState<DocumentSummary[]>([]);
  const [docsStatus, setDocsStatus] = useState<DocsStatus>('loading');
  const [presets, setPresets] = useState<ExportPreset[]>(DEFAULT_PRESETS);
  const [activeDoc, setActiveDoc] = useState<PdfDocument | null>(null);
  const [activeDocStats, setActiveDocStats] = useState<ActiveDocStats>({
    flaggedCount: 0,
  });
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [notebookFiles, setNotebookFiles] = useState<File[] | null>(null);
  const [saveToFolderTarget, setSaveToFolderTarget] = useState<SaveToFolderTarget | null>(null);

  // Handoff cache so freshly uploaded PDF doesn't get downloaded twice when its board opens
  const pendingPdfRef = useRef<PendingLoadedPdf | null>(null);

  const addToOpenBoardRef = useRef<((docId: string) => Promise<void>) | null>(null);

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
      setDocsStatus('ready');
    } catch {
      setDocsStatus((prev) => (prev === 'ready' ? prev : 'error'));
    }
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setRecentDocs([]);
      setDocsStatus('loading');
      setActiveDoc(null);
      setActiveDocStats({ flaggedCount: 0 });
      setSaveToFolderTarget(null);
      setNotebookFiles(null);
      destroyPendingPdf();
      return;
    }

    let active = true;
    async function loadUserData() {
      const [loadedPresets, docs] = await Promise.all([
        listPresetsApi().catch(() => DEFAULT_PRESETS),
        listDocuments().catch(() => null),
      ]);
      if (!active) return;
      setPresets(loadedPresets.length > 0 ? loadedPresets : DEFAULT_PRESETS);
      if (docs) {
        setRecentDocs(docs);
        setDocsStatus('ready');
      } else {
        setDocsStatus((prev) => (prev === 'ready' ? prev : 'error'));
      }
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
    setActiveDocStats({ flaggedCount: 0 });
    destroyPendingPdf();
  }, [destroyPendingPdf]);

  const uploadPdf = useCallback(
    async (buffer: ArrayBuffer, fileName: string): Promise<PdfDocument> => {
      setIsUploadingPdf(true);
      try {
        const { loadPdfFromBuffer } = await import('../../services/pdfService');
        let loaded = await loadPdfFromBuffer(buffer);
        const { document: savedDoc, is_restored } = await uploadDocument({
          buffer,
          fileName,
          totalPages: loaded.totalPages,
          hasTextLayer: loaded.hasTextLayer,
        });

        // The saved copy may already hold text that was read from the scan on the server
        if (is_restored && !loaded.hasTextLayer && savedDoc.has_text_layer) {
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
        void refreshRecentDocs();

        const storageLabel = savedDoc.storage_type === 'r2' ? 'Cloudflare R2' : 'Server Disk';
        if (is_restored) {
          pushToast('info', `Đã nhận diện & khôi phục dữ liệu đã lưu cho "${savedDoc.title}".`);
        } else {
          pushToast(
            'success',
            `Đã lưu "${savedDoc.title}" (${savedDoc.total_pages} trang) lên ${storageLabel}.`,
          );
        }
        return savedDoc;
      } finally {
        setIsUploadingPdf(false);
      }
    },
    [destroyPendingPdf, pushToast, refreshRecentDocs],
  );

  const uploadAndOpenPdf = useCallback(
    async (buffer: ArrayBuffer, fileName: string): Promise<boolean> => {
      try {
        // Read before the upload, so the PDF still goes on this page when the user leaves meanwhile
        const addToBoard = addToOpenBoardRef.current;
        const savedDoc = await uploadPdf(buffer, fileName);
        if (addToBoard) {
          await addToBoard(savedDoc.id);
          return true;
        }
        setActiveDoc(savedDoc);
        navigate(`/reader/${savedDoc.id}`, { state: { focusedPage: 1 } });
        return true;
      } catch (err) {
        console.error(err);
        pushToast(
          'error',
          `Không thể mở/lưu file PDF: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
        );
        return false;
      }
    },
    [navigate, pushToast, uploadPdf],
  );

  const openFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      if (files.length === 1 && isPdfFile(files[0])) {
        await uploadAndOpenPdf(await files[0].arrayBuffer(), files[0].name);
      } else {
        setNotebookFiles(files);
      }
    },
    [uploadAndOpenPdf],
  );

  const closeNotebook = useCallback(() => setNotebookFiles(null), []);

  const maxPdfMb = backendInfo?.maxPdfMb ?? 0;
  const createNotebook = useCallback(
    async (parts: NotebookPart[], name: string) => {
      const { assertFits, mergeParts } = await import('../../services/notebook');
      const bytes = await mergeParts(parts);
      assertFits(bytes, maxPdfMb);
      // The server takes the title from the file name, where these characters do not survive
      const fileName = `${name.replace(/[/\\"]/g, '-')}.pdf`;
      if (await uploadAndOpenPdf(new Uint8Array(bytes).buffer, fileName)) setNotebookFiles(null);
    },
    [maxPdfMb, uploadAndOpenPdf],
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

  const openSaveToFolder = useCallback((doc: PdfDocument, draftCount: number, onSaved?: () => void) => {
    setSaveToFolderTarget({ doc, draftCount, onSaved });
  }, []);

  const closeSaveToFolder = useCallback(() => {
    setSaveToFolderTarget(null);
  }, []);

  return (
    <DocumentsContext.Provider
      value={{
        recentDocs,
        docsStatus,
        presets,
        setPresets,
        activeDoc,
        setActiveDoc,
        activeDocStats,
        setActiveDocStats,
        isUploadingPdf,
        refreshRecentDocs,
        addToOpenBoardRef,
        openFiles,
        notebookFiles,
        createNotebook,
        closeNotebook,
        loadSamplePdf,
        uploadPdf,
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
