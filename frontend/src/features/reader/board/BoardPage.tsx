import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type {
  ActiveDrawTool,
  AnnotationItem,
  InkPoint,
  InkStroke,
  ItemType,
  NormalizedRect,
} from '../../../types/erd';
import {
  addBoardItem,
  createAnnotationApi,
  deleteAnnotationApi,
  fetchBoard,
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  moveBoardItem,
  removeBoardItem,
  renameBoard,
  replaceBoardInk,
  replaceDocumentPages,
  replaceInkStrokesApi,
  runFlaggedExtraction,
  updateAnnotationApi,
} from '../../../shared/api';
import {
  extractSurroundingContext,
  getPagePlainText,
  loadPdfFromBuffer,
} from '../../../services/pdfService';
import type { NotebookPart, PageMap } from '../../../services/notebook';
import { useAuth } from '../../../app/providers/AuthProvider';
import { useDocuments } from '../../../app/providers/DocumentsProvider';
import { usePreferences } from '../../../app/providers/PreferencesProvider';
import { TOAST_MS, useToast } from '../../../app/providers/ToastProvider';
import { LoadingSpinner } from '../../../shared/components/ApiLoadingIndicator';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog';
import { matchesShortcut } from '../../../shared/constants/shortcuts';
import { NotebookModal } from '../../library/NotebookModal';
import { AnnotationsSidebar } from '../components/AnnotationsSidebar';
import { AskAiPanel } from '../components/AskAiPanel';
import { InkLayer } from '../components/InkLayer';
import { PdfToolbar, ZOOM_STEP } from '../components/PdfToolbar';
import { ReaderToolDock } from '../components/ReaderToolDock';
import { SelectionPopover, type PendingSelection } from '../components/SelectionPopover';
import { needsScan } from '../needsScan';
import { keepSelectionNearPointer } from '../textSelection';
import { useAskAi, type PageRegion } from '../hooks/useAskAi';
import { useInkHistory } from '../hooks/useInkHistory';
import { useTouchNavigation } from '../hooks/useTouchNavigation';
import { InputGate } from '../ink/inputGate';
import {
  anchoredScroll,
  BOARD_UNIT,
  clampScale,
  fitAll,
  layoutBlock,
  mainPage,
  nextBlockPosition,
  surfaceSize,
  visiblePages,
  type Box,
  type PageRef,
  type Size,
} from './layout';
import { HEADER_PX, pageKey, PdfBlock, type BlockActions } from './PdfBlock';
import { AddPdfModal } from './AddPdfModal';
import { PositionSaver } from './positionSaver';
import { useBoardDocs, type BoardDoc } from './useBoardDocs';

/** Pages this close to the screen, in px, are drawn already. */
const RENDER_MARGIN = 400;
/** Room the tool dock takes at the bottom of the view. */
const DOCK_PX = 90;
const READING_SCALE = 1.25;
const DRAWING_TOOLS: ActiveDrawTool[] = ['pencil', 'highlighter', 'rectangle', 'eraser', 'lasso', 'ask'];
const EMPTY_IDS: string[] = [];

interface Selection extends PendingSelection {
  docId: string;
}

/** Group by page. A list that did not change keeps its identity, so its page is not rendered again. */
function useByPage<T extends { document_id: string; page_number: number }>(items: T[]) {
  const last = useRef(new Map<string, T[]>());
  return useMemo(() => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const key = pageKey(item.document_id, item.page_number);
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    }
    for (const [key, list] of map) {
      const before = last.current.get(key);
      if (before?.length === list.length && before.every((item, i) => item === list[i])) map.set(key, before);
    }
    last.current = map;
    return map;
  }, [items]);
}

export const BoardPage: React.FC = () => {
  const { boardId } = useParams<{ boardId: string }>();
  return <Board key={boardId} boardId={boardId!} />;
};

