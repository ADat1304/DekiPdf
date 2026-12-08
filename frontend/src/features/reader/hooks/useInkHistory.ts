import { useCallback, useEffect, useState } from 'react';
import type { InkPoint, InkStroke, InkTool } from '../../../types/erd';

type InkHistoryEntry =
  | { kind: 'create'; stroke: InkStroke }
  | { kind: 'delete'; stroke: InkStroke };

export interface CreateInkPayload {
  page_number: number;
  tool: InkTool;
  color: string;
  stroke_width: number;
  opacity: number;
  points_json: InkPoint[];
  text_content?: string | null;
}

interface UseInkHistoryOptions {
  docId: string;
  onCreateStroke: (payload: CreateInkPayload) => Promise<InkStroke | null>;
  onDeleteStroke: (strokeId: string) => Promise<void>;
}

export function useInkHistory({ docId, onCreateStroke, onDeleteStroke }: UseInkHistoryOptions) {
  const [undoStack, setUndoStack] = useState<InkHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<InkHistoryEntry[]>([]);

  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, [docId]);

  const createStrokeTracked = useCallback(
    async (payload: CreateInkPayload) => {
      const created = await onCreateStroke(payload);
      if (created) {
        setUndoStack((prev) => [...prev.slice(-39), { kind: 'create', stroke: created }]);
        setRedoStack([]);
      }
    },
    [onCreateStroke],
  );

  const deleteStrokeTracked = useCallback(
    async (stroke: InkStroke) => {
      await onDeleteStroke(stroke.id);
      setUndoStack((prev) => [...prev.slice(-39), { kind: 'delete', stroke }]);
      setRedoStack([]);
    },
    [onDeleteStroke],
  );

  const undo = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((prev) => prev.slice(0, -1));

    if (last.kind === 'create') {
      await onDeleteStroke(last.stroke.id);
      setRedoStack((prev) => [...prev, last]);
    } else {
      const recreated = await onCreateStroke({
        page_number: last.stroke.page_number,
        tool: last.stroke.tool,
        color: last.stroke.color,
        stroke_width: last.stroke.stroke_width,
        opacity: last.stroke.opacity,
        points_json: last.stroke.points_json,
        text_content: last.stroke.text_content,
      });
      if (recreated) {
        setRedoStack((prev) => [...prev, { kind: 'delete', stroke: recreated }]);
      }
    }
  }, [onCreateStroke, onDeleteStroke, undoStack]);

  const redo = useCallback(async () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((prev) => prev.slice(0, -1));

    if (last.kind === 'create') {
      const recreated = await onCreateStroke({
        page_number: last.stroke.page_number,
        tool: last.stroke.tool,
        color: last.stroke.color,
        stroke_width: last.stroke.stroke_width,
        opacity: last.stroke.opacity,
        points_json: last.stroke.points_json,
        text_content: last.stroke.text_content,
      });
      if (recreated) {
        setUndoStack((prev) => [...prev, { kind: 'create', stroke: recreated }]);
      }
    } else {
      await onDeleteStroke(last.stroke.id);
      setUndoStack((prev) => [...prev, last]);
    }
  }, [onCreateStroke, onDeleteStroke, redoStack]);

  return {
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    createStrokeTracked,
    deleteStrokeTracked,
    undo,
    redo,
  };
}
