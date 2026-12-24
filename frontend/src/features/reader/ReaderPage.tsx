import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { AlertTriangle, ScanText, StickyNote, X } from 'lucide-react';
import type {
  ActiveDrawTool,
  AnnotationItem,
  InkPoint,
  InkStroke,
  ItemType,
  NormalizedRect,
  PdfDocument,
} from '../../types/erd';
import {
  createAnnotationApi,
  deleteAnnotationApi,
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  replaceDocumentPages,
  runDocumentOcr,
  runFlaggedExtraction,
  saveAnnotatedPdfToDriveApi,
  updateAnnotationApi,
  updateDocument,
} from '../../shared/api';
import {
  extractSurroundingContext,
  getPagePlainText,
  loadPdfFromBuffer,
} from '../../services/pdfService';
import type { NotebookPart, PageMap } from '../../services/notebook';
import { useAuth } from '../../app/providers/AuthProvider';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { usePreferences } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { useInkHistory } from './hooks/useInkHistory';
import { useTouchNavigation } from './hooks/useTouchNavigation';
import { InputGate } from './ink/inputGate';
import { PdfToolbar } from './components/PdfToolbar';
import { PdfPageCanvas } from './components/PdfPageCanvas';
import { SelectionPopover, type PendingSelection } from './components/SelectionPopover';
import { AnnotationsSidebar } from './components/AnnotationsSidebar';
import { ReaderToolDock } from './components/ReaderToolDock';
import { NotebookModal } from '../library/NotebookModal';
import { matchesShortcut } from '../../shared/constants/shortcuts';


const EMPTY_ANNOTATIONS: AnnotationItem[] = [];
const EMPTY_STROKES: InkStroke[] = [];
const EMPTY_IDS: string[] = [];
const RENDER_BUFFER_PAGES = 2;
const MIN_PDF_SCALE = 0.25;
const MAX_PDF_SCALE = 2.5;
const DEFAULT_DESKTOP_SCALE = 1.25;

function computeFitWidthScale(containerWidth: number, basePageWidth: number): number {
  if (containerWidth <= 0 || basePageWidth <= 0) return DEFAULT_DESKTOP_SCALE;
  const horizontalPadding = containerWidth <= 768 ? 16 : 40;
  const usableWidth = Math.max(180, containerWidth - horizontalPadding - 4);
  const raw = usableWidth / basePageWidth;
  return Math.max(MIN_PDF_SCALE, Math.min(MAX_PDF_SCALE, Math.floor(raw * 100) / 100));
}

function computeAutoScale(containerWidth: number, basePageWidth: number): number {
  const fit = computeFitWidthScale(containerWidth, basePageWidth);
  if (containerWidth <= 768 || fit < DEFAULT_DESKTOP_SCALE) {
    return Math.min(DEFAULT_DESKTOP_SCALE, fit);
  }
  return DEFAULT_DESKTOP_SCALE;
}

