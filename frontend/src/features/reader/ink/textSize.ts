/** For typed text when the page has no text to go by. */
export const DEFAULT_FONT_SIZE = 12;
export const MIN_FONT_SIZE = 6;
export const MAX_FONT_SIZE = 48;

export const clampFontSize = (size: number) =>
  Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(size)));

/** The size most letters of a page have, so typed text looks like the text around it. */
export function bodyTextSize(texts: { size: number; length: number }[]): number {
  const letters = new Map<number, number>();
  for (const { size, length } of texts) {
    if (size > 0) letters.set(clampFontSize(size), (letters.get(clampFontSize(size)) ?? 0) + length);
  }
  const [most] = [...letters].sort((a, b) => b[1] - a[1]);
  return most?.[0] ?? DEFAULT_FONT_SIZE;
}
