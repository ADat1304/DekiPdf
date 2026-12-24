import type {
  AnchorJson,
  AnnotationItem,
  InkStroke,
  ItemType,
} from '../../types/erd';
import { authFetch, parseError } from './client';

export async function createAnnotationApi(
  docId: string,
  payload: {
    page_number: number;
    item_type: ItemType;
    selected_text: string | null;
    user_input: string | null;
    context_text: string | null;
    anchor_json: AnchorJson;
    color: string | null;
    is_flagged: boolean;
  },
): Promise<AnnotationItem> {
  const res = await authFetch(`/api/v1/documents/${docId}/annotations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu mục đánh dấu'));
  return (await res.json()) as AnnotationItem;
}

export async function updateAnnotationApi(
  annId: string,
  patch: Partial<Pick<AnnotationItem, 'selected_text' | 'user_input' | 'color' | 'is_flagged'>>,
): Promise<AnnotationItem> {
  const res = await authFetch(`/api/v1/annotations/${annId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật mục đánh dấu'));
  return (await res.json()) as AnnotationItem;
}

export async function deleteAnnotationApi(annId: string): Promise<void> {
  const res = await authFetch(`/api/v1/annotations/${annId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa mục đánh dấu'));
}

/** Delete and create strokes in one transaction: both happen or neither does. */
export async function replaceInkStrokesApi(
  docId: string,
  deleteIds: string[],
  create: InkStroke[],
): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}/ink-strokes/replace`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ delete_ids: deleteIds, create }),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu nét vẽ'));
}

export async function updateInkStrokeApi(
  strokeId: string,
  patch: Partial<Pick<InkStroke, 'color' | 'stroke_width' | 'opacity' | 'points_json' | 'text_content'>>,
): Promise<InkStroke> {
  const res = await authFetch(`/api/v1/ink-strokes/${strokeId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi cập nhật nét vẽ'));
  return (await res.json()) as InkStroke;
}
