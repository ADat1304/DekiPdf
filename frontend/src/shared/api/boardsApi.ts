import type { InkStroke } from '../../types/erd';
import { authFetch, parseError } from './client';

export interface BoardItem {
  id: string;
  document_id: string;
  x: number;
  y: number;
}

export interface Board {
  id: string;
  title: string;
  /** Made by opening a PDF, not by the user. */
  is_auto: boolean;
  items: BoardItem[];
  ink_strokes: InkStroke[];
}

export interface BoardSummary {
  id: string;
  title: string;
  document_count: number;
  has_ink: boolean;
  /** Made by opening a PDF, not by the user. */
  is_auto: boolean;
  last_opened_at: string;
}

async function call<T>(method: string, path: string, fallback: string, body?: unknown): Promise<T> {
  const res = await authFetch(`/api/v1/boards${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await parseError(res, fallback));
  return (await res.json()) as T;
}

export const listBoards = () => call<BoardSummary[]>('GET', '', 'Lỗi tải danh sách trang ghi chú');

export const createBoard = (title: string) =>
  call<Board>('POST', '', 'Lỗi tạo trang ghi chú', { title });

/** The board last opened with this PDF on it, or a new one. */
export const openBoardFor = (documentId: string) =>
  call<Board>('POST', '/open', 'Không mở được tài liệu', { document_id: documentId });

export const fetchBoard = (id: string) => call<Board>('GET', `/${id}`, 'Lỗi tải trang ghi chú');

export const renameBoard = (id: string, title: string) =>
  call<Board>('PATCH', `/${id}`, 'Lỗi đổi tên trang ghi chú', { title });

export const deleteBoard = (id: string) =>
  call<{ deleted: boolean }>('DELETE', `/${id}`, 'Lỗi xóa trang ghi chú');

export const addBoardItem = (id: string, documentId: string, x: number, y: number) =>
  call<BoardItem>('POST', `/${id}/items`, 'Lỗi thêm PDF vào trang', { document_id: documentId, x, y });

export const moveBoardItem = (id: string, itemId: string, x: number, y: number) =>
  call<BoardItem>('PATCH', `/${id}/items/${itemId}`, 'Chưa lưu được vị trí mới', { x, y });

export const removeBoardItem = (id: string, itemId: string) =>
  call<{ deleted: boolean }>('DELETE', `/${id}/items/${itemId}`, 'Lỗi gỡ PDF khỏi trang');

/** Delete and create strokes on the empty space in one transaction. */
export const replaceBoardInk = (id: string, deleteIds: string[], create: InkStroke[]) =>
  call<InkStroke[]>('POST', `/${id}/ink-strokes/replace`, 'Lỗi lưu nét vẽ', {
    delete_ids: deleteIds,
    create,
  });
