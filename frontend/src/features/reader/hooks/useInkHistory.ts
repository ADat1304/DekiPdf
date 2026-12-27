import { useCallback, useRef, useState } from 'react';
import type { InkPoint, InkStroke, InkTool } from '../../../types/erd';
import { applyChange, dropSurface, surfaceOf, type InkChange } from '../ink/history';

export interface CreateInkPayload {
  /** The PDF, or the board for its empty space. */
  document_id: string;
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

/** One PDF, or the empty space of the board: what the server has, and whether a save failed. */
interface InkSurface {
  saved: InkStroke[];
  failed: boolean;
}

interface Options {
  onError: (message: string) => void;
  saveChange: (surfaceId: string, removedIds: string[], added: InkStroke[]) => Promise<unknown>;
}

/** UUID v4. crypto.randomUUID is missing on plain-http pages, e.g. an iPad opening a LAN address. */
export function newStrokeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Owns the ink of every open surface: shows edits at once, saves them in order, and undoes them. */
export function useInkHistory({ onError, saveChange }: Options) {
  const [inkStrokes, setInkStrokes] = useState<InkStroke[]>([]);
  const [undoStack, setUndoStack] = useState<InkChange[]>([]);
  const [redoStack, setRedoStack] = useState<InkChange[]>([]);
  const strokesRef = useRef<InkStroke[]>([]);
  const surfacesRef = useRef(new Map<string, InkSurface>());
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);

  const show = useCallback((strokes: InkStroke[]) => {
    strokesRef.current = strokes;
    setInkStrokes(strokes);
  }, []);

  const removeSurface = useCallback(
    (id: string) => {
      surfacesRef.current.delete(id);
      show(strokesRef.current.filter((s) => s.document_id !== id));
      setUndoStack((prev) => dropSurface(prev, id));
      setRedoStack((prev) => dropSurface(prev, id));
    },
    [show],
  );

  /** Show the saved strokes of a surface, in place of any it had. */
  const addSurface = useCallback(
    (id: string, strokes: InkStroke[]) => {
      removeSurface(id);
      surfacesRef.current.set(id, { saved: strokes, failed: false });
      show([...strokesRef.current, ...strokes]);
    },
    [removeSurface, show],
  );

  const applyInkChange = useCallback(
    (change: InkChange) => {
      const id = surfaceOf(change);
      const surface = id && surfacesRef.current.get(id);
      if (!id || !surface) return;
      const edit = applyChange(change);
      show(edit(strokesRef.current));

      pendingRef.current += 1;
      queueRef.current = queueRef.current.then(async () => {
        // Later edits build on the failed one, so they are dropped with it.
        if (surface.failed) return;
        try {
          await saveChange(id, change.removed.map((s) => s.id), change.added);
          surface.saved = edit(surface.saved);
        } catch (err) {
          surface.failed = true;
          onError(
            `Chưa lưu được nét vẽ, đã trở về lần lưu gần nhất. ${err instanceof Error ? err.message : ''}`.trim(),
          );
          if (surfacesRef.current.get(id) === surface) addSurface(id, surface.saved);
        }
      }).finally(() => {
        pendingRef.current -= 1;
      });
    },
    [addSurface, onError, saveChange, show],
  );

  const changeStrokes = useCallback(
    (removed: InkStroke[], added: InkStroke[]) => {
      const current = new Set(strokesRef.current.map((s) => s.id));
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
            created_at: new Date().toISOString(),
          },
        ],
      );
    },
    [changeStrokes],
  );

  const updateStroke = useCallback(
    async (strokeId: string, patch: InkStrokePatch) => {
      const stroke = strokesRef.current.find((s) => s.id === strokeId);
      if (stroke) applyInkChange({ removed: [stroke], added: [{ ...stroke, ...patch }] });
    },
    [applyInkChange],
  );

  /** Wait until every edit so far is on the server; false if one of them could not be saved. */
  const flush = useCallback(async () => {
    const surfaces = [...surfacesRef.current.values()];
    await queueRef.current;
    return surfaces.every((surface) => !surface.failed);
  }, []);

  /** Reverse a change, keeping edits made to the added strokes since then. */
  const revert = useCallback(
    (change: InkChange): InkChange => {
      const current = new Map(strokesRef.current.map((s) => [s.id, s]));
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
    addSurface,
    removeSurface,
    changeStrokes,
    createStroke,
    updateStroke,
    flush,
    /** Some edits are not on the server yet. */
    isSaving: useCallback(() => pendingRef.current > 0, []),
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    undo,
    redo,
  };
}
