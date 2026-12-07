import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowLeft,
  BookOpen,
  Cloud,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  GraduationCap,
  HardDrive,
  Home,
  LogOut,
  Settings,
  Trash2,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { DEFAULT_PRESETS } from './db/dekidb';
import {
  checkBackendHealth,
  clearAuthToken,
  clearPageInkStrokesApi,
  createAnnotationApi,
  createInkStrokeApi,
  createManualFlashcardApi,
  createPresetApi,
  createVocabFileApi,
  createVocabFolderApi,
  deleteAnnotationApi,
  deleteDocument,
  deleteFlashcardApi,
  deleteInkStrokeApi,
  downloadExportFile,
  fetchCurrentUser,
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  listDocuments,
  listPresetsApi,
  listVocabFoldersApi,
  runDocumentOcr,
  runFlaggedExtraction,
  toggleAllFlashcardsApi,
  updateAnnotationApi,
  updateDocument,
  updateFlashcardApi,
  updateInkStrokeApi,
  updatePresetApi,
  uploadDocument,
} from './services/api';
import { exportPdfWithInkStrokes, triggerPdfDownload } from './services/pdfInkExport';
import { loadPdfFromBuffer } from './services/pdfService';
import type {
  AiRuntimeSettings,
  AnnotationItem,
  AuthUser,
  DocumentSummary,
  ExportPreset,
  ExtractionBatch,
  FlashcardDraft,
  InkPoint,
  InkStroke,
  InkTool,
  ItemType,
  NormalizedRect,
  PdfDocument,
  VocabFolder,
} from './types/erd';
import { PdfWorkspace } from './components/PdfWorkspace';
import { ReviewExportView } from './components/ReviewExportView';
import { StudyFlashcardsView } from './components/StudyFlashcardsView';
import { SettingsView, type AppPreferences } from './components/SettingsView';
import { AuthView } from './components/AuthView';

type AppTab = 'reader' | 'review' | 'study' | 'settings';

interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export const App: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const readerMatch = matchPath('/reader/:docId', location.pathname);
  const reviewMatch = matchPath('/review/:docId', location.pathname);
  const routeDocId = readerMatch?.params.docId || reviewMatch?.params.docId || null;

  const activeTab: AppTab = location.pathname.startsWith('/settings')
    ? 'settings'
    : location.pathname.startsWith('/study')
      ? 'study'
      : location.pathname.startsWith('/review')
        ? 'review'
        : 'reader';

  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [recentDocs, setRecentDocs] = useState<DocumentSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<PdfDocument | null>(null);
  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [pageTextCache, setPageTextCache] = useState<Map<number, string>>(() => new Map());

  const goBackOrFallback = useCallback(
    (fallbackPath: string) => {
      const idx =
        typeof window !== 'undefined' &&
        window.history.state &&
        typeof window.history.state.idx === 'number'
          ? window.history.state.idx
          : 0;
      if (idx > 0) {
        navigate(-1);
      } else {
        navigate(fallbackPath);
      }
    },
    [navigate],
  );

  const setActiveTab = useCallback(
    (tab: AppTab, docIdOverride?: string | null) => {
      if (tab === 'settings') {
        navigate('/settings');
        return;
      }
      if (tab === 'study') {
        navigate(docIdOverride ? `/study/doc/${docIdOverride}` : '/study');
        return;
      }
      const targetDocId = docIdOverride === undefined ? currentDoc?.id : docIdOverride;
      if (tab === 'review') {
        navigate(targetDocId ? `/review/${targetDocId}` : '/library');
        return;
      }
      navigate(targetDocId ? `/reader/${targetDocId}` : '/library');
    },
    [currentDoc?.id, navigate],
  );

  const isStudyLearnMode = Boolean(
    location.pathname === '/study/all/learn' ||
      matchPath('/study/file/:fileId/learn', location.pathname) ||
      matchPath('/study/doc/:docId/learn', location.pathname),
  );

  // Never allow an empty "/" or unknown path; always normalize to explicit page URLs
  useEffect(() => {
    if (!authChecked) return;
    const p = location.pathname;
    const isAuthPath = p === '/login' || p === '/register';
    if (!currentUser) {
      if (!isAuthPath) {
        navigate('/login', { replace: true });
      }
      return;
    }
    if (isAuthPath) {
      navigate('/library', { replace: true });
      return;
    }
    const valid =
      p === '/library' ||
      Boolean(matchPath('/reader/:docId', p)) ||
      Boolean(matchPath('/review/:docId', p)) ||
      p === '/study' ||
      p === '/study/all' ||
      p === '/study/all/learn' ||
      p === '/study/library' ||
      p === '/study/create' ||
      Boolean(matchPath('/study/file/:fileId', p)) ||
      Boolean(matchPath('/study/file/:fileId/learn', p)) ||
      Boolean(matchPath('/study/doc/:docId', p)) ||
      Boolean(matchPath('/study/doc/:docId/learn', p)) ||
      p === '/settings';
    if (!valid) {
      navigate('/library', { replace: true });
    }
  }, [authChecked, currentUser, location.pathname, navigate]);

  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [inkStrokes, setInkStrokes] = useState<InkStroke[]>([]);
  const [drafts, setDrafts] = useState<FlashcardDraft[]>([]);
  const [latestBatch, setLatestBatch] = useState<ExtractionBatch | null>(null);
  const [presets, setPresets] = useState<ExportPreset[]>(DEFAULT_PRESETS);

  const [focusedPage, setFocusedPage] = useState<number | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isRunningOcr, setIsRunningOcr] = useState(false);

  // Save current PDF flashcards to a VocabFolder
  const [showSaveFolderModal, setShowSaveFolderModal] = useState(false);
  const [saveFolders, setSaveFolders] = useState<VocabFolder[]>([]);
  const [saveFolderId, setSaveFolderId] = useState('');
  const [saveNewFolderName, setSaveNewFolderName] = useState('');
  const [saveDeckName, setSaveDeckName] = useState('');
  const [isSavingToFolder, setIsSavingToFolder] = useState(false);
  const [preferences, setPreferences] = useState<AppPreferences>(() => {
    try {
      const ctrl = localStorage.getItem('dekipdf_ctrl_wheel_zoom');
      const ocr = localStorage.getItem('dekipdf_auto_ocr');
      const front = localStorage.getItem('dekipdf_flashcard_front');
      return {
        ctrlWheelZoom: ctrl === null ? true : ctrl === 'true',
        autoOcrOnUpload: ocr === null ? true : ocr === 'true',
        flashcardFront: front === 'vi' ? 'vi' : 'en',
      };
    } catch {
      return { ctrlWheelZoom: true, autoOcrOnUpload: true, flashcardFront: 'en' };
    }
  });

  const [backendDefaultProvider, setBackendDefaultProvider] = useState('heuristic');
  const [backendInfo, setBackendInfo] = useState<{ db: string; storage: string; ocr: boolean } | null>(null);
  const [aiSettings, setAiSettings] = useState<AiRuntimeSettings>(() => {
    try {
      const saved = sessionStorage.getItem('dekipdf_ai_settings');
      if (saved) return JSON.parse(saved) as AiRuntimeSettings;
    } catch {
      // ignore
    }
    return {
      provider: 'auto',
      apiKey: '',
      aiModel: '',
      preserveEditedOnRescan: true,
    };
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshRecentDocs = useCallback(async () => {
    try {
      const docs = await listDocuments();
      setRecentDocs(docs);
    } catch {
      // ignore on transient boot
    }
  }, []);

  const refreshWorkspace = useCallback(async (documentId: string) => {
    const ws = await fetchDocumentWorkspace(documentId);
    setCurrentDoc(ws.document);
    setAnnotations(ws.annotations);
    setInkStrokes(ws.ink_strokes || []);
    setDrafts(ws.drafts);
    setLatestBatch(ws.latest_batch);
  }, []);

  const handleLogout = useCallback(() => {
    clearAuthToken();
    setCurrentUser(null);
    setCurrentDoc(null);
    setPdfProxy(null);
    setPageTextCache(new Map());
    setRecentDocs([]);
    setAnnotations([]);
    setInkStrokes([]);
    setDrafts([]);
    setLatestBatch(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  useEffect(() => {
    const onUnauthorized = () => {
      handleLogout();
      pushToast('info', 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    };
    window.addEventListener('dekipdf:unauthorized', onUnauthorized);
    return () => window.removeEventListener('dekipdf:unauthorized', onUnauthorized);
  }, [handleLogout, pushToast]);

  useEffect(() => {
    async function bootAuth() {
      const [health, me] = await Promise.all([
        checkBackendHealth(),
        fetchCurrentUser(),
      ]);
      if (health) {
        setBackendDefaultProvider(health.default_provider);
        setBackendInfo({
          db: health.db_dialect || 'mysql',
          storage: health.storage_mode || 'local',
          ocr: Boolean(health.ocr_available),
        });
      }
      setCurrentUser(me);
      setAuthChecked(true);
    }
    bootAuth();
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    async function loadUserData() {
      const [loadedPresets, docs] = await Promise.all([
        listPresetsApi().catch(() => DEFAULT_PRESETS),
        listDocuments().catch(() => [] as DocumentSummary[]),
      ]);
      setPresets(loadedPresets.length > 0 ? loadedPresets : DEFAULT_PRESETS);
      setRecentDocs(docs);
    }
    loadUserData();
  }, [currentUser]);

  const openPdfBuffer = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      setIsLoadingPdf(true);
      try {
        let loaded = await loadPdfFromBuffer(buffer);
        if (!loaded.hasTextLayer && preferences.autoOcrOnUpload && backendInfo?.ocr) {
          pushToast('info', 'Phát hiện PDF scan ảnh — đang chạy OCR tạo text layer (vui lòng đợi vài giây)...');
        }

        const { document: savedDoc, is_restored, ocr_applied } = await uploadDocument({
          buffer,
          fileName,
          totalPages: loaded.totalPages,
          hasTextLayer: loaded.hasTextLayer,
          autoOcr: preferences.autoOcrOnUpload,
        });

        // If backend OCR'd the PDF (or restored a previously OCR'd copy), reload the OCR'd binary
        if (ocr_applied || (is_restored && !loaded.hasTextLayer && savedDoc.has_text_layer)) {
          const ocrBuffer = await fetchDocumentPdfBuffer(savedDoc.id);
          loaded = await loadPdfFromBuffer(ocrBuffer);
        }

        setPdfProxy(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setActiveTab('reader', savedDoc.id);
        setFocusedPage(1);

        await refreshWorkspace(savedDoc.id);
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
        setIsLoadingPdf(false);
      }
    },
    [preferences.autoOcrOnUpload, backendInfo?.ocr, pushToast, refreshRecentDocs, refreshWorkspace],
  );

  const handleRunOcrOnCurrentDoc = useCallback(async () => {
    if (!currentDoc) return;
    setIsRunningOcr(true);
    pushToast('info', 'Đang chạy OCR nhận diện chữ cho tài liệu (có thể mất vài giây)...');
    try {
      const { document: updatedDoc, ocr_applied } = await runDocumentOcr(currentDoc.id);
      if (ocr_applied) {
        const ocrBuffer = await fetchDocumentPdfBuffer(updatedDoc.id);
        const loaded = await loadPdfFromBuffer(ocrBuffer);
        setPdfProxy(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setCurrentDoc(updatedDoc);
        await refreshRecentDocs();
        pushToast('success', 'OCR hoàn tất! Bây giờ bạn có thể bôi đen chữ trực tiếp trên trang PDF.');
      } else {
        pushToast('info', 'Tài liệu này đã có text layer hoặc chưa chạy được OCR.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi chạy OCR');
    } finally {
      setIsRunningOcr(false);
    }
  }, [currentDoc, pushToast, refreshRecentDocs]);

  const isManualDeckDoc = (doc: Pick<PdfDocument, 'file_hash' | 'storage_ref'> | null | undefined) =>
    Boolean(doc && (doc.file_hash === 'manual-deck-default' || doc.storage_ref === 'manual'));

  const handleOpenSavedDocument = async (docSummary: DocumentSummary, targetTab: AppTab = 'reader') => {
    if (targetTab === 'reader' && isManualDeckDoc(docSummary)) {
      setPdfProxy(null);
      setActiveTab('reader', null);
      pushToast('info', 'Bộ thẻ tự tạo không có file PDF — hãy chọn một file PDF bên dưới để mở.');
      return;
    }
    setIsLoadingPdf(true);
    try {
      if (targetTab === 'reader') {
        const [buffer, ws] = await Promise.all([
          fetchDocumentPdfBuffer(docSummary.id),
          fetchDocumentWorkspace(docSummary.id),
        ]);
        const loaded = await loadPdfFromBuffer(buffer);
        setPdfProxy(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setCurrentDoc(ws.document);
        setAnnotations(ws.annotations);
        setInkStrokes(ws.ink_strokes || []);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
        setActiveTab('reader', ws.document.id);
        setFocusedPage(1);
      } else {
        const ws = await fetchDocumentWorkspace(docSummary.id);
        setPdfProxy(null);
        setPageTextCache(new Map());
        setCurrentDoc(ws.document);
        setAnnotations(ws.annotations);
        setInkStrokes(ws.ink_strokes || []);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
        setActiveTab(targetTab, ws.document.id);
      }
      await refreshRecentDocs();
    } catch (err) {
      pushToast(
        'error',
        `Không mở được tài liệu: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
      );
    } finally {
      setIsLoadingPdf(false);
    }
  };

  const handleDeleteSavedDocument = async (docSummary: DocumentSummary) => {
    try {
      await deleteDocument(docSummary.id);
      if (currentDoc?.id === docSummary.id) {
        setCurrentDoc(null);
        setPdfProxy(null);
        navigate('/library', { replace: true });
      }
      await refreshRecentDocs();
      pushToast('info', `Đã xóa tài liệu "${docSummary.title}".`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa tài liệu');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await openPdfBuffer(buffer, file.name);
    e.target.value = '';
  };

  const handleLoadSamplePdf = async () => {
    try {
      const res = await fetch('/sample-english-reading.pdf');
      if (!res.ok) throw new Error('Không tìm thấy file PDF mẫu.');
      const buffer = await res.arrayBuffer();
      await openPdfBuffer(buffer, 'sample-english-reading.pdf');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải PDF mẫu');
    }
  };

  const handleGoHome = async () => {
    setCurrentDoc(null);
    setPdfProxy(null);
    setPageTextCache(new Map());
    navigate('/library');
    await refreshRecentDocs();
  };

  // Hydrate document automatically on direct URL visit or browser refresh (/reader/:docId, /review/:docId)
  const routeLoadingRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentUser || !routeDocId) return;
    const targetMode = activeTab === 'review' ? 'review' : 'reader';
    const key = `${targetMode}:${routeDocId}`;
    const alreadyLoaded =
      currentDoc?.id === routeDocId && (targetMode === 'review' || Boolean(pdfProxy));
    if (alreadyLoaded || routeLoadingRef.current === key) return;

    routeLoadingRef.current = key;
    setIsLoadingPdf(true);
    (async () => {
      try {
        const ws = await fetchDocumentWorkspace(routeDocId);
        if (targetMode === 'reader' && isManualDeckDoc(ws.document)) {
          setPdfProxy(null);
          navigate('/library', { replace: true });
          return;
        }
        if (targetMode === 'reader') {
          const buffer = await fetchDocumentPdfBuffer(routeDocId);
          const loaded = await loadPdfFromBuffer(buffer);
          setPdfProxy(loaded.pdfDoc);
          setPageTextCache(loaded.pageTextCache);
        }
        setCurrentDoc(ws.document);
        setAnnotations(ws.annotations);
        setInkStrokes(ws.ink_strokes || []);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
      } catch (err) {
        pushToast('error', `Không tải được tài liệu từ URL: ${err instanceof Error ? err.message : 'Lỗi'}`);
        navigate('/library', { replace: true });
      } finally {
        setIsLoadingPdf(false);
        routeLoadingRef.current = null;
      }
    })();
  }, [activeTab, currentDoc?.id, currentUser, navigate, pdfProxy, pushToast, routeDocId]);

  const handleCreateAnnotation = async (payload: {
    pageNumber: number;
    itemType: ItemType;
    selectedText: string | null;
    userInput: string | null;
    contextText: string | null;
    rects: NormalizedRect[];
    color: string;
    isFlagged: boolean;
  }) => {
    if (!currentDoc) return;
    await createAnnotationApi(currentDoc.id, {
      page_number: payload.pageNumber,
      item_type: payload.itemType,
      selected_text: payload.selectedText,
      user_input: payload.userInput,
      context_text: payload.contextText,
      anchor_json: {
        rects: payload.rects,
        notePosition: payload.rects[0]
          ? { x: payload.rects[0].x, y: payload.rects[0].y }
          : { x: 0.9, y: 0.08 },
      },
      color: payload.color,
      is_flagged: payload.isFlagged,
    });
    await refreshWorkspace(currentDoc.id);
    pushToast(
      'success',
      payload.itemType === 'highlight' ? 'Đã lưu Highlight.' : 'Đã lưu Note cấu trúc.',
    );
  };

  const handleUpdateAnnotation = async (id: string, patch: Partial<AnnotationItem>) => {
    if (!currentDoc) return;
    await updateAnnotationApi(id, {
      user_input: patch.user_input,
      color: patch.color,
      is_flagged: patch.is_flagged,
    });
    await refreshWorkspace(currentDoc.id);
  };

  const handleDeleteAnnotation = async (id: string) => {
    if (!currentDoc) return;
    await deleteAnnotationApi(id);
    await refreshWorkspace(currentDoc.id);
  };

  const handleCreateInkStroke = async (payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  }): Promise<InkStroke | null> => {
    if (!currentDoc) return null;
    try {
      const created = await createInkStrokeApi(currentDoc.id, payload);
      setInkStrokes((prev) => [...prev, created]);
      return created;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu nét vẽ');
      return null;
    }
  };

  const handleUpdateInkStroke = async (
    strokeId: string,
    patch: Partial<Pick<InkStroke, 'text_content' | 'color' | 'stroke_width'>>,
  ) => {
    try {
      const updated = await updateInkStrokeApi(strokeId, patch);
      setInkStrokes((prev) => prev.map((s) => (s.id === strokeId ? updated : s)));
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật nét vẽ');
    }
  };

  const handleDeleteInkStroke = async (strokeId: string) => {
    setInkStrokes((prev) => prev.filter((s) => s.id !== strokeId));
    try {
      await deleteInkStrokeApi(strokeId);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa nét vẽ');
      if (currentDoc) await refreshWorkspace(currentDoc.id);
    }
  };

  const handleClearPageInkStrokes = async (pageNumber: number) => {
    if (!currentDoc) return;
    setInkStrokes((prev) => prev.filter((s) => s.page_number !== pageNumber));
    try {
      await clearPageInkStrokesApi(currentDoc.id, pageNumber);
      pushToast('info', `Đã xóa toàn bộ nét vẽ ở trang ${pageNumber}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa nét vẽ của trang');
      await refreshWorkspace(currentDoc.id);
    }
  };

  const handleDownloadAnnotatedPdf = async () => {
    if (!currentDoc) return;
    setIsExportingPdf(true);
    try {
      const rawPdf = await fetchDocumentPdfBuffer(currentDoc.id);
      const annotatedBytes = await exportPdfWithInkStrokes(rawPdf, inkStrokes);
      triggerPdfDownload(annotatedBytes, `${currentDoc.title}-annotated.pdf`);
      pushToast(
        'success',
        `Đã xuất file "${currentDoc.title}-annotated.pdf" kèm ${inkStrokes.length} nét vẽ/ghi chú.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể xuất file PDF đã vẽ');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleOpenSaveToFolder = async () => {
    if (!currentDoc) return;
    setSaveDeckName(currentDoc.title);
    setSaveNewFolderName('');
    setShowSaveFolderModal(true);
    try {
      const list = await listVocabFoldersApi();
      setSaveFolders(list);
      setSaveFolderId(list[0]?.id || '');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải danh sách thư mục');
    }
  };

  const handleConfirmSaveToFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentDoc || !saveDeckName.trim() || isSavingToFolder) return;
    setIsSavingToFolder(true);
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
        document_id: currentDoc.id,
      });
      setShowSaveFolderModal(false);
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
      setIsSavingToFolder(false);
    }
  };

  const handleScanFlagged = async () => {
    if (!currentDoc) return;
    const flaggedItems = annotations.filter((a) => a.is_flagged);
    if (flaggedItems.length === 0) {
      pushToast('info', 'Hãy cắm cờ ít nhất 1 Highlight hoặc Note trước khi quét AI.');
      return;
    }

    setIsScanning(true);
    try {
      const response = await runFlaggedExtraction({
        documentId: currentDoc.id,
        documentTitle: currentDoc.title,
        items: flaggedItems,
        provider: aiSettings.provider,
        apiKey: aiSettings.apiKey,
        aiModel: aiSettings.aiModel,
        preserveEdited: aiSettings.preserveEditedOnRescan,
      });

      await refreshWorkspace(currentDoc.id);

      if (response.status === 'failed') {
        pushToast('error', response.error_message || 'Quét AI thất bại.');
      } else {
        const extra =
          response.skipped_edited_count > 0
            ? ` (giữ nguyên ${response.skipped_edited_count} thẻ đã tự sửa)`
            : '';
        pushToast('success', `AI (${response.ai_model}) đã tạo ${response.added_count} thẻ nháp${extra}.`);
        setActiveTab('review');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi kết nối FastAPI');
    } finally {
      setIsScanning(false);
    }
  };

  const handleUpdateDraft = async (id: string, patch: Partial<FlashcardDraft>) => {
    if (!currentDoc) return;
    // Optimistic update for smooth textarea typing, then sync
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    await updateFlashcardApi(id, {
      term: patch.term,
      definition: patch.definition,
      is_selected: patch.is_selected,
      review_status: patch.review_status,
    });
  };

  const handleDeleteDraft = async (id: string) => {
    if (!currentDoc) return;
    await deleteFlashcardApi(id);
    await refreshWorkspace(currentDoc.id);
  };

  const handleAddManualDraft = async (
    term: string,
    definition: string,
    pageNumber: number | null,
  ) => {
    if (!currentDoc) return;
    await createManualFlashcardApi(currentDoc.id, {
      term,
      definition,
      page_number: pageNumber,
    });
    await refreshWorkspace(currentDoc.id);
  };

  const handleToggleAllSelection = async (selected: boolean) => {
    if (!currentDoc) return;
    await toggleAllFlashcardsApi(currentDoc.id, selected);
    await refreshWorkspace(currentDoc.id);
  };

  const activePreset = useMemo(() => {
    if (currentDoc?.last_export_preset_id) {
      const found = presets.find((p) => p.id === currentDoc.last_export_preset_id);
      if (found) return found;
    }
    return presets.find((p) => p.is_default) || presets[0] || DEFAULT_PRESETS[0];
  }, [currentDoc, presets]);

  const handleSelectPreset = async (presetId: string) => {
    if (!currentDoc) return;
    const updated = await updateDocument(currentDoc.id, { last_export_preset_id: presetId });
    setCurrentDoc(updated);
  };

  const handleUpdateActivePreset = async (patch: Partial<ExportPreset>) => {
    const updated = await updatePresetApi(activePreset.id, {
      name: patch.name,
      export_format: patch.export_format,
      term_def_delimiter: patch.term_def_delimiter,
      card_delimiter: patch.card_delimiter,
      include_header: patch.include_header,
      escape_strategy: patch.escape_strategy,
      is_default: patch.is_default,
    });
    setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleSaveAsNewPreset = async (name: string) => {
    const created = await createPresetApi({
      name,
      export_format: activePreset.export_format,
      term_def_delimiter: activePreset.term_def_delimiter,
      card_delimiter: activePreset.card_delimiter,
      include_header: activePreset.include_header,
      escape_strategy: activePreset.escape_strategy,
      is_default: false,
    });
    setPresets((prev) => [...prev, created]);
    await handleSelectPreset(created.id);
    pushToast('success', `Đã lưu preset "${name}".`);
  };

  const handleDownloadExport = async () => {
    if (!currentDoc) return;
    const selected = drafts.filter((d) => d.is_selected);
    if (selected.length === 0) return;

    setIsExporting(true);
    try {
      const { conflictsHeader } = await downloadExportFile({
        documentTitle: currentDoc.title,
        preset: activePreset,
        cards: selected,
      });
      if (conflictsHeader) {
        pushToast(
          'info',
          `Đã xuất ${selected.length} thẻ (đã xử lý xung đột delimiter BR-05 ở thẻ: ${conflictsHeader}).`,
        );
      } else {
        pushToast('success', `Đã xuất ${selected.length} thẻ ra file .${activePreset.export_format}.`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xuất file');
    } finally {
      setIsExporting(false);
    }
  };

  const hasSelectedPdf = Boolean(currentDoc && !isManualDeckDoc(currentDoc));
  const flaggedCount = annotations.filter((a) => a.is_flagged).length;
  const totalSavedFlashcards = recentDocs.reduce((sum, d) => sum + d.draft_count, 0);
  const canGoBack =
    typeof window !== 'undefined' &&
    window.history.state &&
    typeof window.history.state.idx === 'number' &&
    window.history.state.idx > 0;

  if (!authChecked) {
    return (
      <div className="auth-page">
        <div className="auth-loading-card">Đang kiểm tra phiên đăng nhập...</div>
      </div>
    );
  }

  if (!currentUser) {
    const authMode = location.pathname === '/register' ? 'register' : 'login';
    return (
      <AuthView
        mode={authMode}
        onSwitchMode={(nextMode) => navigate(nextMode === 'register' ? '/register' : '/login')}
        onAuthenticated={(user) => {
          setCurrentUser(user);
          navigate('/library', { replace: true });
          pushToast('success', `Chào mừng ${user.display_name}!`);
        }}
      />
    );
  }

  return (
    <div className={`app-shell ${isStudyLearnMode ? 'focus-mode' : ''}`}>
      {!isStudyLearnMode && (
      <header className="top-navbar">
        <div className="brand-block">
          <div className="brand-logo">DP</div>
          <div>
            <div className="brand-title">DekiPdf</div>
            <div className="brand-sub">
              {backendInfo
                ? `DB: ${backendInfo.db.toUpperCase()} · Storage: ${backendInfo.storage === 'gdrive' ? 'Google Drive' : 'Local'}`
                : 'PDF English Flashcard Studio'}
            </div>
          </div>
        </div>

        <nav className="main-tabs">
          <button
            type="button"
            className={`main-tab-btn ${activeTab === 'reader' ? 'active' : ''}`}
            onClick={async () => {
              if (currentDoc && !pdfProxy && !isManualDeckDoc(currentDoc)) {
                await handleOpenSavedDocument(
                  { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                  'reader',
                );
              } else if (isManualDeckDoc(currentDoc)) {
                setActiveTab('reader', null);
              } else {
                setActiveTab('reader');
              }
            }}
          >
            <BookOpen size={15} />
            Đọc PDF & Đánh dấu
            {hasSelectedPdf && <span className="tab-badge">{flaggedCount} cờ</span>}
          </button>
          <button
            type="button"
            className={`main-tab-btn ${activeTab === 'study' ? 'active' : ''}`}
            onClick={() => setActiveTab('study')}
          >
            <GraduationCap size={15} />
            Học Flashcard
            <span className="tab-badge">{currentDoc ? drafts.length : totalSavedFlashcards}</span>
          </button>
        </nav>

        <div className="header-actions">
          {currentDoc && (
            <>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={handleGoHome}
                title="Quay về danh sách tài liệu đã lưu"
              >
                <Home size={14} /> Tài liệu
              </button>
              <span className="active-doc-pill" title={currentDoc.file_name}>
                <FileText size={14} /> {currentDoc.title}
              </span>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoadingPdf}
          >
            <Upload size={14} /> {isLoadingPdf ? 'Đang xử lý...' : 'Mở PDF'}
          </button>
          <button
            type="button"
            className={`btn-icon ${activeTab === 'settings' ? 'active' : ''}`}
            aria-label="Cài đặt"
            title="Cài đặt ứng dụng"
            onClick={() => {
              if (activeTab === 'settings') {
                goBackOrFallback('/library');
              } else {
                setActiveTab('settings');
              }
            }}
          >
            <Settings size={16} />
          </button>
          <span className="user-account-pill" title={currentUser.email}>
            {currentUser.avatar_url ? (
              <img src={currentUser.avatar_url} alt="" className="user-avatar-img" />
            ) : (
              <UserIcon size={13} />
            )}
            <span className="user-account-name">{currentUser.display_name}</span>
          </span>
          <button
            type="button"
            className="btn-icon"
            aria-label="Đăng xuất"
            title="Đăng xuất"
            onClick={handleLogout}
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>
      )}

      {!isStudyLearnMode && canGoBack && (
        <div className="sub-back-bar">
          <button
            type="button"
            className="sub-back-btn"
            aria-label="Quay lại trang trước"
            title="Quay lại trang trước"
            onClick={() => goBackOrFallback('/library')}
          >
            <ArrowLeft size={14} />
            <span>Quay lại</span>
          </button>
        </div>
      )}

      <main className={`app-main ${isStudyLearnMode ? 'app-main-focus' : ''}`}>
        {activeTab === 'settings' ? (
          <SettingsView
            aiSettings={aiSettings}
            preferences={preferences}
            backendDefaultProvider={backendDefaultProvider}
            backendInfo={backendInfo}
            onSaveAll={(nextAi, nextPrefs) => {
              setAiSettings(nextAi);
              setPreferences(nextPrefs);
              try {
                sessionStorage.setItem('dekipdf_ai_settings', JSON.stringify(nextAi));
                localStorage.setItem('dekipdf_ctrl_wheel_zoom', String(nextPrefs.ctrlWheelZoom));
                localStorage.setItem('dekipdf_auto_ocr', String(nextPrefs.autoOcrOnUpload));
                localStorage.setItem('dekipdf_flashcard_front', nextPrefs.flashcardFront);
              } catch {
                // ignore
              }
              pushToast('success', 'Đã lưu cài đặt.');
              goBackOrFallback('/library');
            }}
            onBack={() => goBackOrFallback('/library')}
          />
        ) : activeTab === 'study' ? (
          <StudyFlashcardsView
            doc={currentDoc}
            recentDocs={recentDocs}
            reverseDirection={preferences.flashcardFront === 'vi'}
            onJumpToPdfPage={async (docId, p) => {
              const target =
                recentDocs.find((d) => d.id === docId) ||
                (currentDoc && currentDoc.id === docId
                  ? { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 }
                  : null);
              if (target && target.file_hash !== 'manual-deck-default' && (!pdfProxy || currentDoc?.id !== docId)) {
                await handleOpenSavedDocument(target, 'reader');
              }
              if (target?.file_hash !== 'manual-deck-default') {
                setFocusedPage(p);
                setActiveTab('reader');
              }
            }}
            onGoToReview={async () => {
              if (!currentDoc && recentDocs.length > 0) {
                await handleOpenSavedDocument(recentDocs[0], 'review');
              } else if (currentDoc) {
                setActiveTab('review');
              } else {
                setActiveTab('reader');
              }
            }}
            onCardCreated={async (docId) => {
              await refreshRecentDocs();
              if (currentDoc && currentDoc.id === docId) {
                await refreshWorkspace(docId);
              }
              pushToast('success', 'Đã thêm thẻ Flashcard mới.');
            }}
            onNotify={pushToast}
          />
        ) : !currentDoc || (activeTab === 'reader' && (!pdfProxy || !routeDocId)) ? (
          <div className="welcome-screen">
            <div className="workspace-home-header">
              <div className="workspace-home-title">
                <h1>Thư viện PDF & Sổ từ vựng</h1>
                <p>
                  Mở file PDF để đánh dấu từ mới, cắm cờ chuẩn hóa flashcard hoặc mở lại tài liệu đã lưu bên dưới.
                </p>
              </div>
              <div className="workspace-home-actions">
                <div className="workspace-home-buttons">
                  <button
                    type="button"
                    className="btn-primary-sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isLoadingPdf}
                  >
                    <FolderOpen size={15} /> Chọn file PDF
                  </button>
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    onClick={handleLoadSamplePdf}
                    disabled={isLoadingPdf}
                  >
                    <BookOpen size={15} /> Mở PDF mẫu
                  </button>
                </div>
              </div>
            </div>

            <div className="recent-docs-card">
              <h3>Tài liệu đã lưu ({recentDocs.length})</h3>
              <p className="recent-hint">
                Bấm <strong>Mở lại PDF</strong> để tiếp tục đọc và đánh dấu tại đúng trạng thái đã
                lưu, hoặc <strong>Mở Review</strong> để xem/xuất nhanh các thẻ flashcard.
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
                            ) : (
                              <>
                                <HardDrive size={11} /> Local
                              </>
                            )}
                          </span>
                        </div>
                        <div className="recent-doc-meta">
                          {d.total_pages} trang · {(d.file_size_bytes / 1024).toFixed(0)} KB ·{' '}
                          {d.annotation_count} đánh dấu ({d.flagged_count} cờ) · {d.draft_count}{' '}
                          thẻ · Mở: {new Date(d.last_opened_at).toLocaleString('vi-VN')}
                        </div>
                      </div>
                      <div className="recent-doc-actions">
                        {d.file_hash !== 'manual-deck-default' && (
                          <button
                            type="button"
                            className="btn-primary-sm"
                            disabled={isLoadingPdf}
                            onClick={() => handleOpenSavedDocument(d, 'reader')}
                          >
                            <BookOpen size={13} /> Mở lại PDF
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          disabled={isLoadingPdf}
                          onClick={() => handleOpenSavedDocument(d, 'study')}
                        >
                          <GraduationCap size={13} /> Học thẻ
                        </button>
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          disabled={isLoadingPdf}
                          onClick={() => handleOpenSavedDocument(d, 'review')}
                        >
                          <FileSpreadsheet size={13} /> Review
                        </button>
                        <button
                          type="button"
                          className="icon-danger-btn"
                          title="Xóa tài liệu này"
                          onClick={() => handleDeleteSavedDocument(d)}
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
        ) : activeTab === 'reader' && pdfProxy ? (
          <PdfWorkspace
            doc={currentDoc}
            pdfDoc={pdfProxy}
            pageTextCache={pageTextCache}
            annotations={annotations}
            inkStrokes={inkStrokes}
            focusedPage={focusedPage}
            ctrlWheelZoom={preferences.ctrlWheelZoom}
            isScanning={isScanning}
            isRunningOcr={isRunningOcr}
            isExportingPdf={isExportingPdf}
            onCreateAnnotation={handleCreateAnnotation}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onCreateInkStroke={handleCreateInkStroke}
            onUpdateInkStroke={handleUpdateInkStroke}
            onDeleteInkStroke={handleDeleteInkStroke}
            onClearPageInkStrokes={handleClearPageInkStrokes}
            onDownloadAnnotatedPdf={handleDownloadAnnotatedPdf}
            onSaveToFolder={handleOpenSaveToFolder}
            onScanFlagged={handleScanFlagged}
            onRunOcr={handleRunOcrOnCurrentDoc}
          />
        ) : (
          <ReviewExportView
            doc={currentDoc}
            latestBatch={latestBatch}
            drafts={drafts}
            presets={presets}
            activePreset={activePreset}
            isExporting={isExporting}
            onUpdateDraft={handleUpdateDraft}
            onDeleteDraft={handleDeleteDraft}
            onAddManualDraft={handleAddManualDraft}
            onToggleAllSelection={handleToggleAllSelection}
            onSelectPreset={handleSelectPreset}
            onUpdateActivePreset={handleUpdateActivePreset}
            onSaveAsNewPreset={handleSaveAsNewPreset}
            onDownloadExport={handleDownloadExport}
            onSaveToFolder={handleOpenSaveToFolder}
            onJumpToPdfPage={async (p) => {
              if (isManualDeckDoc(currentDoc)) {
                setActiveTab('reader');
                pushToast('info', 'Bộ thẻ tự tạo không có file PDF — hãy chọn một file PDF trong thư viện.');
                return;
              }
              if (!pdfProxy) {
                await handleOpenSavedDocument(
                  { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                  'reader',
                );
              }
              setFocusedPage(p);
              setActiveTab('reader');
            }}
            onBackToPdf={async () => {
              if (isManualDeckDoc(currentDoc)) {
                goBackOrFallback('/library');
                return;
              }
              if (!pdfProxy) {
                await handleOpenSavedDocument(
                  { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                  'reader',
                );
              } else {
                setActiveTab('reader');
              }
            }}
          />
        )}
      </main>

      {showSaveFolderModal && currentDoc && (
        <div
          className="modal-backdrop"
          onClick={() => !isSavingToFolder && setShowSaveFolderModal(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Lưu bộ thẻ vào thư mục</h3>
              <button
                type="button"
                className="btn-icon"
                aria-label="Đóng"
                onClick={() => setShowSaveFolderModal(false)}
              >
                ✕
              </button>
            </div>
            <p className="modal-desc">
              Tạo 1 bộ thẻ ghi nhớ từ tài liệu <strong>{currentDoc.title}</strong> ({drafts.length} thẻ) và lưu vào thư mục để xuất hiện trong <strong>Thư viện của bạn</strong>.
            </p>
            <form onSubmit={handleConfirmSaveToFolder} className="settings-form">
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
                  onClick={() => setShowSaveFolderModal(false)}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-sm"
                  disabled={!saveDeckName.trim() || isSavingToFolder}
                >
                  {isSavingToFolder ? 'Đang lưu...' : 'Lưu vào thư mục'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {!isStudyLearnMode && (
      <nav className="mobile-bottom-nav" aria-label="Điều hướng chính">
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'reader' || activeTab === 'review' ? 'active' : ''}`}
          onClick={async () => {
            if (currentDoc && !pdfProxy && !isManualDeckDoc(currentDoc)) {
              await handleOpenSavedDocument(
                { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                'reader',
              );
            } else if (isManualDeckDoc(currentDoc)) {
              setActiveTab('reader', null);
            } else {
              setActiveTab('reader');
            }
          }}
        >
          <BookOpen size={18} />
          <span>Đọc PDF</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'study' ? 'active' : ''}`}
          onClick={() => setActiveTab('study')}
        >
          <GraduationCap size={18} />
          <span>Flashcard</span>
          {(currentDoc ? drafts.length : totalSavedFlashcards) > 0 && (
            <span className="mobile-nav-badge">
              {currentDoc ? drafts.length : totalSavedFlashcards}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
          onClick={() => {
            if (activeTab === 'settings') {
              goBackOrFallback('/library');
            } else {
              setActiveTab('settings');
            }
          }}
        >
          <Settings size={18} />
          <span>Cài đặt</span>
        </button>
      </nav>
      )}

      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
