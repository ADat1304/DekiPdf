import type {
  AnchorJson,
  AnnotationItem,
  InkPoint,
  InkStroke,
  InkTool,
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

export async function createInkStrokeApi(
  docId: string,
  payload: {
    page_number: number;
    tool: InkTool;
    color: string;
    stroke_width: number;
    opacity: number;
    points_json: InkPoint[];
    text_content?: string | null;
  },
): Promise<InkStroke> {
  const res = await authFetch(`/api/v1/documents/${docId}/ink-strokes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi lưu nét vẽ'));
  return (await res.json()) as InkStroke;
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

export async function deleteInkStrokeApi(strokeId: string): Promise<void> {
  const res = await authFetch(`/api/v1/ink-strokes/${strokeId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa nét vẽ'));
}

export async function clearPageInkStrokesApi(docId: string, pageNumber: number): Promise<void> {
  const res = await authFetch(`/api/v1/documents/${docId}/pages/${pageNumber}/ink-strokes`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseError(res, 'Lỗi xóa nét vẽ của trang'));
}
