export type ShortcutActionId =
  | 'toolSelect'
  | 'toolPencil'
  | 'toolHighlighter'
  | 'toolEraser'
  | 'toolLasso'
  | 'toolRectangle'
  | 'toolTypewriter'
  | 'zoomIn'
  | 'zoomOut'
  | 'fitWidth'
  | 'prevPage'
  | 'nextPage'
  | 'addPageNote'
  | 'undo'
  | 'redo'
  | 'toggleSidebarTab';

export type KeyboardShortcutsMap = Record<ShortcutActionId, string>;

export interface ShortcutDefinition {
  id: ShortcutActionId;
  label: string;
  group: 'tools' | 'navigation' | 'actions';
  defaultKey: string;
}

export const SHORTCUT_GROUPS: Array<{ id: 'tools' | 'navigation' | 'actions'; title: string }> = [
  { id: 'tools', title: 'Công cụ PDF' },
  { id: 'navigation', title: 'Điều hướng & Thu phóng' },
  { id: 'actions', title: 'Thao tác nhanh' },
];

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  { id: 'toolSelect', label: 'Chọn chữ (Highlight / Note)', group: 'tools', defaultKey: 'v' },
  { id: 'toolPencil', label: 'Bút chì (Pencil)', group: 'tools', defaultKey: 'p' },
  { id: 'toolHighlighter', label: 'Bút dạ quang', group: 'tools', defaultKey: 'h' },
  { id: 'toolEraser', label: 'Cục tẩy (Eraser)', group: 'tools', defaultKey: 'e' },
  { id: 'toolLasso', label: 'Khoanh vùng (Lasso)', group: 'tools', defaultKey: 'l' },
  { id: 'toolRectangle', label: 'Khung chữ nhật (Rectangle)', group: 'tools', defaultKey: 'r' },
  { id: 'toolTypewriter', label: 'Gõ chữ (Typewriter)', group: 'tools', defaultKey: 't' },

  { id: 'zoomIn', label: 'Phóng to PDF', group: 'navigation', defaultKey: '=' },
  { id: 'zoomOut', label: 'Thu nhỏ PDF', group: 'navigation', defaultKey: '-' },
  { id: 'fitWidth', label: 'Vừa chiều rộng màn hình', group: 'navigation', defaultKey: '0' },
  { id: 'prevPage', label: 'Trang trước', group: 'navigation', defaultKey: '[' },
  { id: 'nextPage', label: 'Trang sau', group: 'navigation', defaultKey: ']' },

  { id: 'addPageNote', label: 'Thêm Note trang', group: 'actions', defaultKey: 'n' },
  { id: 'undo', label: 'Hoàn tác nét vẽ', group: 'actions', defaultKey: 'ctrl+z' },
  { id: 'redo', label: 'Làm lại nét vẽ', group: 'actions', defaultKey: 'ctrl+y' },
  { id: 'toggleSidebarTab', label: 'Mở / đóng Mục đánh dấu (tablet / điện thoại)', group: 'actions', defaultKey: '\\' },
];

export const DEFAULT_KEYBOARD_SHORTCUTS: KeyboardShortcutsMap = SHORTCUT_DEFINITIONS.reduce(
  (acc, item) => {
    acc[item.id] = item.defaultKey;
    return acc;
  },
  {} as KeyboardShortcutsMap,
);

const MODIFIER_ONLY_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'CapsLock']);

const KEY_DISPLAY_MAP: Record<string, string> = {
  space: 'Space',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Del',
  escape: 'Esc',
  '=': '+',
};

function normalizeBaseKey(rawKey: string): string {
  if (rawKey === ' ') return 'space';
  return rawKey.toLowerCase();
}

/**
 * Convert a KeyboardEvent into a canonical shortcut string (e.g. "p", "ctrl+z", "alt+1").
 * Returns null for modifier-only presses.
 */
export function eventToShortcutCombo(e: KeyboardEvent): string | null {
  if (MODIFIER_ONLY_KEYS.has(e.key)) return null;
  const baseKey = normalizeBaseKey(e.key);
  if (!baseKey) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('ctrl');
  if (e.altKey) parts.push('alt');

  // Include shift for letters, digits, arrows, space, function keys; skip for shifted punctuation like '+' or '?'
  const isPrintableSymbol = baseKey.length === 1 && !/[a-z0-9]/.test(baseKey);
  if (e.shiftKey && !isPrintableSymbol) {
    parts.push('shift');
  }

  parts.push(baseKey);
  return parts.join('+');
}

export function matchesShortcut(e: KeyboardEvent, binding: string | undefined): boolean {
  if (!binding) return false;
  const pressed = eventToShortcutCombo(e);
  if (!pressed) return false;
  if (pressed === binding) return true;
  // Treat '=' and '+' equivalently for zoom convenience
  if (binding === '=' && pressed === '+') return true;
  if (binding === '+' && pressed === '=') return true;
  return false;
}

export function formatShortcutLabel(binding: string | undefined): string {
  if (!binding) return 'Chưa gán';
  return binding
    .split('+')
    .map((part) => {
      if (part === 'ctrl') return 'Ctrl';
      if (part === 'alt') return 'Alt';
      if (part === 'shift') return 'Shift';
      if (KEY_DISPLAY_MAP[part]) return KEY_DISPLAY_MAP[part];
      return part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1);
    })
    .join(' + ');
}

export function mergeWithDefaultShortcuts(
  saved: Partial<Record<string, unknown>> | null | undefined,
): KeyboardShortcutsMap {
  const result: KeyboardShortcutsMap = { ...DEFAULT_KEYBOARD_SHORTCUTS };
  if (!saved || typeof saved !== 'object') return result;
  for (const def of SHORTCUT_DEFINITIONS) {
    const val = saved[def.id];
    if (typeof val === 'string') {
      result[def.id] = val.trim().toLowerCase();
    }
  }
  return result;
}
