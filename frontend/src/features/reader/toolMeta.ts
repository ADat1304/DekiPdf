import type { ActiveDrawTool } from '../../types/erd';

export const TOOL_LABELS: Record<ActiveDrawTool, string> = {
  select: 'Chọn chữ',
  pencil: 'Bút',
  highlighter: 'Dạ quang',
  eraser: 'Tẩy',
  lasso: 'Khoanh',
  rectangle: 'Khung',
  typewriter: 'Gõ chữ',
  note: 'Ghim Note',
  ask: 'Hỏi AI',
};

export const TOOL_ORDER: ActiveDrawTool[] = [
  'select',
  'pencil',
  'highlighter',
  'eraser',
  'lasso',
  'rectangle',
  'typewriter',
  'note',
  'ask',
];

export const TOOL_HINTS: Partial<Record<ActiveDrawTool, string>> = {
  note: 'Nhấn vào bất kỳ vị trí nào trên trang PDF để ghim Note mà không cần bôi đen chữ.',
  typewriter: 'Nhấn vào vị trí bất kỳ trên trang PDF để gõ chữ, hoặc nhấn vào chữ đã viết để sửa.',
  eraser: 'Kéo qua nét vẽ để tẩy phần chạm vào. Khung và chữ đã gõ được xóa cả khối.',
  ask: 'Kéo khung quanh câu hỏi. Ảnh vùng đó được gửi cho AI để giải thích.',
  lasso: 'Vẽ một vòng quanh các nét để chọn. Kéo cụm đã chọn để di chuyển, kéo góc để đổi cỡ.',
};

export const DRAW_COLORS = [
  { label: 'Đen than', hex: '#1c1917' },
  { label: 'Đỏ', hex: '#dc2626' },
  { label: 'Xanh ngọc', hex: '#0f5c52' },
  { label: 'Xanh dương', hex: '#2563eb' },
  { label: 'Vàng cam', hex: '#d97706' },
  { label: 'Tím', hex: '#7c3aed' },
];

export const STROKE_WIDTH_PRESETS = [
  { label: 'Mảnh', value: 1.8 },
  { label: 'Vừa', value: 3.2 },
  { label: 'Dày', value: 5.5 },
];

export const FONT_SIZE_PRESETS = [
  { label: 'Nhỏ', value: 9 },
  { label: 'Vừa', value: 12 },
  { label: 'Lớn', value: 16 },
];

export const ERASER_SIZE_PRESETS = [
  { label: 'Nhỏ', value: 1.8 },
  { label: 'Vừa', value: 3.2 },
  { label: 'Lớn', value: 5.5 },
];

export type ToolSizeKind = 'stroke' | 'eraser' | 'font' | null;

/** Which style controls a tool needs in the dock. */
export function toolOptions(tool: ActiveDrawTool): { color: boolean; size: ToolSizeKind } {
  switch (tool) {
    case 'pencil':
    case 'highlighter':
    case 'rectangle':
      return { color: true, size: 'stroke' };
    case 'typewriter':
      return { color: true, size: 'font' };
    case 'eraser':
      return { color: false, size: 'eraser' };
    default:
      return { color: false, size: null };
  }
}
