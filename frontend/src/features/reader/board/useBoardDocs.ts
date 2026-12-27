import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { AnnotationItem, InkStroke, PdfDocument } from '../../../types/erd';
import {
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  updateDocument,
  type BoardItem,
} from '../../../shared/api';
import { loadPageSizes, loadPdfFromBuffer } from '../../../services/pdfService';
import { useDocuments } from '../../../app/providers/DocumentsProvider';
import type { Size } from './layout';

/** One PDF on the board. `pageSizes` stay while it reloads, so nothing on the board moves. */
export interface BoardDoc {
  itemId: string;
  docId: string;
  x: number;
  y: number;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  doc?: PdfDocument;
  pdf?: PDFDocumentProxy;
  pageSizes: Size[];
  textCache: Map<number, string>;
  annotations: AnnotationItem[];
  draftCount: number;
}

type Patch = Partial<BoardDoc> | ((doc: BoardDoc) => Partial<BoardDoc>);

/** Holds the PDFs of a board, loads them one after another and frees them when they leave. */
export function useBoardDocs(onInkLoaded: (docId: string, strokes: InkStroke[]) => void) {
  const { consumePendingPdf, refreshRecentDocs } = useDocuments();
  const [docs, setShownDocs] = useState<BoardDoc[]>([]);
  // Up to date before the next render, for code that places several PDFs in a row
  const docsRef = useRef<BoardDoc[]>([]);
  const setDocs = useCallback((edit: (prev: BoardDoc[]) => BoardDoc[]) => {
    docsRef.current = edit(docsRef.current);
    setShownDocs(docsRef.current);
  }, []);
  // `run` goes up with every load, so a load that was overtaken or removed throws its result away
  const live = useRef(new Map<string, { run: number; pdf?: PDFDocumentProxy }>());
  const queue = useRef<Promise<void>>(Promise.resolve());

  const patchDoc = useCallback((docId: string, patch: Patch) => {
    setDocs((prev) =>
      prev.map((d) =>
        d.docId === docId ? { ...d, ...(typeof patch === 'function' ? patch(d) : patch) } : d,
      ),
    );
  }, [setDocs]);

  /**
   * Load or load again; settles when done, also when it failed (see `status`).
   * `keepInk` swaps only the PDF: its pages stay in use and what was drawn meanwhile is kept.
   */
  const reload = useCallback(
    (docId: string, keepInk = false): Promise<void> => {
      const entry = live.current.get(docId);
      if (!entry) return Promise.resolve();
      entry.run += 1;
      const { run } = entry;
      const isCurrent = () => live.current.get(docId) === entry && entry.run === run;
      if (!keepInk) patchDoc(docId, { status: 'loading', error: undefined });

      queue.current = queue.current.then(async () => {
        if (!isCurrent()) return;
        let loaded = consumePendingPdf(docId);
        if (loaded && run > 1) {
          // Left over from an upload; the file has changed since
          void loaded.pdfDoc.destroy().catch(() => {});
          loaded = null;
        }
        try {
          const ws = await fetchDocumentWorkspace(docId);
          loaded ??= { docId, ...(await loadPdfFromBuffer(await fetchDocumentPdfBuffer(docId))) };
          const pageSizes = await loadPageSizes(loaded.pdfDoc);
          if (!isCurrent()) throw new Error('No longer needed');

          const total_pages = loaded.pdfDoc.numPages;
          if (total_pages !== ws.document.total_pages) {
            void updateDocument(docId, { total_pages })
              .then(() => refreshRecentDocs())
              .catch(() => {});
          }
          void entry.pdf?.destroy().catch(() => {});
          entry.pdf = loaded.pdfDoc;
          if (!keepInk) onInkLoaded(docId, ws.ink_strokes ?? []);
          patchDoc(docId, {
            status: 'ready',
            doc: { ...ws.document, total_pages },
            pdf: loaded.pdfDoc,
            pageSizes,
            textCache: loaded.pageTextCache,
            ...(keepInk ? {} : { annotations: ws.annotations, draftCount: ws.drafts.length }),
          });
        } catch (err) {
          void loaded?.pdfDoc.destroy().catch(() => {});
          if (isCurrent()) {
            patchDoc(docId, {
              status: 'error',
              error: err instanceof Error ? err.message : 'Lỗi không xác định',
            });
          }
        }
      });
      return queue.current;
    },
    [consumePendingPdf, onInkLoaded, patchDoc, refreshRecentDocs],
  );

  const add = useCallback(
    (item: BoardItem) => {
      if (live.current.has(item.document_id)) return Promise.resolve();
      live.current.set(item.document_id, { run: 0 });
      setDocs((prev) => [
        ...prev,
        {
          itemId: item.id,
          docId: item.document_id,
          x: item.x,
          y: item.y,
          status: 'loading',
          pageSizes: [],
          textCache: new Map(),
          annotations: [],
          draftCount: 0,
        },
      ]);
      return reload(item.document_id);
    },
    [reload, setDocs],
  );

  const remove = useCallback((docId: string) => {
    void live.current.get(docId)?.pdf?.destroy().catch(() => {});
    live.current.delete(docId);
    setDocs((prev) => prev.filter((d) => d.docId !== docId));
  }, [setDocs]);

  useEffect(() => {
    const entries = live.current;
    return () => {
      for (const { pdf } of entries.values()) void pdf?.destroy().catch(() => {});
      entries.clear();
    };
  }, []);

  return { docs, docsRef, add, remove, reload, patchDoc };
}
