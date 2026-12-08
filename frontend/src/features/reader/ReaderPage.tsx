import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { AlertTriangle, ScanText, StickyNote, Wrench } from 'lucide-react';
import type {
  ActiveDrawTool,
  AnnotationItem,
  InkStroke,
  ItemType,
  NormalizedRect,
  PdfDocument,
} from '../../types/erd';
import {
  clearPageInkStrokesApi,
  createAnnotationApi,
  createInkStrokeApi,
  deleteAnnotationApi,
  deleteInkStrokeApi,
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  runDocumentOcr,
  runFlaggedExtraction,
  updateAnnotationApi,
  updateInkStrokeApi,
} from '../../shared/api';
import {
  extractSurroundingContext,
  getPagePlainText,
  loadPdfFromBuffer,
} from '../../services/pdfService';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { usePreferences } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { useInkHistory, type CreateInkPayload } from './hooks/useInkHistory';
import { PdfToolbar } from './components/PdfToolbar';
import { PdfPageCanvas } from './components/PdfPageCanvas';
import { SelectionPopover, type PendingSelection } from './components/SelectionPopover';
import { DrawingToolsSidebar } from './components/DrawingToolsSidebar';
import { AnnotationsSidebar } from './components/AnnotationsSidebar';

type SidebarTab = 'annotations' | 'tools';