const Board: React.FC<{ boardId: string }> = ({ boardId }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { setActiveDoc, setActiveDocStats, refreshRecentDocs, openSaveToFolder, addToOpenBoardRef } =
    useDocuments();
  const { preferences, aiSettings } = usePreferences();
  const { pushToast } = useToast();
  const maxPdfMb = useAuth().backendInfo?.maxPdfMb ?? 0;

  const inkHistory = useInkHistory({
    onError: useCallback((message: string) => pushToast('error', message), [pushToast]),
    saveChange: useCallback(
      (surfaceId: string, removedIds: string[], added: InkStroke[]) =>
        surfaceId === boardId
          ? replaceBoardInk(boardId, removedIds, added)
          : replaceInkStrokesApi(surfaceId, removedIds, added),
      [boardId],
    ),
  });
  const {
    inkStrokes,
    addSurface,
    removeSurface,
    changeStrokes,
    flush: flushInk,
    isSaving: isSavingInk,
  } = inkHistory;
  const { docs, docsRef, add: addDoc, remove: removeDoc, reload: reloadDoc, patchDoc } =
    useBoardDocs(addSurface);

  const [title, setTitle] = useState<string | null>(null);
  const [isAuto, setIsAuto] = useState(true);
  /** Page to bring into view as soon as its PDF is loaded. */
  const [goTo, setGoTo] = useState<(PageRef & { fit: boolean }) | null>(null);
  const [active, setActive] = useState<PageRef | null>(null);
  /** What is running per PDF, by document id. */
  const [busy, setBusy] = useState<Record<string, string | undefined>>({});
  const [inkSelection, setInkSelection] = useState<{ surfaceId: string; page: number; ids: string[] } | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [insertInto, setInsertInto] = useState<string | null>(null);
  const [pageToDrop, setPageToDrop] = useState<PageRef | null>(null);
  const isDialogOpen = isAddOpen || insertInto !== null || pageToDrop !== null;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [scale, setScale] = useState(1);
  const [renderScale, setRenderScale] = useState(1);
  const [renderedPages, setRenderedPages] = useState<Set<string>>(() => new Set());

  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<Selection | null>(null);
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
  const [typewriterFontSize, setTypewriterFontSize] = useState<number | null>(null);
  const [focusedAnnId, setFocusedAnnId] = useState<string | null>(null);

  const allAnnotations = useMemo(() => docs.flatMap((d) => d.annotations), [docs]);
  const annotationsByPage = useByPage(allAnnotations);
  const strokesByPage = useByPage(inkStrokes);

  const activeDoc: BoardDoc | undefined = docs.find((d) => d.docId === active?.docId) ?? docs[0];
  const activePage = activeDoc && active?.docId === activeDoc.docId ? active.page : 1;
  const annotations = activeDoc?.annotations ?? [];

  useEffect(() => {
    setActiveDoc(activeDoc?.doc ?? null);
    setActiveDocStats({
      flaggedCount: activeDoc?.annotations.filter((a) => a.is_flagged).length ?? 0,
    });
  }, [activeDoc?.annotations, activeDoc?.doc, setActiveDoc, setActiveDocStats]);

  useEffect(() => {
    let cancelled = false;
    const focus = location.state as { focusDocId?: string; focusedPage?: number } | null;
    fetchBoard(boardId)
      .then((board) => {
        if (cancelled) return;
        setTitle(board.title);
        setIsAuto(board.is_auto);
        addSurface(boardId, board.ink_strokes);
        const first = board.items.find((i) => i.document_id === focus?.focusDocId) ?? board.items[0];
        if (!first) return;
        setGoTo({ docId: first.document_id, page: focus?.focusedPage ?? 1, fit: true });
        for (const item of [first, ...board.items.filter((i) => i !== first)]) void addDoc(item);
      })
      .catch((err) => {
        if (cancelled) return;
        pushToast('error', err instanceof Error ? err.message : 'Không mở được trang ghi chú');
        navigate('/library', { replace: true });
      });
    return () => {
      cancelled = true;
    };
    // Only when the board opens: the place to go to is read once
  }, [boardId]);

  // Fade the tool dock while the user draws or scrolls; restore 700ms after the last activity
  const dimDockBriefly = useCallback((keepDimmed = false) => {
    setIsDockDimmed(true);
    window.clearTimeout(dockDimTimerRef.current);
    if (!keepDimmed) {
      dockDimTimerRef.current = window.setTimeout(() => setIsDockDimmed(false), 700);
    }
  }, []);

  useEffect(() => () => window.clearTimeout(dockDimTimerRef.current), []);

  // --- Geometry, zoom and scroll ---------------------------------------------------------------

  const boardStrokes = useMemo(
    () => inkStrokes.filter((s) => s.document_id === boardId),
    [boardId, inkStrokes],
  );
  const boardInk = useMemo(() => boardStrokes.flatMap((s) => s.points_json), [boardStrokes]);
  const blocks = useMemo(() => docs.map((d) => layoutBlock(d.docId, d, d.pageSizes)), [docs]);
  const content = useMemo(() => surfaceSize(blocks, boardInk), [blocks, boardInk]);
  // One more view of room: zoomed far out, there must be space to scroll to keep the pointer in place
  const surface = {
    width: content.width * scale + viewport.width,
    height: content.height * scale + viewport.height,
  };

  // The newest values, for handlers that run between two renders
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const scaleRef = useRef(scale);
  /** Where to scroll once the new scale is laid out. */
  const nextScrollRef = useRef<{ left: number; top: number } | null>(null);

  /** What is on screen, and `margin` px around it, in PDF points. */
  const viewBox = useCallback((margin: number): Box => {
    const container = containerRef.current;
    const s = scaleRef.current;
    if (!container) return { x: 0, y: 0, width: 0, height: 0 };
    return {
      x: (container.scrollLeft - margin) / s,
      y: (container.scrollTop - margin) / s,
      width: (container.clientWidth + margin * 2) / s,
      height: (container.clientHeight + margin * 2) / s,
    };
  }, []);

  /** Set by a jump to a page: that page stays the current one until the user scrolls. */
  const jumpedRef = useRef(false);

  const updateView = useCallback((followScroll: boolean) => {
    if (!containerRef.current) return;
    const keys = visiblePages(blocksRef.current, viewBox(RENDER_MARGIN)).map((p) =>
      pageKey(p.docId, p.page),
    );
    setRenderedPages((prev) =>
      prev.size === keys.length && keys.every((k) => prev.has(k)) ? prev : new Set(keys),
    );
    if (!followScroll || jumpedRef.current) return;
    setActive((prev) => {
      const main = mainPage(blocksRef.current, viewBox(0), prev?.docId);
      return !main || (prev?.docId === main.docId && prev.page === main.page) ? prev : main;
    });
  }, [viewBox]);

  const setView = useCallback((nextScale: number, left: number, top: number) => {
    const container = containerRef.current;
    if (!container) return;
    if (nextScale === scaleRef.current) {
      container.scrollTo({ left, top });
      return;
    }
    nextScrollRef.current = { left, top };
    scaleRef.current = nextScale;
    setScale(nextScale);
  }, []);

  /** Zoom around a point of the view, by default its centre. */
  const zoomBy = useCallback(
    (factor: number, x?: number, y?: number) => {
      const container = containerRef.current;
      if (!container) return;
      const from = scaleRef.current;
      const to = clampScale(from * factor);
      const { left, top } = nextScrollRef.current ?? {
        left: container.scrollLeft,
        top: container.scrollTop,
      };
      setView(
        to,
        anchoredScroll(left, x ?? container.clientWidth / 2, from, to),
        anchoredScroll(top, y ?? container.clientHeight / 2, from, to),
      );
    },
    [setView],
  );

  useLayoutEffect(() => {
    const next = nextScrollRef.current;
    nextScrollRef.current = null;
    if (next) containerRef.current?.scrollTo(next);
    updateView(false);
  }, [blocks, scale, updateView, viewport]);

  useEffect(() => {
    const timer = window.setTimeout(() => setRenderScale(scale), 180);
    return () => window.clearTimeout(timer);
  }, [scale]);

  const isOpen = title !== null;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => setViewport({ width: container.clientWidth, height: container.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [isOpen]);

  /** Scale at which the PDF is as wide as the view. */
  const fitWidthScale = useCallback((docId: string, max: number) => {
    const block = blocksRef.current.find((b) => b.docId === docId);
    const width = containerRef.current?.clientWidth ?? 0;
    if (!block || width <= 0) return scaleRef.current;
    const padding = width <= 768 ? 16 : 40;
    return clampScale(Math.min(max, (width - padding) / block.box.width));
  }, []);

  const showPage = useCallback(
    (docId: string, page: number, nextScale = scaleRef.current, smooth = false) => {
      const container = containerRef.current;
      const block = blocksRef.current.find((b) => b.docId === docId);
      const box = block?.pages[page - 1] ?? block?.box;
      if (!container || !block || !box) return;
      const left = (block.box.x + block.box.width / 2) * nextScale - container.clientWidth / 2;
      const top = box.y * nextScale - 12 - HEADER_PX;
      jumpedRef.current = true;
      setActive({ docId, page });
      if (nextScale === scaleRef.current) {
        container.scrollTo({ left, top, behavior: smooth ? 'smooth' : 'auto' });
      } else {
        setRenderScale(nextScale);
        setView(nextScale, left, top);
      }
    },
    [setView],
  );

  useEffect(() => {
    const target = goTo && docs.find((d) => d.docId === goTo.docId);
    if (!goTo || !target || target.status === 'loading' || viewport.width === 0) return;
    setGoTo(null);
    const page = Math.max(1, Math.min(target.pageSizes.length, goTo.page));
    showPage(goTo.docId, page, goTo.fit ? fitWidthScale(goTo.docId, READING_SCALE) : undefined);
  }, [docs, fitWidthScale, goTo, showPage, viewport.width]);

  const jumpToPage = useCallback(
    (page: number) => {
      if (!activeDoc) return;
      const last = Math.max(1, activeDoc.pageSizes.length);
      showPage(activeDoc.docId, Math.max(1, Math.min(last, page)), undefined, true);
    },
    [activeDoc, showPage],
  );

  const handleGoToPage = useCallback(
    (docId: string, page: number) => showPage(docId, page, undefined, true),
    [showPage],
  );

  const handleFitAll = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const fit = fitAll(blocksRef.current, boardInk, {
      width: container.clientWidth,
      height: container.clientHeight - HEADER_PX - DOCK_PX,
    });
    setView(fit.scale, fit.x * fit.scale, fit.y * fit.scale - HEADER_PX);
  }, [boardInk, setView]);

  const handleFitWidth = useCallback(
    (max: number) => {
      if (activeDoc) showPage(activeDoc.docId, activePage, fitWidthScale(activeDoc.docId, max));
      else setView(1, 0, 0);
    },
    [activeDoc, activePage, fitWidthScale, setView, showPage],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (e: WheelEvent) => {
      if (!preferences.ctrlWheelZoom || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      const rect = container.getBoundingClientRect();
      const delta = Math.max(-40, Math.min(40, e.deltaY));
      zoomBy(Math.exp(-delta * 0.004), e.clientX - rect.left, e.clientY - rect.top);
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [isOpen, preferences.ctrlWheelZoom, zoomBy]);

  const [inputGate] = useState(() => new InputGate());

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
    containerRef,
    gate: inputGate,
    ready: isOpen,
    isDrawing: DRAWING_TOOLS.includes(activeTool),
    scale,
    minScale: clampScale(0),
    maxScale: clampScale(Infinity),
    onZoom: setView,
  });

  /** Drag the empty space, or a part of a PDF page without words, with the mouse to move around. */
  const panRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const handlePanStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container || activeTool !== 'select' || e.pointerType !== 'mouse' || e.button !== 0) return;
    const onPage = (e.target as Element).matches('.textLayer, .pdf-canvas, .pdf-page-wrapper');
    // Ctrl/Cmd + click on a page follows a link
    if (e.target !== e.currentTarget && (!onPage || e.ctrlKey || e.metaKey)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    window.getSelection()?.removeAllRanges();
    panRef.current = {
      x: e.clientX,
      y: e.clientY,
      left: container.scrollLeft,
      top: container.scrollTop,
    };
  };

  const handlePanMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (pan) containerRef.current?.scrollTo(pan.left + pan.x - e.clientX, pan.top + pan.y - e.clientY);
  };

  // Words on a page can be selected, so without this the drag would select them as well
  useEffect(() => {
    const stopSelecting = (e: Event) => panRef.current && e.preventDefault();
    document.addEventListener('selectstart', stopSelecting);
    return () => document.removeEventListener('selectstart', stopSelecting);
  }, []);

  const scrollFrameRef = useRef(0);
  const handleScroll = () => {
    if (pendingSelection && !composerMode) setPendingSelection(null);
    dimDockBriefly();
    cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = requestAnimationFrame(() => updateView(true));
  };

  const handleActivate = useCallback((docId: string, page: number | null) => {
    setActive((prev) => {
      const block = blocksRef.current.filter((b) => b.docId === docId);
      const next =
        page ?? (prev?.docId === docId ? prev.page : (mainPage(block, viewBox(0))?.page ?? 1));
      return prev?.docId === docId && prev.page === next ? prev : { docId, page: next };
    });
  }, [viewBox]);

  // --- Annotations -----------------------------------------------------------------------------

  const activeDocId = activeDoc?.docId;

  const handleCreateAnnotation = useCallback(
    async (payload: {
      docId: string;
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
      try {
        const created = await createAnnotationApi(payload.docId, {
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
        patchDoc(payload.docId, (d) => ({ annotations: [...d.annotations, created] }));
        pushToast(
          'success',
          payload.itemType === 'highlight' ? 'Đã lưu Highlight.' : 'Đã lưu Note cấu trúc.',
        );
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu mục đánh dấu');
      }
    },
    [patchDoc, pushToast],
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
        patchDoc(updated.document_id, (d) => ({
          annotations: d.annotations.map((a) => (a.id === id ? updated : a)),
        }));
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật mục đánh dấu');
      }
    },
    [patchDoc, pushToast],
  );

  /** Annotations taken off the screen but not yet deleted on the server: "Hoàn tác" brings them back as they were. */
  const pendingDeletesRef = useRef(new Map<string, () => Promise<void>>());
  const flushDeletes = useCallback(
    () => Promise.all([...pendingDeletesRef.current.values()].map((run) => run())),
    [],
  );
  useEffect(() => {
    const flush = () => void flushDeletes();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flushDeletes]);

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const docId = activeDocId;
      const list = docsRef.current.find((d) => d.docId === docId)?.annotations ?? [];
      const index = list.findIndex((a) => a.id === id);
      if (!docId || index < 0) return;

      const hide = () =>
        patchDoc(docId, (d) => ({ annotations: d.annotations.filter((a) => a.id !== id) }));
      const restore = () =>
        patchDoc(docId, (d) => {
          const others = d.annotations.filter((a) => a.id !== id);
          return { annotations: [...others.slice(0, index), list[index], ...others.slice(index)] };
        });
      const cancelTimer = () => {
        window.clearTimeout(timer);
        pendingDeletesRef.current.delete(id);
      };
      const run = async () => {
        cancelTimer();
        try {
          await deleteAnnotationApi(id);
          hide(); // again: the PDF may have been loaded anew meanwhile
        } catch (err) {
          restore();
          pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa mục đánh dấu');
        }
      };
      // A little longer than its message is on screen
      const timer = window.setTimeout(() => void run(), TOAST_MS + 500);
      pendingDeletesRef.current.set(id, run);
      hide();
      pushToast('info', 'Đã xóa mục đánh dấu.', {
        label: 'Hoàn tác',
        onClick: () => {
          if (!pendingDeletesRef.current.has(id)) return;
          cancelTimer();
          restore();
        },
      });
    },
    [activeDocId, docsRef, patchDoc, pushToast],
  );

  // --- PDFs on the board: add, move, take off ----------------------------------------------------

  const [positions] = useState(
    () =>
      new PositionSaver(
        (docId, at) => {
          const item = docsRef.current.find((d) => d.docId === docId);
          return item ? moveBoardItem(boardId, item.itemId, at.x, at.y) : Promise.resolve();
        },
        (docId, savedAt, err) => {
          patchDoc(docId, savedAt);
          pushToast('error', err instanceof Error ? err.message : 'Chưa lưu được vị trí mới');
        },
      ),
  );

  // Closing the tab now would lose what is still on its way to the server
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (isSavingInk() || positions.isSaving) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [isSavingInk, positions]);

  const addToBoard = async (docId: string) => {
    if (!docsRef.current.some((d) => d.docId === docId)) {
      const at = nextBlockPosition(docsRef.current.map((d) => layoutBlock(d.docId, d, d.pageSizes)));
      await addDoc(await addBoardItem(boardId, docId, at.x, at.y));
    }
    setGoTo({ docId, page: 1, fit: false });
  };

  // A page made just to read one PDF is not a note page (BoardList hides it): there, files open on their own
  const isNotePage = !isAuto || docs.length > 1 || boardStrokes.length > 0;
  useEffect(() => {
    addToOpenBoardRef.current = isNotePage ? addToBoard : null;
    return () => {
      addToOpenBoardRef.current = null;
    };
  });

  const removeFromBoard = async (item: BoardDoc) => {
    try {
      // Its last strokes belong to the PDF and must be saved before it goes
      await flushInk();
      await removeBoardItem(boardId, item.itemId);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi gỡ PDF khỏi trang');
      return;
    }
    positions.forget(item.docId);
    removeSurface(item.docId);
    removeDoc(item.docId);
    pushToast('info', 'Đã gỡ khỏi trang. File vẫn còn trong Thư viện.');
  };

  // --- Actions on one PDF ----------------------------------------------------------------------

  /** Run a slow action on one PDF, showing `label` in its title bar. */
  const runOn = async (docId: string, label: string, failed: string, action: () => Promise<void>) => {
    setBusy((prev) => ({ ...prev, [docId]: label }));
    try {
      await action();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : failed);
    } finally {
      setBusy((prev) => ({ ...prev, [docId]: undefined }));
    }
  };

  const drawnPdf = async (item: BoardDoc) => {
    const strokes = inkStrokes.filter((s) => s.document_id === item.docId);
    const [{ exportPdfWithInkStrokes, triggerPdfDownload }, rawPdf] = await Promise.all([
      import('../../../services/pdfInkExport'),
      fetchDocumentPdfBuffer(item.docId),
    ]);
    return {
      bytes: await exportPdfWithInkStrokes(rawPdf, strokes, item.annotations),
      triggerPdfDownload,
      summary: `${item.annotations.length} highlight và ${strokes.length} nét vẽ`,
    };
  };

  const blockActions = (item: BoardDoc): BlockActions => {
    const { docId, doc } = item;
    const name = `${doc?.title}-annotated.pdf`;
    return {
      onExport: () =>
        void runOn(docId, 'Đang xuất...', 'Không thể xuất file PDF đã vẽ', async () => {
          const { bytes, triggerPdfDownload, summary } = await drawnPdf(item);
          triggerPdfDownload(bytes, name);
          pushToast('success', `Đã xuất file "${name}" kèm ${summary}.`);
        }),
      onSaveToFolder: () => doc && openSaveToFolder(doc, item.draftCount, () => void markInDeck(docId)),
      onInsertPages: () => setInsertInto(docId),
      onDropPage: (page) => setPageToDrop({ docId, page }),
      onClearPageInk: (page) => {
        changeStrokes(strokesByPage.get(pageKey(docId, page)) ?? [], []);
        pushToast('info', `Đã xóa toàn bộ nét vẽ ở trang ${page}.`);
      },
      onRetry: () => void flushInk().then(() => reloadDoc(docId)),
      onMove: (x, y) => {
        if (x === item.x && y === item.y) return;
        positions.move(docId, { x: item.x, y: item.y }, { x, y });
        patchDoc(docId, { x, y });
      },
      onRemove: () => void removeFromBoard(item),
    };
  };

  /** Save a PDF with a new list of pages, then load it again and show goToPage. */
  const changePages = async (
    item: BoardDoc,
    pageMap: PageMap,
    goToPage: number,
    parts: NotebookPart[] = [],
  ) => {
    const { doc, docId } = item;
    if (!doc) return;
    // Strokes are renumbered on the server, so they must all be there first
    await flushDeletes();
    if (!(await flushInk())) throw new Error('Có nét vẽ chưa lưu được. Hãy kiểm tra mạng rồi thử lại.');
    const [{ assertFits, rebuildPdf }, rawPdf] = await Promise.all([
      import('../../../services/notebook'),
      fetchDocumentPdfBuffer(docId),
    ]);
    const bytes = await rebuildPdf(rawPdf, doc.total_pages, pageMap, parts);
    assertFits(bytes, maxPdfMb);
    const loaded = await loadPdfFromBuffer(new Uint8Array(bytes).buffer);
    void loaded.pdfDoc.destroy().catch(() => {});
    await replaceDocumentPages(doc, bytes, pageMap, loaded.hasTextLayer);
    void refreshRecentDocs();
    // The strokes on screen, their undo steps and the selection still have the old page numbers
    removeSurface(docId);
    setInkSelection(null);
    void reloadDoc(docId);
    setGoTo({ docId, page: goToPage, fit: false });
  };

  const insertTarget = docs.find((d) => d.docId === insertInto);
  const dropTarget = docs.find((d) => d.docId === pageToDrop?.docId);

  const handleInsertPages = async (parts: NotebookPart[], after: number) => {
    if (!insertTarget?.doc) return;
    const { insertPageMap } = await import('../../../services/notebook');
    const count = parts.reduce((sum, p) => sum + p.pageCount, 0);
    await changePages(
      insertTarget,
      insertPageMap(insertTarget.doc.total_pages, after, count),
      after + 1,
      parts,
    );
    setInsertInto(null);
    pushToast('success', `Đã chèn ${count} trang.`);
  };

  const handleDropPage = async () => {
    if (!dropTarget?.doc || !pageToDrop) return;
    const { page } = pageToDrop;
    const total = dropTarget.doc.total_pages;
    try {
      const { dropPageMap } = await import('../../../services/notebook');
      await changePages(dropTarget, dropPageMap(total, page), Math.min(page, total - 1));
      pushToast('success', `Đã bỏ trang ${page}.`);
      setPageToDrop(null);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không bỏ được trang');
    }
  };

  const handleRename = async (next: string) => {
    const before = title;
    setTitle(next);
    try {
      await renameBoard(boardId, next);
      setIsAuto(false);
    } catch (err) {
      setTitle(before);
      pushToast('error', err instanceof Error ? err.message : 'Lỗi đổi tên trang ghi chú');
    }
  };

  /** Only `in_deck`: the rest of the list may hold deletes that can still be undone. */
  const markInDeck = async (docId: string) => {
    try {
      const { annotations: saved } = await fetchDocumentWorkspace(docId);
      const inDeck = new Set(saved.filter((a) => a.in_deck).map((a) => a.id));
      patchDoc(docId, (d) => ({
        annotations: d.annotations.map((a) => ({ ...a, in_deck: inDeck.has(a.id) })),
      }));
    } catch (err) {
      console.error('Failed to refresh which notes have a card in a deck:', err);
    }
  };

  const handleScanFlagged = async () => {
    const doc = activeDoc?.doc;
    if (!doc) return;
    const itemsToScan = annotations.filter(needsScan);
    if (itemsToScan.length === 0 && activeDoc.draftCount > 0) {
      navigate(`/review/${doc.id}`);
      return;
    }
    if (itemsToScan.length === 0) {
      pushToast('info', 'Không có Highlight hoặc Note mới nào được cắm cờ để quét AI.');
      return;
    }

    setIsScanning(true);
    try {
      await flushDeletes(); // the list is loaded again below
      const response = await runFlaggedExtraction({
        documentId: doc.id,
        documentTitle: doc.title,
        items: itemsToScan,
        provider: aiSettings.provider,
        apiKey: aiSettings.apiKey,
        aiModel: aiSettings.aiModel,
        preserveEdited: aiSettings.preserveEditedOnRescan,
      });

      const ws = await fetchDocumentWorkspace(doc.id);
      patchDoc(doc.id, { annotations: ws.annotations, draftCount: ws.drafts.length });
      await refreshRecentDocs();

      if (response.status === 'failed') {
        pushToast('error', response.error_message || 'Quét AI thất bại.');
      } else {
        const extra =
          response.skipped_edited_count > 0
            ? ` (giữ nguyên ${response.skipped_edited_count} thẻ đã sửa hoặc đang học)`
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
  };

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
    (payload: { docId: string; pageNumber: number; point: InkPoint; anchorRect: DOMRect }) => {
      setPendingSelection({
        docId: payload.docId,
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

  /** Text around a word, for the AI. Unreadable text must not stop a note from being saved. */
  const contextOf = async (docId: string, page: number, needle: string): Promise<string | null> => {
    const item = docs.find((d) => d.docId === docId);
    if (!item?.pdf) return null;
    const pageText = await getPagePlainText(item.pdf, page, item.textCache).catch(() => '');
    return extractSurroundingContext(pageText, needle) || null;
  };

  const handleCreateQuickNote = async (payload: {
    pageNumber: number;
    title: string;
    content: string;
    isFlagged: boolean;
  }) => {
    if (!activeDoc?.doc) return;
    const { docId, doc } = activeDoc;
    const pageNumber = Math.max(1, Math.min(doc.total_pages, payload.pageNumber));
    await handleCreateAnnotation({
      docId,
      pageNumber,
      itemType: 'note',
      selectedText: payload.title.trim() || null,
      userInput: payload.content.trim() || null,
      contextText: await contextOf(docId, pageNumber, payload.title || payload.content),
      rects: [],
      notePosition: { x: 0.9, y: 0.08 },
      color: 'violet',
      isFlagged: payload.isFlagged,
    });
  };

  const closeComposer = () => {
    setPendingSelection(null);
    setComposerMode(null);
    setDraftTitle('');
    setDraftInput('');
  };

  const handleSaveComposer = async () => {
    if (!pendingSelection || !composerMode) return;
    const { docId, pageNumber } = pendingSelection;
    const resolvedTitle = pendingSelection.selectedText || draftTitle.trim() || null;
    await handleCreateAnnotation({
      docId,
      pageNumber,
      itemType: composerMode,
      selectedText: resolvedTitle,
      userInput: draftInput.trim() || null,
      contextText: await contextOf(docId, pageNumber, resolvedTitle || draftInput.trim()),
      rects: pendingSelection.rects,
      notePosition: pendingSelection.notePosition,
      color: composerMode === 'highlight' ? draftColor : 'violet',
      isFlagged: draftFlagged,
    });
    window.getSelection()?.removeAllRanges();
    closeComposer();
  };

  const handleQuickHighlight = async (flagged: boolean) => {
    if (!pendingSelection) return;
    const { docId, pageNumber, selectedText, rects } = pendingSelection;
    await handleCreateAnnotation({
      docId,
      pageNumber,
      itemType: 'highlight',
      selectedText,
      userInput: null,
      contextText: await contextOf(docId, pageNumber, selectedText),
      rects,
      color: draftColor,
      isFlagged: flagged,
    });
    window.getSelection()?.removeAllRanges();
    closeComposer();
  };

  useEffect(keepSelectionNearPointer, []);

  const handleTextSelected = useCallback((sel: Selection) => {
    setPendingSelection(sel);
    setComposerMode(null);
    setDraftTitle('');
    setDraftInput('');
    setDraftFlagged(true);
  }, []);

  const handleFocusAnnotationFromSidebar = useCallback(
    (id: string, pageNumber: number) => {
      setFocusedAnnId(id);
      setIsMobileSheetOpen(false);
      jumpToPage(pageNumber);
    },
    [jumpToPage],
  );

  useEffect(() => setInkSelection(null), [activeTool]);

  const handleSelectInk = useCallback(
    (surfaceId: string, page: number, ids: string[]) =>
      setInkSelection(ids.length > 0 ? { surfaceId, page, ids } : null),
    [],
  );

  const { state: askState, ask: askAi, retry: retryAsk, close: closeAsk } = useAskAi();

  const handleAskAi = useCallback(
    (region: PageRegion) => {
      setActiveTool('select');
      // Above 1024px the panel is always in view
      if (window.matchMedia('(max-width: 1024px)').matches) setIsMobileSheetOpen(true);
      void askAi(region);
    },
    [askAi],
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

  // Customizable laptop/desktop keyboard shortcuts
  useEffect(() => {
    const shortcuts = preferences.shortcuts;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isDialogOpen) return;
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
        zoomBy(ZOOM_STEP);
      } else if (matchesShortcut(e, shortcuts.zoomOut)) {
        e.preventDefault();
        zoomBy(1 / ZOOM_STEP);
      } else if (matchesShortcut(e, shortcuts.fitWidth)) {
        e.preventDefault();
        handleFitWidth(Infinity);
      } else if (matchesShortcut(e, shortcuts.prevPage)) {
        e.preventDefault();
        jumpToPage(activePage - 1);
      } else if (matchesShortcut(e, shortcuts.nextPage)) {
        e.preventDefault();
        jumpToPage(activePage + 1);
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
    activePage,
    handleFitWidth,
    handleSelectTool,
    handleOpenPageNote,
    changeStrokes,
    inkHistory,
    inkSelection,
    inkStrokes,
    isMobileSheetOpen,
    isDialogOpen,
    jumpToPage,
    preferences.shortcuts,
    zoomBy,
  ]);

  if (title === null) {
    return (
      <div className="welcome-screen">
        <div className="empty-state-lg">
          <LoadingSpinner size={28} label="Đang mở trang ghi chú..." />
        </div>
      </div>
    );
  }

  const tools = {
    scale,
    activeTool,
    drawColor,
    strokeWidth,
    typewriterFontSize,
    onChangeTypewriterFontSize: setTypewriterFontSize,
    inputGate,
    onSelectInk: handleSelectInk,
    onCreateInkStroke: inkHistory.createStroke,
    onUpdateInkStroke: inkHistory.updateStroke,
    onChangeInkStrokes: changeStrokes,
  };
  const pageHandlers = {
    highlightedAnnotationId: focusedAnnId,
    onTextSelected: handleTextSelected,
    onPlaceNoteAt: handlePlaceNoteAt,
    onSelectAnnotation: setFocusedAnnId,
    onUpdateAnnotation: handleUpdateAnnotation,
    onGoToPage: handleGoToPage,
    onAskAi: handleAskAi,
  };

  return (
    <div className="workspace-grid">
      <section className="pdf-reader-pane">
        <PdfToolbar
          title={title}
          onRename={(next) => void handleRename(next)}
          onAddPdf={() => setIsAddOpen(true)}
          scale={scale}
          onZoomBy={zoomBy}
          onResetScale={() => handleFitWidth(READING_SCALE)}
          onFitAll={handleFitAll}
          active={
            activeDoc?.doc
              ? {
                  title: activeDoc.doc.title,
                  page: activePage,
                  totalPages: activeDoc.doc.total_pages,
                  isOnlyPdf: docs.length === 1,
                }
              : null
          }
          onJumpToPage={jumpToPage}
        />

        <div
          ref={containerRef}
          className="pdf-scroll-container board-scroll"
          onWheel={() => (jumpedRef.current = false)}
          onPointerDownCapture={(e) => {
            // The title bar and its menu act on the page jumped to
            if (!(e.target as Element).closest('.pdf-block-header')) jumpedRef.current = false;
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
          onScroll={handleScroll}
        >
          <div
            className={`board-surface ${activeTool === 'select' ? 'is-pannable' : ''} ${scale < 0.4 ? 'is-far' : ''}`}
            style={surface}
            onPointerDown={handlePanStart}
            onPointerMove={handlePanMove}
            onPointerUp={() => (panRef.current = null)}
            onPointerCancel={() => (panRef.current = null)}
          >
            <InkLayer
              {...tools}
              surfaceId={boardId}
              pageNumber={1}
              unit={{ width: BOARD_UNIT * scale, height: BOARD_UNIT * scale }}
              size={surface}
              strokeScale={scale}
              digits={7}
              strokes={boardStrokes}
              selectedInkIds={inkSelection?.surfaceId === boardId ? inkSelection.ids : EMPTY_IDS}
              onPlaceNote={() =>
                pushToast(
                  'info',
                  'Note chỉ gắn được trên trang PDF. Dùng công cụ gõ chữ để viết ở khoảng trống.',
                )
              }
              onAskRegion={() => pushToast('info', 'Hãy kéo khung bên trong một trang PDF để hỏi AI.')}
            />
            {docs.map((item, i) => (
              <PdfBlock
                key={item.docId}
                item={item}
                layout={blocks[i]}
                isActive={item === activeDoc}
                currentPage={item === activeDoc ? activePage : 1}
                busy={busy[item.docId]}
                renderedPages={renderedPages}
                renderScale={renderScale}
                tools={tools}
                selection={inkSelection}
                annotationsByPage={annotationsByPage}
                strokesByPage={strokesByPage}
                pageHandlers={pageHandlers}
                onActivate={handleActivate}
                actions={blockActions(item)}
              />
            ))}
          </div>
        </div>

        {docs.length === 0 && boardStrokes.length === 0 && (
          <p className="board-empty-hint">Trang đang trống. Thêm PDF, hoặc chọn bút và viết luôn.</p>
        )}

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
          onOpenAnnotations={() => {
            closeAsk();
            setIsMobileSheetOpen(true);
          }}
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
            onCancel={closeComposer}
          />
        )}
      </section>

      {isAddOpen && (
        <AddPdfModal
          onBoard={new Set(docs.map((d) => d.docId))}
          onAdd={addToBoard}
          onShow={(docId) => {
            setIsAddOpen(false);
            setGoTo({ docId, page: 1, fit: false });
          }}
          onClose={() => setIsAddOpen(false)}
        />
      )}

      {insertTarget?.doc && (
        <NotebookModal
          insertInto={{
            totalPages: insertTarget.doc.total_pages,
            currentPage: insertTarget === activeDoc ? activePage : 1,
            sizeBytes: insertTarget.doc.file_size_bytes,
          }}
          onSubmit={(parts, { after }) => handleInsertPages(parts, after)}
          onClose={() => setInsertInto(null)}
        />
      )}

      {pageToDrop !== null && (
        <ConfirmDialog
          title={`Bỏ trang ${pageToDrop.page}?`}
          confirmLabel="Bỏ trang"
          busyLabel="Đang bỏ trang..."
          onConfirm={handleDropPage}
          onCancel={() => setPageToDrop(null)}
        >
          Trang này có {annotationsByPage.get(pageKey(pageToDrop.docId, pageToDrop.page))?.length ?? 0} mục đánh
          dấu và {strokesByPage.get(pageKey(pageToDrop.docId, pageToDrop.page))?.length ?? 0} nét vẽ, sẽ bị xóa cùng
          trang và không hoàn tác được. Flashcard đã tạo từ trang vẫn được giữ.
        </ConfirmDialog>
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
        {askState && (
          <AskAiPanel
            state={askState}
            onRetry={retryAsk}
            onClose={() => {
              closeAsk();
              setIsMobileSheetOpen(false);
            }}
          />
        )}
        {/* Hidden, not removed: a note being typed in it must not be lost */}
        <div className="sidebar-panel-content" style={askState ? { display: 'none' } : undefined}>
          <AnnotationsSidebar
            annotations={annotations}
            focusedAnnId={focusedAnnId}
            isScanning={isScanning}
            cardCount={activeDoc?.draftCount ?? 0}
            currentPageNumber={activePage}
            totalPages={activeDoc?.doc?.total_pages ?? 1}
            onFocusAnnotation={handleFocusAnnotationFromSidebar}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onCreateQuickNote={activeDoc?.doc ? handleCreateQuickNote : undefined}
            onScanFlagged={handleScanFlagged}
            onClose={() => setIsMobileSheetOpen(false)}
          />
        </div>
      </aside>
    </div>
  );
};

export default BoardPage;