export const ReaderPage: React.FC = () => {
  const { docId } = useParams<{ docId: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const {
    consumePendingPdf,
    setActiveDoc,
    setActiveDocStats,
    refreshRecentDocs,
    openSaveToFolder,
  } = useDocuments();
  const { preferences, notePenDetected, aiSettings } = usePreferences();
  const { pushToast } = useToast();

  const initialFocusedPage =
    (location.state as { focusedPage?: number } | null)?.focusedPage ?? null;

  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageTextCache, setPageTextCache] = useState<Map<number, string>>(() => new Map());
  const [estimatedBaseDims, setEstimatedBaseDims] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });

  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const inkHistory = useInkHistory(
    useCallback((message: string) => pushToast('error', message), [pushToast]),
  );
  const { inkStrokes, loadStrokes, changeStrokes, flush: flushInk } = inkHistory;
  const maxPdfMb = useAuth().backendInfo?.maxPdfMb ?? 0;
  const [inkSelection, setInkSelection] = useState<{ page: number; ids: string[] } | null>(null);
  const [draftCount, setDraftCount] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isRunningOcr, setIsRunningOcr] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isSavingDrivePdf, setIsSavingDrivePdf] = useState(false);
  const [isInsertOpen, setIsInsertOpen] = useState(false);
  const [pageToDrop, setPageToDrop] = useState<number | null>(null);
  const [isDroppingPage, setIsDroppingPage] = useState(false);
  const isPageDialogOpen = isInsertOpen || pageToDrop !== null;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageInputFocusedRef = useRef(false);
  const activePdfRef = useRef<PDFDocumentProxy | null>(null);
  const isAutoFitRef = useRef(true);
  const wasNarrowRef = useRef<boolean | null>(null);
  const lastMeasuredWidthRef = useRef(0);

  const [scale, setScale] = useState(DEFAULT_DESKTOP_SCALE);
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [isOcrBannerDismissed, setIsOcrBannerDismissed] = useState(false);
  const [currentPageInput, setCurrentPageInput] = useState(String(initialFocusedPage || 1));
  const [activeVisiblePage, setActiveVisiblePage] = useState(initialFocusedPage || 1);
  const [visiblePageSet, setVisiblePageSet] = useState<Set<number>>(
    () => new Set([initialFocusedPage || 1]),
  );

  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [composerMode, setComposerMode] = useState<ItemType | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftInput, setDraftInput] = useState('');
  const [draftColor, setDraftColor] = useState('amber');
  const [draftFlagged, setDraftFlagged] = useState(true);

  const [isDockDimmed, setIsDockDimmed] = useState(false);
  const dockDimTimerRef = useRef<number | undefined>(undefined);
  const [activeTool, setActiveTool] = useState<ActiveDrawTool>('select');
  const [drawColor, setDrawColor] = useState('#1c1917');
  const [strokeWidth, setStrokeWidth] = useState(3.2);
  const [typewriterFontSize, setTypewriterFontSize] = useState(16);
  const [focusedAnnId, setFocusedAnnId] = useState<string | null>(null);

  // Sync navbar badges whenever doc/annotations/draftCount change
  useEffect(() => {
    if (!doc) return;
    setActiveDoc(doc);
    setActiveDocStats({
      flaggedCount: annotations.filter((a) => a.is_flagged).length,
      draftCount,
    });
  }, [annotations, doc, draftCount, setActiveDoc, setActiveDocStats]);

  // Load workspace + PDF binary, and destroy PDFDocumentProxy cleanly on change/unmount
  useEffect(() => {
    if (!docId) {
      navigate('/library', { replace: true });
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setPendingSelection(null);
    setComposerMode(null);
    setFocusedAnnId(null);
    setInkSelection(null);
    setIsMobileSheetOpen(false);
    setIsOcrBannerDismissed(false);

    const replacePdfProxy = (nextProxy: PDFDocumentProxy | null) => {
      const prev = activePdfRef.current;
      if (prev && prev !== nextProxy) {
        void prev.destroy().catch(() => { });
      }
      activePdfRef.current = nextProxy;
      setPdfDoc(nextProxy);
    };

    async function loadReader() {
      try {
        const pending = consumePendingPdf(docId!);
        const ws = await fetchDocumentWorkspace(docId!);
        if (cancelled) {
          if (pending) void pending.pdfDoc.destroy().catch(() => { });
          return;
        }

        if (isManualDeckDoc(ws.document)) {
          if (pending) void pending.pdfDoc.destroy().catch(() => { });
          pushToast('info', 'Bộ thẻ tự tạo không có file PDF — hãy chọn một file PDF trong thư viện.');
          navigate('/library', { replace: true });
          return;
        }

        let loadedPdf: PDFDocumentProxy;
        let loadedCache: Map<number, string>;

        if (pending) {
          loadedPdf = pending.pdfDoc;
          loadedCache = pending.pageTextCache;
        } else {
          const buffer = await fetchDocumentPdfBuffer(docId!);
          if (cancelled) return;
          const loaded = await loadPdfFromBuffer(buffer);
          if (cancelled) {
            void loaded.pdfDoc.destroy().catch(() => { });
            return;
          }
          loadedPdf = loaded.pdfDoc;
          loadedCache = loaded.pageTextCache;
        }

        try {
          const firstPage = await loadedPdf.getPage(1);
          const baseVp = firstPage.getViewport({ scale: 1 });
          if (!cancelled && baseVp.width > 0 && baseVp.height > 0) {
            setEstimatedBaseDims({ width: baseVp.width, height: baseVp.height });
            const estContainerWidth =
              scrollContainerRef.current?.clientWidth ||
              (window.innerWidth <= 1024
                ? window.innerWidth
                : Math.max(320, window.innerWidth - 340));
            isAutoFitRef.current = true;
            lastMeasuredWidthRef.current = 0;
            wasNarrowRef.current = estContainerWidth <= 768;
            setScale(computeAutoScale(estContainerWidth, baseVp.width));
          }
        } catch {
          // keep default US Letter estimate
        }

        if (cancelled) {
          void loadedPdf.destroy().catch(() => { });
          return;
        }

        const actualTotalPages = Math.max(1, loadedPdf.numPages || ws.document.total_pages || 1);
        const effectiveDoc =
          actualTotalPages !== ws.document.total_pages
            ? { ...ws.document, total_pages: actualTotalPages }
            : ws.document;
        if (actualTotalPages !== ws.document.total_pages) {
          void updateDocument(ws.document.id, { total_pages: actualTotalPages })
            .then(() => refreshRecentDocs())
            .catch(() => { });
        }

        replacePdfProxy(loadedPdf);
        setPageTextCache(loadedCache);
        setDoc(effectiveDoc);
        setAnnotations(ws.annotations);
        loadStrokes(effectiveDoc.id, ws.ink_strokes || []);
        setDraftCount(ws.drafts.length);
        const startPage = Math.max(
          1,
          Math.min(effectiveDoc.total_pages, initialFocusedPage || 1),
        );
        setCurrentPageInput(String(startPage));
        setActiveVisiblePage(startPage);
        setVisiblePageSet(new Set([startPage]));
      } catch (err) {
        if (!cancelled) {
          pushToast(
            'error',
            `Không tải được tài liệu: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
          );
          navigate('/library', { replace: true });
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadReader();

    return () => {
      cancelled = true;
      if (activePdfRef.current) {
        void activePdfRef.current.destroy().catch(() => { });
        activePdfRef.current = null;
      }
    };
    // location.key: opening the same document again (its pages changed) must reload it
  }, [docId, location.key, consumePendingPdf, initialFocusedPage, navigate, pushToast]);

  // Scroll to initial focusedPage once rendered
  useEffect(() => {
    if (!doc || !initialFocusedPage) return;
    if (initialFocusedPage >= 1 && initialFocusedPage <= doc.total_pages) {
      const raf = requestAnimationFrame(() => {
        const el = document.getElementById(`pdf-page-${initialFocusedPage}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [doc, initialFocusedPage]);

  // IntersectionObserver for lazy rendering pages & syncing active page while scrolling
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !doc || !pdfDoc) return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pNum = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!pNum) continue;
          if (entry.isIntersecting) {
            ratios.set(pNum, entry.intersectionRatio);
          } else {
            ratios.delete(pNum);
          }
        }

        if (ratios.size > 0) {
          const nextVisible = new Set<number>(ratios.keys());
          setVisiblePageSet(nextVisible);

          let bestPage = 1;
          let bestRatio = -1;
          for (const [p, ratio] of ratios.entries()) {
            if (ratio > bestRatio || (ratio === bestRatio && p < bestPage)) {
              bestRatio = ratio;
              bestPage = p;
            }
          }
          setActiveVisiblePage(bestPage);
          if (!pageInputFocusedRef.current) {
            setCurrentPageInput(String(bestPage));
          }
        }
      },
      {
        root: container,
        rootMargin: '400px 0px',
        threshold: [0, 0.25, 0.5, 0.75, 1],
      },
    );

    const nodes = container.querySelectorAll<HTMLElement>('[data-page-number]');
    nodes.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [doc, pdfDoc, scale]);

  // Auto-fit PDF page width on mobile / narrow containers and when resizing between desktop & mobile
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !doc || !pdfDoc || isLoading) return;

    let timerId: number | null = null;

    const syncScaleToContainer = () => {
      const width = container.clientWidth;
      if (width <= 0) return;

      const prevWidth = lastMeasuredWidthRef.current;
      const isNarrow = width <= 768;
      const crossedBreakpoint =
        wasNarrowRef.current !== null && wasNarrowRef.current !== isNarrow;

      if (prevWidth > 0 && Math.abs(width - prevWidth) < 4 && !crossedBreakpoint) {
        return;
      }

      lastMeasuredWidthRef.current = width;
      wasNarrowRef.current = isNarrow;

      if (crossedBreakpoint) {
        isAutoFitRef.current = true;
      }

      if (isAutoFitRef.current) {
        const nextScale = computeAutoScale(width, estimatedBaseDims.width);
        setScale((prev) => (Math.abs(prev - nextScale) >= 0.01 ? nextScale : prev));
      }
    };

    syncScaleToContainer();

    const observer = new ResizeObserver(() => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(syncScaleToContainer, 80);
    });

    observer.observe(container);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      observer.disconnect();
    };
  }, [doc, pdfDoc, estimatedBaseDims.width, isLoading]);

  // Ctrl + Wheel zoom
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (!preferences.ctrlWheelZoom || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      isAutoFitRef.current = false;
      const step = Math.abs(e.deltaY) < 40 ? 0.05 : 0.1;
      setScale((prev) => {
        const next = e.deltaY < 0 ? prev + step : prev - step;
        return Math.max(MIN_PDF_SCALE, Math.min(MAX_PDF_SCALE, +next.toFixed(2)));
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [preferences.ctrlWheelZoom]);

  const jumpToPage = useCallback(
    (pageNum: number) => {
      if (!doc) return;
      const safePage = Math.max(1, Math.min(doc.total_pages, pageNum));
      setCurrentPageInput(String(safePage));
      setActiveVisiblePage(safePage);
      setVisiblePageSet((prev) => new Set([...prev, safePage]));
      const el = document.getElementById(`pdf-page-${safePage}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [doc],
  );

  // Annotation CRUD (updates local state directly without full workspace refetch)
  const handleCreateAnnotation = useCallback(
    async (payload: {
      pageNumber: number;
      itemType: ItemType;
      selectedText: string | null;
      userInput: string | null;
      contextText: string | null;
      rects: NormalizedRect[];
      notePosition?: { x: number; y: number };
      color: string;
      isFlagged: boolean;
    }) => {
      if (!doc) return;
      try {
        const created = await createAnnotationApi(doc.id, {
          page_number: payload.pageNumber,
          item_type: payload.itemType,
          selected_text: payload.selectedText,
          user_input: payload.userInput,
          context_text: payload.contextText,
          anchor_json: {
            rects: payload.rects,
            notePosition:
              payload.notePosition ??
              (payload.rects[0]
                ? { x: payload.rects[0].x, y: payload.rects[0].y }
                : { x: 0.9, y: 0.08 }),
          },
          color: payload.color,
          is_flagged: payload.isFlagged,
        });
        setAnnotations((prev) => [...prev, created]);
        pushToast(
          'success',
          payload.itemType === 'highlight' ? 'Đã lưu Highlight.' : 'Đã lưu Note cấu trúc.',
        );
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu mục đánh dấu');
      }
    },
    [doc, pushToast],
  );

  const handleUpdateAnnotation = useCallback(
    async (id: string, patch: Partial<AnnotationItem>) => {
      try {
        const updated = await updateAnnotationApi(id, {
          selected_text: patch.selected_text,
          user_input: patch.user_input,
          color: patch.color,
          is_flagged: patch.is_flagged,
        });
        setAnnotations((prev) => prev.map((a) => (a.id === id ? updated : a)));
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật mục đánh dấu');
      }
    },
    [pushToast],
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      try {
        await deleteAnnotationApi(id);
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa mục đánh dấu');
      }
    },
    [pushToast],
  );

  const handleClearPageInkStrokes = useCallback(
    (pageNumber: number) => {
      changeStrokes(
        inkStrokes.filter((s) => s.page_number === pageNumber),
        [],
      );
      pushToast('info', `Đã xóa toàn bộ nét vẽ ở trang ${pageNumber}.`);
    },
    [changeStrokes, inkStrokes, pushToast],
  );

  const handleDownloadAnnotatedPdf = useCallback(async () => {
    if (!doc) return;
    setIsExportingPdf(true);
    try {
      const [{ exportPdfWithInkStrokes, triggerPdfDownload }, rawPdf] = await Promise.all([
        import('../../services/pdfInkExport'),
        fetchDocumentPdfBuffer(doc.id),
      ]);
      const annotatedBytes = await exportPdfWithInkStrokes(rawPdf, inkStrokes, annotations);
      triggerPdfDownload(annotatedBytes, `${doc.title}-annotated.pdf`);
      pushToast(
        'success',
        `Đã xuất file "${doc.title}-annotated.pdf" kèm ${annotations.length} highlight và ${inkStrokes.length} nét vẽ.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể xuất file PDF đã vẽ');
    } finally {
      setIsExportingPdf(false);
    }
  }, [annotations, doc, inkStrokes, pushToast]);

  const handleSaveAnnotatedPdfToDrive = useCallback(async () => {
    if (!doc || isSavingDrivePdf) return;
    setIsSavingDrivePdf(true);
    try {
      const [{ exportPdfWithInkStrokes }, rawPdf] = await Promise.all([
        import('../../services/pdfInkExport'),
        fetchDocumentPdfBuffer(doc.id),
      ]);
      const annotatedBytes = await exportPdfWithInkStrokes(rawPdf, inkStrokes, annotations);
      const res = await saveAnnotatedPdfToDriveApi(
        doc.id,
        annotatedBytes,
        `${doc.title}-annotated.pdf`,
      );
      pushToast(
        'success',
        `Đã lưu "${res.file_name}" (kèm ${annotations.length} highlight & ${inkStrokes.length} nét vẽ) lên Google Drive!`,
      );
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Không thể lưu bản PDF có Highlight lên Drive',
      );
    } finally {
      setIsSavingDrivePdf(false);
    }
  }, [annotations, doc, inkStrokes, isSavingDrivePdf, pushToast]);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /** Save the document with a new list of pages, then reopen it at goToPage. */
  const changePages = useCallback(
    async (pageMap: PageMap, goToPage: number, parts: NotebookPart[] = []) => {
      if (!doc) return;
      // Strokes are renumbered on the server, so they must all be there first
      if (!(await flushInk())) throw new Error('Có nét vẽ chưa lưu được. Hãy kiểm tra mạng rồi thử lại.');
      const [{ assertFits, rebuildPdf }, rawPdf] = await Promise.all([
        import('../../services/notebook'),
        fetchDocumentPdfBuffer(doc.id),
      ]);
      const bytes = await rebuildPdf(rawPdf, doc.total_pages, pageMap, parts);
      assertFits(bytes, maxPdfMb);
      const loaded = await loadPdfFromBuffer(new Uint8Array(bytes).buffer);
      void loaded.pdfDoc.destroy().catch(() => { });
      await replaceDocumentPages(doc, bytes, pageMap, loaded.hasTextLayer);
      void refreshRecentDocs();
      if (mountedRef.current) {
        navigate(`/reader/${doc.id}`, { replace: true, state: { focusedPage: goToPage } });
      }
    },
    [doc, flushInk, maxPdfMb, navigate, refreshRecentDocs],
  );

  const handleInsertPages = async (parts: NotebookPart[], after: number) => {
    if (!doc) return;
    const { insertPageMap } = await import('../../services/notebook');
    const count = parts.reduce((sum, p) => sum + p.pageCount, 0);
    await changePages(insertPageMap(doc.total_pages, after, count), after + 1, parts);
    setIsInsertOpen(false);
    pushToast('success', `Đã chèn ${count} trang.`);
  };

  const handleDropPage = async () => {
    if (!doc || pageToDrop === null || isDroppingPage) return;
    setIsDroppingPage(true);
    try {
      const { dropPageMap } = await import('../../services/notebook');
      await changePages(
        dropPageMap(doc.total_pages, pageToDrop),
        Math.min(pageToDrop, doc.total_pages - 1),
      );
      pushToast('success', `Đã bỏ trang ${pageToDrop}.`);
      setPageToDrop(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không bỏ được trang');
    } finally {
      setIsDroppingPage(false);
    }
  };

  const handleRunOcr = useCallback(async () => {
    if (!doc) return;
    setIsRunningOcr(true);
    pushToast('info', 'Đang chạy OCR nhận diện chữ cho tài liệu (có thể mất vài giây)...');
    try {
      const { document: updatedDoc, ocr_applied } = await runDocumentOcr(doc.id);
      if (ocr_applied) {
        const ocrBuffer = await fetchDocumentPdfBuffer(updatedDoc.id);
        const loaded = await loadPdfFromBuffer(ocrBuffer);
        const prev = activePdfRef.current;
        if (prev && prev !== loaded.pdfDoc) {
          void prev.destroy().catch(() => { });
        }
        activePdfRef.current = loaded.pdfDoc;
        setPdfDoc(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setDoc(updatedDoc);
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
  }, [doc, pushToast, refreshRecentDocs]);

  const handleScanFlagged = useCallback(async () => {
    if (!doc) return;
    const flaggedItems = annotations.filter((a) => a.is_flagged);
    if (flaggedItems.length === 0) {
      pushToast('info', 'Hãy cắm cờ ít nhất 1 Highlight hoặc Note trước khi quét AI.');
      return;
    }

    setIsScanning(true);
    try {
      const response = await runFlaggedExtraction({
        documentId: doc.id,
        documentTitle: doc.title,
        items: flaggedItems,
        provider: aiSettings.provider,
        apiKey: aiSettings.apiKey,
        aiModel: aiSettings.aiModel,
        preserveEdited: aiSettings.preserveEditedOnRescan,
      });

      const ws = await fetchDocumentWorkspace(doc.id);
      setAnnotations(ws.annotations);
      setDraftCount(ws.drafts.length);
      await refreshRecentDocs();

      if (response.status === 'failed') {
        pushToast('error', response.error_message || 'Quét AI thất bại.');
      } else {
        const extra =
          response.skipped_edited_count > 0
            ? ` (giữ nguyên ${response.skipped_edited_count} thẻ đã tự sửa)`
            : '';
        pushToast(
          'success',
          `AI (${response.ai_model}) đã tạo ${response.added_count} thẻ nháp${extra}.`,
        );
        navigate(`/review/${doc.id}`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi kết nối FastAPI');
    } finally {
      setIsScanning(false);
    }
  }, [aiSettings, annotations, doc, navigate, pushToast, refreshRecentDocs]);

  const handleOpenPageNote = useCallback(() => {
    setActiveTool((prev) => {
      const next = prev === 'note' ? 'select' : 'note';
      if (next === 'note') {
        pushToast(
          'info',
          'Chế độ Ghim Note: Nhấn vào bất kỳ vị trí nào trên trang PDF để tạo Note (Esc để thoát).',
        );
      }
      return next;
    });
  }, [pushToast]);

  const handlePlaceNoteAt = useCallback(
    (payload: { pageNumber: number; point: InkPoint; anchorRect: DOMRect }) => {
      setPendingSelection({
        pageNumber: payload.pageNumber,
        selectedText: '',
        rects: [],
        notePosition: payload.point,
        anchorRect: payload.anchorRect,
      });
      setComposerMode('note');
      setDraftTitle('');
      setDraftInput('');
      setDraftFlagged(true);
    },
    [],
  );

  const handleCreateQuickNote = useCallback(
    async (payload: {
      pageNumber: number;
      title: string;
      content: string;
      isFlagged: boolean;
    }) => {
      if (!doc) return;
      const safePage = Math.max(1, Math.min(doc.total_pages, payload.pageNumber));
      let contextText: string | null = null;
      if (pdfDoc) {
        const pageText = await getPagePlainText(pdfDoc, safePage, pageTextCache).catch(() => '');
        contextText = extractSurroundingContext(pageText, payload.title || payload.content) || null;
      }
      await handleCreateAnnotation({
        pageNumber: safePage,
        itemType: 'note',
        selectedText: payload.title.trim() || null,
        userInput: payload.content.trim() || null,
        contextText,
        rects: [],
        notePosition: { x: 0.9, y: 0.08 },
        color: 'violet',
        isFlagged: payload.isFlagged,
      });
    },
    [doc, handleCreateAnnotation, pageTextCache, pdfDoc],
  );

  const handleSaveComposer = async () => {
    if (!pendingSelection || !composerMode || !pdfDoc) return;
    const pageText = await getPagePlainText(pdfDoc, pendingSelection.pageNumber, pageTextCache);
    const resolvedTitle = pendingSelection.selectedText || draftTitle.trim() || null;
    const contextText = extractSurroundingContext(
      pageText,
      resolvedTitle || draftInput.trim(),
    );

    await handleCreateAnnotation({
      pageNumber: pendingSelection.pageNumber,
      itemType: composerMode,
      selectedText: resolvedTitle,
      userInput: draftInput.trim() || null,
      contextText: contextText || null,
      rects: pendingSelection.rects,
      notePosition: pendingSelection.notePosition,
      color: composerMode === 'highlight' ? draftColor : 'violet',
      isFlagged: draftFlagged,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setComposerMode(null);
    setDraftTitle('');
    setDraftInput('');
  };

  const handleQuickHighlight = async (flagged: boolean) => {
    if (!pendingSelection || !pdfDoc) return;
    const pageText = await getPagePlainText(pdfDoc, pendingSelection.pageNumber, pageTextCache);
    const contextText = extractSurroundingContext(pageText, pendingSelection.selectedText);

    await handleCreateAnnotation({
      pageNumber: pendingSelection.pageNumber,
      itemType: 'highlight',
      selectedText: pendingSelection.selectedText,
      userInput: null,
      contextText: contextText || null,
      rects: pendingSelection.rects,
      color: draftColor,
      isFlagged: flagged,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setComposerMode(null);
  };

  const handleTextSelected = useCallback((sel: PendingSelection) => {
    setPendingSelection(sel);
    setComposerMode(null);
    setDraftTitle('');
    setDraftInput('');
    setDraftFlagged(true);
  }, []);

  const handleSelectAnnotation = useCallback((id: string) => {
    setFocusedAnnId(id);
  }, []);

  const handleFocusAnnotationFromSidebar = useCallback(
    (id: string, pageNumber: number) => {
      setFocusedAnnId(id);
      setIsMobileSheetOpen(false);
      jumpToPage(pageNumber);
    },
    [jumpToPage],
  );

  // Fade the tool dock while the user draws or scrolls; restore 700ms after the last activity
  const dimDockBriefly = useCallback((keepDimmed = false) => {
    setIsDockDimmed(true);
    window.clearTimeout(dockDimTimerRef.current);
    if (!keepDimmed) {
      dockDimTimerRef.current = window.setTimeout(() => setIsDockDimmed(false), 700);
    }
  }, []);

  useEffect(() => () => window.clearTimeout(dockDimTimerRef.current), []);

  useEffect(() => setInkSelection(null), [activeTool]);

  const handleSelectInk = useCallback(
    (page: number, ids: string[]) => setInkSelection(ids.length > 0 ? { page, ids } : null),
    [],
  );

  const handleSelectTool = useCallback(
    (tool: ActiveDrawTool) => {
      setActiveTool(tool);
      if (tool === 'highlighter' && drawColor === '#1c1917') {
        setDrawColor('#d97706');
      }
      setIsMobileSheetOpen(false);
    },
    [drawColor],
  );


  // Pre-group annotations and strokes by page so PdfPageCanvas memoization stays effective
  const annotationsByPage = useMemo(() => {
    const map = new Map<number, AnnotationItem[]>();
    for (const ann of annotations) {
      const list = map.get(ann.page_number);
      if (list) list.push(ann);
      else map.set(ann.page_number, [ann]);
    }
    return map;
  }, [annotations]);

  const strokesByPage = useMemo(() => {
    const map = new Map<number, InkStroke[]>();
    for (const s of inkStrokes) {
      const list = map.get(s.page_number);
      if (list) list.push(s);
      else map.set(s.page_number, [s]);
    }
    return map;
  }, [inkStrokes]);

  const renderedPages = useMemo(() => {
    const total = doc?.total_pages ?? 0;
    const set = new Set<number>();
    const addRange = (center: number) => {
      for (
        let p = Math.max(1, center - RENDER_BUFFER_PAGES);
        p <= Math.min(total, center + RENDER_BUFFER_PAGES);
        p += 1
      ) {
        set.add(p);
      }
    };
    addRange(activeVisiblePage);
    for (const v of visiblePageSet) {
      addRange(v);
    }
    return set;
  }, [activeVisiblePage, doc?.total_pages, visiblePageSet]);

  const pageNumbers = useMemo(
    () => Array.from({ length: doc?.total_pages ?? 0 }, (_, idx) => idx + 1),
    [doc?.total_pages],
  );

  const handleManualScaleChange = useCallback((updater: (prev: number) => number) => {
    isAutoFitRef.current = false;
    setScale((prev) => Math.max(MIN_PDF_SCALE, Math.min(MAX_PDF_SCALE, updater(prev))));
  }, []);

  const [inputGate] = useState(() => new InputGate());
  inputGate.drawWithFinger = preferences.drawWithFinger;

  useEffect(() => {
    const onUp = (e: PointerEvent) => inputGate.up(e.pointerId);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [inputGate]);

  useTouchNavigation({
    containerRef: scrollContainerRef,
    gate: inputGate,
    ready: Boolean(doc && pdfDoc && !isLoading),
    isDrawing: ['pencil', 'highlighter', 'rectangle', 'eraser', 'lasso'].includes(activeTool),
    scale,
    minScale: MIN_PDF_SCALE,
    maxScale: MAX_PDF_SCALE,
    onZoom: (next) => handleManualScaleChange(() => next),
  });

  const handleResetScale = useCallback(() => {
    isAutoFitRef.current = true;
    const width =
      scrollContainerRef.current?.clientWidth ||
      (window.innerWidth <= 1024 ? window.innerWidth : Math.max(320, window.innerWidth - 340));
    setScale(computeAutoScale(width, estimatedBaseDims.width));
  }, [estimatedBaseDims.width]);

  const handleFitWidth = useCallback(() => {
    isAutoFitRef.current = true;
    const width = scrollContainerRef.current?.clientWidth || window.innerWidth;
    setScale(computeFitWidthScale(width, estimatedBaseDims.width));
  }, [estimatedBaseDims.width]);

  // Customizable laptop/desktop keyboard shortcuts
  useEffect(() => {
    const shortcuts = preferences.shortcuts;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isPageDialogOpen) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && isMobileSheetOpen && !isInput) {
        setIsMobileSheetOpen(false);
        return;
      }
      if (e.key === 'Escape' && inkSelection && !isInput) {
        setInkSelection(null);
        return;
      }
      if (e.key === 'Escape' && activeTool !== 'select' && !isInput) {
        setActiveTool('select');
        return;
      }
      if (isInput) return;

      if (inkSelection && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        changeStrokes(inkStrokes.filter((s) => inkSelection.ids.includes(s.id)), []);
        setInkSelection(null);
        return;
      }

      if (matchesShortcut(e, shortcuts.undo)) {
        if (inkHistory.canUndo) {
          e.preventDefault();
          inkHistory.undo();
        }
        return;
      }
      if (
        matchesShortcut(e, shortcuts.redo) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        if (inkHistory.canRedo) {
          e.preventDefault();
          inkHistory.redo();
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.toolSelect)) {
        e.preventDefault();
        handleSelectTool('select');
      } else if (matchesShortcut(e, shortcuts.toolPencil)) {
        e.preventDefault();
        handleSelectTool('pencil');
      } else if (matchesShortcut(e, shortcuts.toolHighlighter)) {
        e.preventDefault();
        handleSelectTool('highlighter');
      } else if (matchesShortcut(e, shortcuts.toolEraser)) {
        e.preventDefault();
        handleSelectTool('eraser');
      } else if (matchesShortcut(e, shortcuts.toolLasso)) {
        e.preventDefault();
        handleSelectTool('lasso');
      } else if (matchesShortcut(e, shortcuts.toolRectangle)) {
        e.preventDefault();
        handleSelectTool('rectangle');
      } else if (matchesShortcut(e, shortcuts.toolTypewriter)) {
        e.preventDefault();
        handleSelectTool('typewriter');
      } else if (matchesShortcut(e, shortcuts.zoomIn)) {
        e.preventDefault();
        handleManualScaleChange((s) => +(s + 0.15).toFixed(2));
      } else if (matchesShortcut(e, shortcuts.zoomOut)) {
        e.preventDefault();
        handleManualScaleChange((s) => +(s - 0.15).toFixed(2));
      } else if (matchesShortcut(e, shortcuts.fitWidth)) {
        e.preventDefault();
        handleFitWidth();
      } else if (matchesShortcut(e, shortcuts.prevPage)) {
        e.preventDefault();
        jumpToPage(activeVisiblePage - 1);
      } else if (matchesShortcut(e, shortcuts.nextPage)) {
        e.preventDefault();
        jumpToPage(activeVisiblePage + 1);
      } else if (matchesShortcut(e, shortcuts.addPageNote)) {
        e.preventDefault();
        handleOpenPageNote();
      } else if (matchesShortcut(e, shortcuts.toggleSidebarTab)) {
        // Above 1024px the sidebar is always visible; toggling the sheet would only hide the dock
        if (window.matchMedia('(max-width: 1024px)').matches) {
          e.preventDefault();
          setIsMobileSheetOpen((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTool,
    activeVisiblePage,
    handleFitWidth,
    handleSelectTool,
    handleManualScaleChange,
    handleOpenPageNote,
    changeStrokes,
    inkHistory,
    inkSelection,
    inkStrokes,
    isMobileSheetOpen,
    isPageDialogOpen,
    jumpToPage,
    preferences.shortcuts,
  ]);

  if (isLoading || !doc || !pdfDoc) {
    return (
      <div className="welcome-screen">
        <div className="empty-state-lg">Đang tải tài liệu PDF...</div>
      </div>
    );
  }

  const currentPageNum = Math.max(
    1,
    Math.min(doc.total_pages, Number(currentPageInput) || activeVisiblePage),
  );
  const currentPageStrokeCount = (strokesByPage.get(currentPageNum) || EMPTY_STROKES).length;

  return (
    <div className="workspace-grid">
      <section className="pdf-reader-pane">
        <PdfToolbar
          scale={scale}
          totalPages={doc.total_pages}
          currentPageInput={currentPageInput}
          onChangeScale={handleManualScaleChange}
          onResetScale={handleResetScale}
          onFitWidth={handleFitWidth}
          onChangePageInput={setCurrentPageInput}
          onPageInputFocusChange={(focused) => {
            pageInputFocusedRef.current = focused;
          }}
          onJumpToPage={jumpToPage}
          onSaveToFolder={() => openSaveToFolder(doc, draftCount)}
          currentPageNumber={currentPageNum}
          currentPageStrokeCount={currentPageStrokeCount}
          isExportingPdf={isExportingPdf}
          isSavingDrivePdf={isSavingDrivePdf}
          onDownloadAnnotatedPdf={() => void handleDownloadAnnotatedPdf()}
          onSaveAnnotatedPdfToDrive={() => void handleSaveAnnotatedPdfToDrive()}
          onClearPageInk={handleClearPageInkStrokes}
          onInsertPages={() => setIsInsertOpen(true)}
          onDropPage={setPageToDrop}
        />

        {!doc.has_text_layer && !isOcrBannerDismissed && (
          <div className="br01-warning-banner" role="alert">
            <AlertTriangle size={16} className="br01-warning-icon" />
            <div className="br01-warning-text">
              <span className="br01-warning-full">
                <strong>Phát hiện PDF scan ảnh (BR-01):</strong> File chưa có text layer để bôi đen
                trực tiếp. Bạn có thể chạy OCR tự động (Tesseract) để tạo lớp chữ, hoặc dùng nút{' '}
                <strong>“Thêm Note trang”</strong>.
              </span>
              <span className="br01-warning-short">
                <strong>PDF scan</strong> · Chưa có lớp chữ
              </span>
            </div>
            <div className="br01-warning-actions">
              <button
                type="button"
                className="btn-primary-sm br01-ocr-btn"
                disabled={isRunningOcr}
                onClick={() => void handleRunOcr()}
              >
                <ScanText size={13} />
                <span className="br01-ocr-label-full">
                  {isRunningOcr ? 'Đang chạy OCR...' : 'Chạy OCR nhận diện chữ'}
                </span>
                <span className="br01-ocr-label-short">
                  {isRunningOcr ? 'Đang OCR...' : 'Chạy OCR'}
                </span>
              </button>
              <button
                type="button"
                className="br01-warning-close-btn"
                aria-label="Đóng thông báo"
                title="Đóng thông báo"
                onClick={() => setIsOcrBannerDismissed(true)}
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        <div
          ref={scrollContainerRef}
          className={`pdf-scroll-container ${preferences.drawWithFinger ? '' : 'finger-scrolls'}`}
          onPointerDownCapture={(e) => {
            if (e.pointerType === 'pen') notePenDetected();
            inputGate.down(e.pointerId, e.pointerType, e.isPrimary);
            if (isMobileSheetOpen) {
              e.stopPropagation();
              e.preventDefault();
              setIsMobileSheetOpen(false);
            }
          }}
          onPointerDown={() => {
            if (activeTool !== 'select') dimDockBriefly(true);
          }}
          onPointerUp={() => {
            if (isDockDimmed) dimDockBriefly();
          }}
          onPointerCancel={() => {
            if (isDockDimmed) dimDockBriefly();
          }}
          onScroll={() => {
            if (pendingSelection && !composerMode) setPendingSelection(null);
            dimDockBriefly();
          }}
        >
          {pageNumbers.map((pageNum) => (
            <PdfPageCanvas
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              scale={scale}
              shouldRender={renderedPages.has(pageNum)}
              estimatedBaseDims={estimatedBaseDims}
              pageAnnotations={annotationsByPage.get(pageNum) || EMPTY_ANNOTATIONS}
              pageStrokes={strokesByPage.get(pageNum) || EMPTY_STROKES}
              activeTool={activeTool}
              drawColor={drawColor}
              strokeWidth={strokeWidth}
              typewriterFontSize={typewriterFontSize}
              highlightedAnnotationId={focusedAnnId}
              onTextSelected={handleTextSelected}
              onPlaceNoteAt={handlePlaceNoteAt}
              onSelectAnnotation={handleSelectAnnotation}
              onUpdateAnnotation={handleUpdateAnnotation}
              inputGate={inputGate}
              onCreateInkStroke={inkHistory.createStroke}
              onUpdateInkStroke={inkHistory.updateStroke}
              onChangeInkStrokes={changeStrokes}
              selectedInkIds={inkSelection?.page === pageNum ? inkSelection.ids : EMPTY_IDS}
              onSelectInk={handleSelectInk}
            />
          ))}
        </div>

        <ReaderToolDock
          activeTool={activeTool}
          drawColor={drawColor}
          strokeWidth={strokeWidth}
          typewriterFontSize={typewriterFontSize}
          shortcuts={preferences.shortcuts}
          canUndo={inkHistory.canUndo}
          canRedo={inkHistory.canRedo}
          annotationsCount={annotations.length}
          dimmed={isDockDimmed}
          hidden={isMobileSheetOpen}
          onSelectTool={handleSelectTool}
          onChangeDrawColor={setDrawColor}
          onChangeStrokeWidth={setStrokeWidth}
          onChangeTypewriterFontSize={setTypewriterFontSize}
          onUndo={inkHistory.undo}
          onRedo={inkHistory.redo}
          onOpenAnnotations={() => setIsMobileSheetOpen(true)}
        />

        {pendingSelection && (
          <SelectionPopover
            pendingSelection={pendingSelection}
            composerMode={composerMode}
            draftTitle={draftTitle}
            draftInput={draftInput}
            draftColor={draftColor}
            draftFlagged={draftFlagged}
            onSelectComposerMode={setComposerMode}
            onQuickHighlight={(flagged) => void handleQuickHighlight(flagged)}
            onChangeDraftTitle={setDraftTitle}
            onChangeDraftInput={setDraftInput}
            onChangeDraftColor={setDraftColor}
            onChangeDraftFlagged={setDraftFlagged}
            onSaveComposer={() => void handleSaveComposer()}
            onCancel={() => {
              setPendingSelection(null);
              setComposerMode(null);
              setDraftTitle('');
            }}
          />
        )}
      </section>

      {isInsertOpen && (
        <NotebookModal
          insertInto={{
            totalPages: doc.total_pages,
            currentPage: currentPageNum,
            sizeBytes: doc.file_size_bytes,
          }}
          onSubmit={(parts, { after }) => handleInsertPages(parts, after)}
          onClose={() => setIsInsertOpen(false)}
        />
      )}

      {pageToDrop !== null && (
        <dialog
          open
          className="modal-backdrop"
          aria-modal="true"
          aria-labelledby="drop-page-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isDroppingPage) setPageToDrop(null);
          }}
        >
          <div className="modal-card">
            <div className="modal-header">
              <h3 id="drop-page-title">Bỏ trang {pageToDrop}?</h3>
            </div>
            <p className="modal-desc">
              Trang này có {(annotationsByPage.get(pageToDrop) || EMPTY_ANNOTATIONS).length} mục đánh
              dấu và {(strokesByPage.get(pageToDrop) || EMPTY_STROKES).length} nét vẽ, sẽ bị xóa cùng
              trang và không hoàn tác được. Flashcard đã tạo từ trang vẫn được giữ.
            </p>
            <div className="modal-footer">
              <button
                type="button"
                className="btn-ghost-sm"
                autoFocus
                disabled={isDroppingPage}
                onClick={() => setPageToDrop(null)}
              >
                Hủy
              </button>
              <button
                type="button"
                className="btn-primary-sm"
                disabled={isDroppingPage}
                onClick={() => void handleDropPage()}
              >
                {isDroppingPage ? 'Đang bỏ trang...' : 'Bỏ trang'}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {isMobileSheetOpen && (
        <button
          type="button"
          className="reader-sheet-backdrop"
          aria-label="Đóng bảng công cụ"
          onClick={() => setIsMobileSheetOpen(false)}
        />
      )}

      <aside className={`annotation-sidebar ${isMobileSheetOpen ? 'is-mobile-open' : ''}`}>
        <div className="mobile-sheet-grabber" aria-hidden="true" />
        <div className="sidebar-mode-tabs">
          <div className="sidebar-annotations-title">
            <StickyNote size={14} />
            <span>Mục đánh dấu ({annotations.length})</span>
          </div>
          <button
            type="button"
            className="mobile-sidebar-collapse-btn"
            aria-label="Ẩn bảng chỉnh sửa"
            title="Ẩn bảng để tiếp tục đọc và vẽ PDF"
            onClick={() => setIsMobileSheetOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <div className="sidebar-panel-content">
          <AnnotationsSidebar
            annotations={annotations}
            focusedAnnId={focusedAnnId}
            isScanning={isScanning}
            currentPageNumber={currentPageNum}
            totalPages={doc.total_pages}
            onFocusAnnotation={handleFocusAnnotationFromSidebar}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onCreateQuickNote={handleCreateQuickNote}
            onScanFlagged={handleScanFlagged}
          />
        </div>
      </aside>
    </div>
  );
};

export default ReaderPage;