const EMPTY_ANNOTATIONS: AnnotationItem[] = [];
const EMPTY_STROKES: InkStroke[] = [];
const RENDER_BUFFER_PAGES = 2;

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
  const { preferences, aiSettings } = usePreferences();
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
  const [inkStrokes, setInkStrokes] = useState<InkStroke[]>([]);
  const [draftCount, setDraftCount] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isRunningOcr, setIsRunningOcr] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageInputFocusedRef = useRef(false);
  const activePdfRef = useRef<PDFDocumentProxy | null>(null);

  const [scale, setScale] = useState(1.25);
  const [currentPageInput, setCurrentPageInput] = useState(String(initialFocusedPage || 1));
  const [activeVisiblePage, setActiveVisiblePage] = useState(initialFocusedPage || 1);
  const [visiblePageSet, setVisiblePageSet] = useState<Set<number>>(
    () => new Set([initialFocusedPage || 1]),
  );

  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [composerMode, setComposerMode] = useState<ItemType | null>(null);
  const [draftInput, setDraftInput] = useState('');
  const [draftColor, setDraftColor] = useState('amber');
  const [draftFlagged, setDraftFlagged] = useState(true);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('annotations');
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

    const replacePdfProxy = (nextProxy: PDFDocumentProxy | null) => {
      const prev = activePdfRef.current;
      if (prev && prev !== nextProxy) {
        void prev.destroy().catch(() => {});
      }
      activePdfRef.current = nextProxy;
      setPdfDoc(nextProxy);
    };

    async function loadReader() {
      try {
        const pending = consumePendingPdf(docId!);
        const ws = await fetchDocumentWorkspace(docId!);
        if (cancelled) {
          if (pending) void pending.pdfDoc.destroy().catch(() => {});
          return;
        }

        if (isManualDeckDoc(ws.document)) {
          if (pending) void pending.pdfDoc.destroy().catch(() => {});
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
            void loaded.pdfDoc.destroy().catch(() => {});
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
          }
        } catch {
          // keep default US Letter estimate
        }

        if (cancelled) {
          void loadedPdf.destroy().catch(() => {});
          return;
        }

        replacePdfProxy(loadedPdf);
        setPageTextCache(loadedCache);
        setDoc(ws.document);
        setAnnotations(ws.annotations);
        setInkStrokes(ws.ink_strokes || []);
        setDraftCount(ws.drafts.length);
        const startPage = Math.max(
          1,
          Math.min(ws.document.total_pages, initialFocusedPage || 1),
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
        void activePdfRef.current.destroy().catch(() => {});
        activePdfRef.current = null;
      }
    };
  }, [docId, consumePendingPdf, initialFocusedPage, navigate, pushToast]);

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

  // Ctrl + Wheel zoom
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (!preferences.ctrlWheelZoom || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const step = Math.abs(e.deltaY) < 40 ? 0.05 : 0.1;
      setScale((prev) => {
        const next = e.deltaY < 0 ? prev + step : prev - step;
        return Math.max(0.5, Math.min(2.5, +next.toFixed(2)));
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [preferences.ctrlWheelZoom]);

  // Ink CRUD + Undo/Redo history (supports both create & erase)
  const createInkStroke = useCallback(
    async (payload: CreateInkPayload): Promise<InkStroke | null> => {
      if (!doc) return null;
      try {
        const created = await createInkStrokeApi(doc.id, payload);
        setInkStrokes((prev) => [...prev, created]);
        return created;
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu nét vẽ');
        return null;
      }
    },
    [doc, pushToast],
  );

  const updateInkStroke = useCallback(
    async (
      strokeId: string,
      patch: Partial<Pick<InkStroke, 'text_content' | 'color' | 'stroke_width'>>,
    ) => {
      try {
        const updated = await updateInkStrokeApi(strokeId, patch);
        setInkStrokes((prev) => prev.map((s) => (s.id === strokeId ? updated : s)));
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật nét vẽ');
      }
    },
    [pushToast],
  );

  const deleteInkStroke = useCallback(
    async (strokeId: string) => {
      setInkStrokes((prev) => prev.filter((s) => s.id !== strokeId));
      try {
        await deleteInkStrokeApi(strokeId);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa nét vẽ');
        if (doc) {
          const ws = await fetchDocumentWorkspace(doc.id).catch(() => null);
          if (ws) setInkStrokes(ws.ink_strokes || []);
        }
      }
    },
    [doc, pushToast],
  );

  const inkHistory = useInkHistory({
    docId: doc?.id || '',
    onCreateStroke: createInkStroke,
    onDeleteStroke: deleteInkStroke,
  });

  // Keyboard shortcuts for Esc + Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape' && activeTool !== 'select' && !isInput) {
        setActiveTool('select');
        return;
      }
      if (isInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (inkHistory.canUndo) {
          e.preventDefault();
          void inkHistory.undo();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        if (inkHistory.canRedo) {
          e.preventDefault();
          void inkHistory.redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, inkHistory]);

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
            notePosition: payload.rects[0]
              ? { x: payload.rects[0].x, y: payload.rects[0].y }
              : { x: 0.9, y: 0.08 },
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
    async (pageNumber: number) => {
      if (!doc) return;
      setInkStrokes((prev) => prev.filter((s) => s.page_number !== pageNumber));
      try {
        await clearPageInkStrokesApi(doc.id, pageNumber);
        pushToast('info', `Đã xóa toàn bộ nét vẽ ở trang ${pageNumber}.`);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa nét vẽ của trang');
        const ws = await fetchDocumentWorkspace(doc.id).catch(() => null);
        if (ws) setInkStrokes(ws.ink_strokes || []);
      }
    },
    [doc, pushToast],
  );

  const handleDownloadAnnotatedPdf = useCallback(async () => {
    if (!doc) return;
    setIsExportingPdf(true);
    try {
      const [{ exportPdfWithInkStrokes, triggerPdfDownload }, rawPdf] = await Promise.all([
        import('../../services/pdfInkExport'),
        fetchDocumentPdfBuffer(doc.id),
      ]);
      const annotatedBytes = await exportPdfWithInkStrokes(rawPdf, inkStrokes);
      triggerPdfDownload(annotatedBytes, `${doc.title}-annotated.pdf`);
      pushToast(
        'success',
        `Đã xuất file "${doc.title}-annotated.pdf" kèm ${inkStrokes.length} nét vẽ/ghi chú.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể xuất file PDF đã vẽ');
    } finally {
      setIsExportingPdf(false);
    }
  }, [doc, inkStrokes, pushToast]);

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
          void prev.destroy().catch(() => {});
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
    if (!doc) return;
    const pageNum = Math.max(1, Math.min(doc.total_pages, Number(currentPageInput) || activeVisiblePage));
    setPendingSelection({
      pageNumber: pageNum,
      selectedText: '',
      rects: [],
      anchorRect: new DOMRect(window.innerWidth / 2 - 160, 140, 320, 40),
    });
    setComposerMode('note');
    setDraftInput('');
    setDraftFlagged(true);
  }, [activeVisiblePage, currentPageInput, doc]);

  const handleSaveComposer = async () => {
    if (!pendingSelection || !composerMode || !pdfDoc) return;
    const pageText = await getPagePlainText(pdfDoc, pendingSelection.pageNumber, pageTextCache);
    const contextText = extractSurroundingContext(pageText, pendingSelection.selectedText);

    await handleCreateAnnotation({
      pageNumber: pendingSelection.pageNumber,
      itemType: composerMode,
      selectedText: pendingSelection.selectedText || null,
      userInput: draftInput.trim() || null,
      contextText: contextText || null,
      rects: pendingSelection.rects,
      color: composerMode === 'highlight' ? draftColor : 'violet',
      isFlagged: draftFlagged,
    });

    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setComposerMode(null);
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
    setDraftInput('');
    setDraftFlagged(true);
  }, []);

  const handleSelectAnnotation = useCallback((id: string) => {
    setFocusedAnnId(id);
  }, []);

  const handleFocusAnnotationFromSidebar = useCallback(
    (id: string, pageNumber: number) => {
      setFocusedAnnId(id);
      jumpToPage(pageNumber);
    },
    [jumpToPage],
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
          activeTool={activeTool}
          onChangeScale={setScale}
          onResetScale={() => setScale(1.25)}
          onChangePageInput={setCurrentPageInput}
          onPageInputFocusChange={(focused) => {
            pageInputFocusedRef.current = focused;
          }}
          onJumpToPage={jumpToPage}
          onResetTool={() => setActiveTool('select')}
          onSaveToFolder={() => openSaveToFolder(doc, draftCount)}
          onOpenPageNote={handleOpenPageNote}
        />

        {!doc.has_text_layer && (
          <div className="br01-warning-banner">
            <AlertTriangle size={18} />
            <div className="br01-warning-text">
              <strong>Phát hiện PDF scan ảnh (BR-01):</strong> File chưa có text layer để bôi đen
              trực tiếp. Bạn có thể chạy OCR tự động (Tesseract) để tạo lớp chữ, hoặc dùng nút{' '}
              <strong>“Thêm Note trang”</strong>.
            </div>
            <button
              type="button"
              className="btn-primary-sm"
              disabled={isRunningOcr}
              onClick={() => void handleRunOcr()}
            >
              <ScanText size={13} />
              {isRunningOcr ? 'Đang chạy OCR...' : 'Chạy OCR nhận diện chữ'}
            </button>
          </div>
        )}

        <div
          ref={scrollContainerRef}
          className="pdf-scroll-container"
          onScroll={() => {
            if (pendingSelection && !composerMode) setPendingSelection(null);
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
              onSelectAnnotation={handleSelectAnnotation}
              onCreateInkStroke={inkHistory.createStrokeTracked}
              onUpdateInkStroke={updateInkStroke}
              onDeleteInkStroke={inkHistory.deleteStrokeTracked}
            />
          ))}
        </div>

        {pendingSelection && (
          <SelectionPopover
            pendingSelection={pendingSelection}
            composerMode={composerMode}
            draftInput={draftInput}
            draftColor={draftColor}
            draftFlagged={draftFlagged}
            onSelectComposerMode={setComposerMode}
            onQuickHighlight={(flagged) => void handleQuickHighlight(flagged)}
            onChangeDraftInput={setDraftInput}
            onChangeDraftColor={setDraftColor}
            onChangeDraftFlagged={setDraftFlagged}
            onSaveComposer={() => void handleSaveComposer()}
            onCancel={() => {
              setPendingSelection(null);
              setComposerMode(null);
            }}
          />
        )}
      </section>

      <aside className="annotation-sidebar">
        <div className="sidebar-mode-tabs" role="tablist" aria-label="Chế độ thanh bên">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'annotations'}
            className={`sidebar-mode-tab ${sidebarTab === 'annotations' ? 'active' : ''}`}
            onClick={() => setSidebarTab('annotations')}
          >
            <StickyNote size={14} />
            <span>Mục đánh dấu</span>
            <span className="sidebar-tab-count">{annotations.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'tools'}
            className={`sidebar-mode-tab ${sidebarTab === 'tools' ? 'active' : ''}`}
            onClick={() => setSidebarTab('tools')}
          >
            <Wrench size={14} />
            <span>Công cụ</span>
            {inkStrokes.length > 0 && <span className="sidebar-tab-count">{inkStrokes.length}</span>}
          </button>
        </div>

        {sidebarTab === 'tools' ? (
          <DrawingToolsSidebar
            activeTool={activeTool}
            drawColor={drawColor}
            strokeWidth={strokeWidth}
            typewriterFontSize={typewriterFontSize}
            currentPageNumber={currentPageNum}
            currentPageStrokeCount={currentPageStrokeCount}
            totalStrokeCount={inkStrokes.length}
            canUndo={inkHistory.canUndo}
            canRedo={inkHistory.canRedo}
            isExportingPdf={isExportingPdf}
            onSelectTool={setActiveTool}
            onChangeDrawColor={setDrawColor}
            onChangeStrokeWidth={setStrokeWidth}
            onChangeTypewriterFontSize={setTypewriterFontSize}
            onUndo={() => void inkHistory.undo()}
            onRedo={() => void inkHistory.redo()}
            onClearPageInk={(p) => void handleClearPageInkStrokes(p)}
            onDownloadAnnotatedPdf={() => void handleDownloadAnnotatedPdf()}
          />
        ) : (
          <AnnotationsSidebar
            annotations={annotations}
            focusedAnnId={focusedAnnId}
            isScanning={isScanning}
            onFocusAnnotation={handleFocusAnnotationFromSidebar}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onScanFlagged={handleScanFlagged}
          />
        )}
      </aside>
    </div>
  );
};

export default ReaderPage;
