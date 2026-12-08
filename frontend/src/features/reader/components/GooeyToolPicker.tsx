/* Lucian UX/UI Prompt #460 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#460 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Eraser,
  Highlighter,
  MousePointer2,
  Pencil,
  SlidersHorizontal,
  StickyNote,
  Type,
} from 'lucide-react';
import type { ActiveDrawTool } from '../../../types/erd';
import './lucian-460.css';

type GooeyActionId =
  | 'select'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'typewriter'
  | 'open-tools'
  | 'open-annotations';

interface GooeyAction {
  id: GooeyActionId;
  label: string;
  angleDeg: number;
  icon: React.ReactNode;
}

const TOOL_RADIUS = 118;

const GOOEY_ACTIONS: GooeyAction[] = [
  {
    id: 'select',
    label: 'Chọn chữ (Highlight / Note)',
    angleDeg: -177,
    icon: <MousePointer2 size={20} aria-hidden="true" />,
  },
  {
    id: 'pencil',
    label: 'Bút chì (Pencil)',
    angleDeg: -148,
    icon: <Pencil size={20} aria-hidden="true" />,
  },
  {
    id: 'highlighter',
    label: 'Bút dạ quang',
    angleDeg: -119,
    icon: <Highlighter size={20} aria-hidden="true" />,
  },
  {
    id: 'eraser',
    label: 'Cục tẩy (Eraser)',
    angleDeg: -90,
    icon: <Eraser size={20} aria-hidden="true" />,
  },
  {
    id: 'typewriter',
    label: 'Gõ chữ (Typewriter)',
    angleDeg: -61,
    icon: <Type size={20} aria-hidden="true" />,
  },
  {
    id: 'open-tools',
    label: 'Tùy chỉnh & Màu sắc',
    angleDeg: -32,
    icon: <SlidersHorizontal size={19} aria-hidden="true" />,
  },
  {
    id: 'open-annotations',
    label: 'Mục đánh dấu & Quét AI',
    angleDeg: -3,
    icon: <StickyNote size={19} aria-hidden="true" />,
  },
];

interface GooeyToolPickerProps {
  activeTool: ActiveDrawTool;
  annotationsCount: number;
  hidden?: boolean;
  onSelectTool: (tool: ActiveDrawTool) => void;
  onOpenPanel: (tab: 'annotations' | 'tools') => void;
}

export const GooeyToolPicker: React.FC<GooeyToolPickerProps> = ({
  activeTool,
  annotationsCount,
  hidden = false,
  onSelectTool,
  onOpenPanel,
}) => {
  const reactId = useId();
  const uid = useMemo(() => `u460-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [reactId]);
  const filterId = `${uid}-g`;
  const groupId = `${uid}-m`;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const fabBlobRef = useRef<HTMLElement | null>(null);
  const blobRefs = useRef<Array<HTMLElement | null>>([]);
  const actRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const timersRef = useRef<Set<number>>(new Set());

  const [isOpen, setIsOpen] = useState(false);
  const [gooActive, setGooActive] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const positions = useMemo(
    () =>
      GOOEY_ACTIONS.map((opt) => {
        const rad = (opt.angleDeg * Math.PI) / 180;
        return {
          x: `${(Math.cos(rad) * TOOL_RADIUS).toFixed(1)}px`,
          y: `${(Math.sin(rad) * TOOL_RADIUS).toFixed(1)}px`,
        };
      }),
    [],
  );

  // Track prefers-reduced-motion dynamically and clean up all timers on unmount
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    const timers = timersRef.current;
    return () => {
      mq.removeEventListener('change', onChange);
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const squishFab = useCallback(
    (scaleDip: number) => {
      const fabBlob = fabBlobRef.current;
      if (reducedMotion || !fabBlob || typeof fabBlob.animate !== 'function') return;
      fabBlob.animate(
        [
          { transform: 'scale(1)' },
          { transform: `scale(${scaleDip})`, offset: 0.3 },
          { transform: 'scale(1.06)', offset: 0.65 },
          { transform: 'scale(1)' },
        ],
        { duration: 560, easing: 'ease-out' },
      );
    },
    [reducedMotion],
  );

  const setOpenState = useCallback(
    (nextOpen: boolean, focusFab = false) => {
      setIsOpen((prev) => {
        if (prev === nextOpen) return prev;
        if (nextOpen) {
          setGooActive(true);
        } else {
          scheduleTimer(() => {
            setGooActive(false);
          }, reducedMotion ? 0 : 900);
        }
        setHoveredIdx(null);
        squishFab(nextOpen ? 0.86 : 0.9);
        if (!nextOpen && focusFab) {
          fabRef.current?.focus({ preventScroll: true });
        }
        return nextOpen;
      });
    },
    [reducedMotion, scheduleTimer, squishFab],
  );

  // Close the floating menu if hidden (e.g. sheet opened)
  useEffect(() => {
    if (hidden && isOpen) {
      setOpenState(false);
    }
  }, [hidden, isOpen, setOpenState]);

  // Close when tapping anywhere outside the menu (e.g. on the PDF canvas)
  useEffect(() => {
    if (!isOpen) return;
    const onOutsidePointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const target = e.target as Node | null;
      if (target && !root.contains(target)) {
        setOpenState(false);
      }
    };
    document.addEventListener('pointerdown', onOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', onOutsidePointerDown);
  }, [isOpen, setOpenState]);

  const handleActionClick = (idx: number, action: GooeyAction) => {
    if (!isOpen) return;
    const btn = actRefs.current[idx];
    const blob = blobRefs.current[idx];
    const hadFocus = document.activeElement === btn;
    const pos = positions[idx];

    if (action.id === 'open-tools') {
      onOpenPanel('tools');
      setLiveAnnouncement('Đã mở bảng công cụ và màu sắc');
    } else if (action.id === 'open-annotations') {
      onOpenPanel('annotations');
      setLiveAnnouncement('Đã mở danh sách mục đánh dấu');
    } else {
      onSelectTool(action.id);
      setLiveAnnouncement(`Đã chọn ${action.label}`);
    }

    if (!reducedMotion && blob && typeof blob.animate === 'function') {
      blob.animate(
        [
          { transform: `translate(${pos.x},${pos.y}) scale(1.1)` },
          { transform: `translate(${pos.x},${pos.y}) scale(1.28)` },
          { transform: `translate(${pos.x},${pos.y}) scale(1)` },
        ],
        { duration: 260, easing: 'ease-out' },
      );
    }

    scheduleTimer(() => {
      setOpenState(false, hadFocus && !action.id.startsWith('open-'));
    }, reducedMotion ? 0 : 180);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpenState(false, true);
      return;
    }
    if (/^Arrow(Left|Up|Right|Down)$/.test(e.key)) {
      e.preventDefault();
      const count = GOOEY_ACTIONS.length;
      const currentIdx = actRefs.current.findIndex((el) => el === document.activeElement);
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx =
        currentIdx < 0 ? (dir > 0 ? 0 : count - 1) : (currentIdx + dir + count) % count;
      actRefs.current[nextIdx]?.focus({ preventScroll: true });
    }
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    if (isOpen && e.relatedTarget && root && !root.contains(e.relatedTarget as Node)) {
      setOpenState(false);
    }
  };

  const captionText =
    hoveredIdx !== null ? GOOEY_ACTIONS[hoveredIdx].label : 'Chọn công cụ hoặc mở bảng';

  return (
    <div className={`u460-floating ${hidden ? 'is-hidden' : ''}`} aria-hidden={hidden || undefined}>
      <div
        ref={rootRef}
        className={`ux u460 ${isOpen ? 'is-open' : ''}`}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      >
        <div className="u460-float-caption" aria-hidden="true">
          {captionText}
        </div>

        <svg className="u460-defs" aria-hidden="true" focusable="false">
          <filter
            id={filterId}
            className="u460-f"
            x="-30%"
            y="-30%"
            width="160%"
            height="160%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="b" />
            <feColorMatrix
              in="b"
              type="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11"
              result="g"
            />
            <feComposite in="SourceGraphic" in2="g" operator="atop" />
          </filter>
        </svg>

        <div className="u460-st">
          <div className="u460-sh" aria-hidden="true">
            <div
              className="u460-goo"
              style={gooActive ? { filter: `url(#${filterId})` } : undefined}
            >
              {GOOEY_ACTIONS.map((action, i) => (
                <i
                  key={action.id}
                  ref={(el) => {
                    blobRefs.current[i] = el;
                  }}
                  className={`u460-bb ${isOpen && hoveredIdx === i ? 'is-hov' : ''}`}
                  style={
                    {
                      '--u460-i': i,
                      '--u460-tx': isOpen ? positions[i].x : '0px',
                      '--u460-ty': isOpen ? positions[i].y : '0px',
                    } as React.CSSProperties
                  }
                />
              ))}
              <i ref={fabBlobRef} className="u460-bb is-fab" />
            </div>
          </div>

          <button
            ref={fabRef}
            type="button"
            className="u460-fab"
            aria-label={isOpen ? 'Đóng menu công cụ' : 'Mở menu công cụ nhanh'}
            aria-expanded={isOpen}
            aria-controls={groupId}
            tabIndex={hidden ? -1 : 0}
            onClick={() => setOpenState(!isOpen)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>

          <div id={groupId} className="u460-ic" role="group" aria-label="Menu công cụ PDF nhanh">
            {GOOEY_ACTIONS.map((action, i) => {
              const isSelectedTool = action.id === activeTool;
              return (
                <button
                  key={action.id}
                  ref={(el) => {
                    actRefs.current[i] = el;
                  }}
                  type="button"
                  className={`u460-a ${isSelectedTool ? 'is-active' : ''}`}
                  style={
                    {
                      '--u460-i': i,
                      '--u460-tx': isOpen ? positions[i].x : '0px',
                      '--u460-ty': isOpen ? positions[i].y : '0px',
                    } as React.CSSProperties
                  }
                  title={action.label}
                  aria-label={action.label}
                  aria-pressed={action.id.startsWith('open-') ? undefined : isSelectedTool}
                  tabIndex={isOpen && !hidden ? 0 : -1}
                  onPointerEnter={() => isOpen && setHoveredIdx(i)}
                  onPointerLeave={() => setHoveredIdx((prev) => (prev === i ? null : prev))}
                  onFocus={() => isOpen && setHoveredIdx(i)}
                  onBlur={() => setHoveredIdx((prev) => (prev === i ? null : prev))}
                  onClick={() => handleActionClick(i, action)}
                >
                  {action.icon}
                  {action.id === 'open-annotations' && annotationsCount > 0 && (
                    <span className="u460-badge">{annotationsCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <span className="u460-live" role="status" aria-live="polite">
          {liveAnnouncement}
        </span>
      </div>
    </div>
  );
};
