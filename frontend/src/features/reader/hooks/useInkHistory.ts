import { useCallback, useRef, useState } from 'react';
import type { InkPoint, InkStroke, InkTool } from '../../../types/erd';
import { replaceInkStrokesApi, updateInkStrokeApi } from '../../../shared/api';

export interface CreateInkPayload {
  page_number: number;
  tool: InkTool;
  color: string;
  stroke_width: number;
  opacity: number;
  points_json: InkPoint[];
  text_content?: string | null;
}

export type InkStrokePatch = Partial<
  Pick<InkStroke, 'text_content' | 'color' | 'stroke_width' | 'points_json'>
>;

interface InkChange {
  removed: InkStroke[];
  added: InkStroke[];
}

type InkEdit = (strokes: InkStroke[]) => InkStroke[];

/** One opened document: what is on screen, what the server has, and the saves still in flight. */
interface InkSession {
  docId: string;
  strokes: InkStroke[];
  saved: InkStroke[];
  queue: Promise<void>;
  failed: boolean;
}

const newSession = (docId: string, strokes: InkStroke[]): InkSession => ({
  docId,
  strokes,
  saved: strokes,
  queue: Promise.resolve(),
  failed: false,
});

/** UUID v4. crypto.randomUUID is missing on plain-http pages, e.g. an iPad opening a LAN address. */
export function newStrokeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The server sends UTC without a suffix. */
const createdMs = (s: InkStroke) =>
  Date.parse(/Z|[+-]\d\d:\d\d$/.test(s.created_at) ? s.created_at : `${s.created_at}Z`);

const applyChange =
  ({ removed, added }: InkChange): InkEdit =>
    (strokes) => {
      const removedIds = new Set(removed.map((s) => s.id));
      return [...strokes.filter((s) => !removedIds.has(s.id)), ...added].sort(
        (a, b) => createdMs(a) - createdMs(b),
      );
    };

/** Owns the ink of the open document: shows edits at once, saves them in order, and undoes them. */
export function useInkHistory(onError: (message: string) => void) {
  const [inkStrokes, setInkStrokes] = useState<InkStroke[]>([]);
  const [undoStack, setUndoStack] = useState<InkChange[]>([]);
  const [redoStack, setRedoStack] = useState<InkChange[]>([]);
  const sessionRef = useRef<InkSession>(newSession('', []));

  const loadStrokes = useCallback((docId: string, strokes: InkStroke[]) => {
    sessionRef.current = newSession(docId, strokes);
    setInkStrokes(strokes);
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  const commit = useCallback(
    (edit: InkEdit, save: (docId: string) => Promise<unknown>) => {
      const session = sessionRef.current;
      session.strokes = edit(session.strokes);
      setInkStrokes(session.strokes);

      session.queue = session.queue.then(async () => {
        // Later edits build on the failed one, so they are dropped with it.
        if (session.failed) return;
        try {
          await save(session.docId);
          session.saved = edit(session.saved);
        } catch (err) {
          session.failed = true;
          onError(
            `Chưa lưu được nét vẽ, đã trở về lần lưu gần nhất. ${err instanceof Error ? err.message : ''}`.trim(),
          );
          if (sessionRef.current === session) loadStrokes(session.docId, session.saved);
        }
      });
    },
    [loadStrokes, onError],
  );

  const applyInkChange = useCallback(
    (change: InkChange) =>
      commit(applyChange(change), (docId) =>
        replaceInkStrokesApi(docId, change.removed.map((s) => s.id), change.added),
      ),
    [commit],
  );

  const changeStrokes = useCallback(
    (removed: InkStroke[], added: InkStroke[]) => {
      const current = new Set(sessionRef.current.strokes.map((s) => s.id));
      const change = { removed: removed.filter((s) => current.has(s.id)), added };
      if (change.removed.length === 0 && added.length === 0) return;
      applyInkChange(change);
      setUndoStack((prev) => [...prev.slice(-39), change]);
      setRedoStack([]);
    },
    [applyInkChange],
  );

  const createStroke = useCallback(
    async (payload: CreateInkPayload) => {
      changeStrokes(
        [],
        [
          {
            ...payload,
            text_content: payload.text_content ?? null,
            id: newStrokeId(),
            document_id: sessionRef.current.docId,
            created_at: new Date().toISOString(),
          },
        ],
      );
    },
    [changeStrokes],
  );

  const updateStroke = useCallback(
    async (strokeId: string, patch: InkStrokePatch) => {
      commit(
        (strokes) => strokes.map((s) => (s.id === strokeId ? { ...s, ...patch } : s)),
        () => updateInkStrokeApi(strokeId, patch),
      );
    },
    [commit],
  );

  /** Wait until every edit so far is on the server; false if one of them could not be saved. */
  const flush = useCallback(async () => {
    const session = sessionRef.current;
    await session.queue;
    return !session.failed;
  }, []);

  /** Reverse a change, keeping edits made to the added strokes since then. */
  const revert = useCallback(
    (change: InkChange): InkChange => {
      const current = new Map(sessionRef.current.strokes.map((s) => [s.id, s]));
      const inverse = {
        removed: change.added.map((s) => current.get(s.id) ?? s),
        added: change.removed,
      };
      applyInkChange(inverse);
      return inverse;
    },
    [applyInkChange],
  );

  const undo = useCallback(() => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));
    const inverse = revert(last);
    setRedoStack((prev) => [...prev, inverse]);
  }, [revert, undoStack]);

  const redo = useCallback(() => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((prev) => prev.slice(0, -1));
    const inverse = revert(last);
    setUndoStack((prev) => [...prev, inverse]);
  }, [revert, redoStack]);

  return {
    inkStrokes,
    loadStrokes,
    changeStrokes,
    createStroke,
    updateStroke,
    flush,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo,
    redo,
  };
}
