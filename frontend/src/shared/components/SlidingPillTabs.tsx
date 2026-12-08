// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export interface SlidingTabItem<T extends string = string> {
  id: T;
  label: React.ReactNode;
  badge?: React.ReactNode;
  title?: string;
  disabled?: boolean;
}

interface SlidingPillTabsProps<T extends string = string> {
  items: SlidingTabItem<T>[];
  activeId: T | null;
  onChange: (id: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}

export function SlidingPillTabs<T extends string = string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  size = 'md',
  fullWidth = false,
  className = '',
}: SlidingPillTabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasMeasuredRef = useRef(false);

  const activeIndex = activeId === null ? -1 : items.findIndex((item) => item.id === activeId);

  const syncPill = useCallback((animate: boolean) => {
    const pill = pillRef.current;
    if (!pill) return;

    const activeEl = activeIndex >= 0 ? tabRefs.current[activeIndex] : null;
    if (!activeEl) {
      pill.style.opacity = '0';
      return;
    }

    if (!animate) {
      pill.style.transition = 'none';
    }
    pill.style.opacity = '1';
    pill.style.setProperty('--x', `${activeEl.offsetLeft}px`);
    pill.style.setProperty('--w', `${activeEl.offsetWidth}px`);
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = '';
    }
  }, [activeIndex]);

  useLayoutEffect(() => {
    syncPill(hasMeasuredRef.current);
    if (activeIndex >= 0) {
      hasMeasuredRef.current = true;
    }
  }, [activeIndex, items, syncPill]);

  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncPill(false));
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncPill]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (items.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (index + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIdx = (index - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = items.length - 1;
    else return;

    e.preventDefault();
    const target = items[nextIdx];
    if (target && !target.disabled) {
      onChange(target.id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`ux u039-tabs u039-${size} ${fullWidth ? 'u039-full' : ''} ${className}`.trim()}
    >
      <span ref={pillRef} className="u039-pill" aria-hidden="true" />
      {items.map((item, idx) => {
        const isSelected = idx === activeIndex;
        const tabIndex = isSelected || (activeIndex === -1 && idx === 0) ? 0 : -1;
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={tabIndex}
            disabled={item.disabled}
            title={item.title}
            className="u039-tab"
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {item.label}
            {item.badge !== undefined && item.badge !== null && (
              <span className="u039-count">{item.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
