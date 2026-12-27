import type { InkStroke } from '../../../types/erd';

/** One undoable edit. All its strokes are on the same surface. */
export interface InkChange {
  removed: InkStroke[];
  added: InkStroke[];
}

export const surfaceOf = ({ removed, added }: InkChange): string | undefined =>
  (removed[0] ?? added[0])?.document_id;

/** The server sends UTC without a suffix. */
const createdMs = (s: InkStroke) =>
  Date.parse(/Z|[+-]\d\d:\d\d$/.test(s.created_at) ? s.created_at : `${s.created_at}Z`);

export const applyChange =
  ({ removed, added }: InkChange) =>
    (strokes: InkStroke[]): InkStroke[] => {
      const removedIds = new Set(removed.map((s) => s.id));
      return [...strokes.filter((s) => !removedIds.has(s.id)), ...added]
        .map((s) => [createdMs(s), s] as const)
        .sort((a, b) => a[0] - b[0])
        .map(([, s]) => s);
    };

export const dropSurface = (changes: InkChange[], surfaceId: string): InkChange[] =>
  changes.filter((change) => surfaceOf(change) !== surfaceId);
