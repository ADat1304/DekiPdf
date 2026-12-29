// Not :focus-visible: a clicked button starts to match it as soon as any key is pressed
let isTabbing = false;
window.addEventListener('pointerdown', () => (isTabbing = false), true);
window.addEventListener('keydown', (e) => (isTabbing = isTabbing || e.key === 'Tab'), true);

/** True when a page-wide shortcut must leave this key to what the user is on: a field, an open
 *  dialog, or a button reached with Tab. A button clicked with the mouse does not count. */
export function keyBelongsToFocus(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return true;
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return false;
  if (el.closest('input, textarea, select, dialog')) return true;
  return isTabbing && (e.code === 'Space' || e.key === 'Enter') && el.matches('button, a');
}

/** React 18 has no `inert` prop: spread this to take an element out of Tab order and screen readers. */
export const inertIf = (on: boolean): object => (on ? { inert: '' } : {});
