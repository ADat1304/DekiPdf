import { useEffect, useRef, type RefObject } from 'react';
import type { InputGate } from '../ink/inputGate';

interface Options {
  containerRef: RefObject<HTMLDivElement | null>;
  gate: InputGate;
  /** The container is mounted. */
  ready: boolean;
  /** The active tool draws strokes (a pen must then never scroll the page). */
  isDrawing: boolean;
  scale: number;
  minScale: number;
  maxScale: number;
  /** Zoom to `scale` with the content scrolled to `left`, `top`. */
  onZoom: (scale: number, left: number, top: number) => void;
}

interface Pinch {
  /** Fingers moving together scroll, moving apart or together zoom; fixed until they lift. */
  mode: 'undecided' | 'scroll' | 'zoom';
  distance: number;
  x: number;
  y: number;
  left: number;
  top: number;
  scrollLeft: number;
  scrollTop: number;
  scale: number;
}

const DECIDE_PX = 10;

const isStylus = (t: Touch) => (t as Touch & { touchType?: string }).touchType === 'stylus';

/**
 * Two fingers scroll or zoom with every tool, and pen or palm never scroll while drawing.
 * One-finger scrolling outside the drawing tools stays native (see touch-action in settings-and-ink.css).
 */
export function useTouchNavigation(options: Options): void {
  const latest = useRef(options);
  latest.current = options;
  const { containerRef, gate, ready } = options;

  useEffect(() => {
    const container = containerRef.current;
    if (!ready || !container) return;

    let pinch: Pinch | null = null;
    let zoom = 1;
    let mid = { x: 0, y: 0 };

    const clearPreview = () => {
      container.style.transform = '';
      container.style.transformOrigin = '';
    };

    const measure = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]];
      return {
        distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      };
    };

    const startPinch = (e: TouchEvent) => {
      const { distance, x, y } = measure(e);
      const box = container.getBoundingClientRect();
      pinch = {
        mode: 'undecided',
        distance,
        x,
        y,
        left: box.left,
        top: box.top,
        scrollLeft: container.scrollLeft,
        scrollTop: container.scrollTop,
        scale: latest.current.scale,
      };
      zoom = 1;
      mid = { x, y };
    };

    const onTouchStart = (e: TouchEvent) => {
      clearPreview();
      const pen = gate.penDown || [...e.changedTouches].some(isStylus);
      if (pen) {
        const onInk = (e.target as Element | null)?.closest?.('.pdf-ink-input, .pdf-ink-view');
        if (latest.current.isDrawing && onInk && e.cancelable) e.preventDefault();
        return;
      }
      if (e.touches.length !== 2 || [...e.touches].some(isStylus)) return;
      if (e.cancelable) e.preventDefault();
      startPinch(e);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pinch && e.touches.length >= 2) {
        if (e.cancelable) e.preventDefault();
        const { minScale, maxScale } = latest.current;
        const now = measure(e);
        if (pinch.mode === 'undecided') {
          const moved = Math.hypot(now.x - pinch.x, now.y - pinch.y);
          const spread = Math.abs(now.distance - pinch.distance);
          if (Math.max(moved, spread) < DECIDE_PX) return;
          pinch.mode = spread > moved ? 'zoom' : 'scroll';
          // Start from here, so the page does not jump by the distance it took to decide
          pinch.distance = now.distance;
        }
        if (pinch.mode === 'scroll') {
          container.scrollLeft = pinch.scrollLeft + pinch.x - now.x;
          container.scrollTop = pinch.scrollTop + pinch.y - now.y;
          return;
        }
        mid = { x: now.x, y: now.y };
        zoom =
          Math.max(minScale, Math.min(maxScale, (pinch.scale * now.distance) / pinch.distance)) /
          pinch.scale;
        // The page is laid out again once at the end; meanwhile the whole view is scaled as a preview.
        const localX = pinch.x - pinch.left - (container.scrollLeft - pinch.scrollLeft);
        const localY = pinch.y - pinch.top - (container.scrollTop - pinch.scrollTop);
        container.style.transformOrigin = '0 0';
        container.style.transform = `translate(${mid.x - pinch.left - zoom * localX}px, ${mid.y - pinch.top - zoom * localY}px) scale(${zoom})`;
        return;
      }
      if (gate.penDown && latest.current.isDrawing && e.cancelable) e.preventDefault();
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const done = pinch;
      const target = mid;
      pinch = null;
      if (done.mode !== 'zoom') return;

      clearPreview();
      // The point first touched ends up between the fingers
      latest.current.onZoom(
        done.scale * zoom,
        (done.scrollLeft + done.x - done.left) * zoom - (target.x - done.left),
        (done.scrollTop + done.y - done.top) * zoom - (target.y - done.top),
      );
    };

    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd);
    container.addEventListener('touchcancel', onTouchEnd);
    return () => {
      clearPreview();
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [containerRef, gate, ready]);
}
