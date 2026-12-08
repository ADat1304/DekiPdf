import { useCallback, useEffect, useRef } from 'react';

interface PendingCall<Args extends unknown[]> {
  timer: ReturnType<typeof setTimeout>;
  args: Args;
}

/**
 * Keyed debounced callback: coalesces rapid calls for the same key (e.g. a card ID)
 * and flushes any pending timers on unmount so edits are never silently dropped.
 */
export function useKeyedDebouncedCallback<Args extends unknown[]>(
  callback: (key: string, ...args: Args) => void | Promise<void>,
  delayMs: number,
) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const pendingRef = useRef<Map<string, PendingCall<Args>>>(new Map());

  const cancel = useCallback((key: string) => {
    const entry = pendingRef.current.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      pendingRef.current.delete(key);
    }
  }, []);

  const flush = useCallback((key?: string) => {
    if (key !== undefined) {
      const entry = pendingRef.current.get(key);
      if (entry) {
        clearTimeout(entry.timer);
        pendingRef.current.delete(key);
        void callbackRef.current(key, ...entry.args);
      }
      return;
    }
    for (const [k, entry] of pendingRef.current.entries()) {
      clearTimeout(entry.timer);
      pendingRef.current.delete(k);
      void callbackRef.current(k, ...entry.args);
    }
  }, []);

  const schedule = useCallback(
    (key: string, ...args: Args) => {
      const existing = pendingRef.current.get(key);
      if (existing) {
        clearTimeout(existing.timer);
      }
      const timer = setTimeout(() => {
        pendingRef.current.delete(key);
        void callbackRef.current(key, ...args);
      }, delayMs);
      pendingRef.current.set(key, { timer, args });
    },
    [delayMs],
  );

  useEffect(() => {
    return () => {
      for (const [k, entry] of pendingRef.current.entries()) {
        clearTimeout(entry.timer);
        pendingRef.current.delete(k);
        void callbackRef.current(k, ...entry.args);
      }
    };
  }, []);

  return { schedule, flush, cancel };
}
