/* Lucian UX/UI Prompt #460 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#460 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eraser,
  Highlighter,
  MousePointer2,
  Pencil,
  SlidersHorizontal,
  Square,
  StickyNote,
  Type,
} from 'lucide-react';
import type { ActiveDrawTool } from '../../../types/erd';
import './lucian-460.css';

type MenuView = 'tools' | 'style';

interface GooeyItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  isActive?: boolean;
  pressed?: boolean;
  badge?: number;
}

const TOOL_RADIUS = 118;
const RING_ANGLES_7 = [-177, -148, -119, -90, -61, -32, -3];
const RING_ANGLES_5 = [-162, -126, -90, -54, -18];

const QUICK_COLORS = [
  { hex: '#1c1917', label: 'Màu: Đen than' },
  { hex: '#dc2626', label: 'Màu: Đỏ' },
  { hex: '#2563eb', label: 'Màu: Xanh dương' },
  { hex: '#d97706', label: 'Màu: Vàng cam' },
];

const STROKE_STEPS = [
  { label: 'Mảnh', value: 1.8, dotPx: 6 },
  { label: 'Vừa', value: 3.2, dotPx: 11 },
  { label: 'Dày', value: 5.5, dotPx: 16 },
];

const FONT_STEPS = [
  { label: 'Nhỏ', value: 13, dotPx: 7 },
  { label: 'Vừa', value: 16, dotPx: 11 },
  { label: 'Lớn', value: 22, dotPx: 16 },
];

const ERASER_STEPS = [
  { label: 'Nhỏ', value: 1.8, dotPx: 6 },
  { label: 'Vừa', value: 3.2, dotPx: 11 },
  { label: 'Lớn', value: 5.5, dotPx: 16 },
];

const TOOL_NAMES: Record<ActiveDrawTool, string> = {
  select: 'Chọn chữ',
  pencil: 'Pencil',
  highlighter: 'Dạ quang',
  eraser: 'Eraser',
  rectangle: 'Rectangle',
  typewriter: 'Typewriter',
  note: 'Ghim Note',
};

function hasColorOptions(tool: ActiveDrawTool): boolean {
  return tool === 'pencil' || tool === 'highlighter' || tool === 'typewriter';
}

function hasStyleRing(tool: ActiveDrawTool): boolean {
  return tool !== 'select' && tool !== 'note';
}

interface GooeyToolPickerProps {
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  typewriterFontSize: number;
  annotationsCount: number;
  hidden?: boolean;
  onSelectTool: (tool: ActiveDrawTool) => void;
  onChangeDrawColor: (color: string) => void;
  onChangeStrokeWidth: (width: number) => void;
  onChangeTypewriterFontSize: (size: number) => void;
  onOpenPanel: (tab: 'annotations' | 'tools') => void;
}

export const GooeyToolPicker: React.FC<GooeyToolPickerProps> = ({
  activeTool,
  drawColor,
  strokeWidth,
  typewriterFontSize,
  annotationsCount,
  hidden = false,
  onSelectTool,
  onChangeDrawColor,
  onChangeStrokeWidth,
  onChangeTypewriterFontSize,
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
  const gooOffTimerRef = useRef<number | null>(null);
  const morphTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [isMorphing, setIsMorphing] = useState(false);
  const [menuView, setMenuView] = useState<MenuView>('tools');
  const [gooActive, setGooActive] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [statusCaption, setStatusCaption] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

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
      if (gooOffTimerRef.current !== null) {
        window.clearTimeout(gooOffTimerRef.current);
      }
      if (morphTimerRef.current !== null) {
        window.clearTimeout(morphTimerRef.current);
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  // Keep closed ring view aligned with activeTool so opening always animates from (0,0)
  useEffect(() => {
    if (!isOpen) {
      setMenuView(hasStyleRing(activeTool) ? 'style' : 'tools');
    } else if (!hasStyleRing(activeTool) && menuView === 'style') {
      setMenuView('tools');
    }
  }, [activeTool, isOpen, menuView]);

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

  const clearGooOffTimer = useCallback(() => {
    if (gooOffTimerRef.current !== null) {
      window.clearTimeout(gooOffTimerRef.current);
      timersRef.current.delete(gooOffTimerRef.current);
      gooOffTimerRef.current = null;
    }
  }, []);

  const clearMorphTimer = useCallback(() => {
    if (morphTimerRef.current !== null) {
      window.clearTimeout(morphTimerRef.current);
      timersRef.current.delete(morphTimerRef.current);
      morphTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const setOpenState = useCallback(
    (nextOpen: boolean, focusFab = false) => {
      setIsOpen((prev) => {
        if (prev === nextOpen) return prev;
        clearMorphTimer();
        setIsMorphing(false);
        setStatusCaption(null);
        if (nextOpen) {
          clearGooOffTimer();
          setGooActive(true);
        } else {
          clearGooOffTimer();
          gooOffTimerRef.current = scheduleTimer(() => {
            gooOffTimerRef.current = null;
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
    [clearGooOffTimer, clearMorphTimer, reducedMotion, scheduleTimer, squishFab],
  );

  const morphToView = useCallback(
    (nextView: MenuView, announcement?: string) => {
      setHoveredIdx(null);
      setStatusCaption(announcement ?? null);
      clearMorphTimer();
      if (reducedMotion) {
        setMenuView(nextView);
        return;
      }
      clearGooOffTimer();
      setGooActive(true);
      setIsMorphing(true);
      squishFab(0.9);
      morphTimerRef.current = scheduleTimer(() => {
        morphTimerRef.current = null;
        setMenuView(nextView);
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = window.requestAnimationFrame(() => {
            rafRef.current = null;
            setIsMorphing(false);
            squishFab(0.86);
          });
        });
      }, 480);
    },
    [clearGooOffTimer, clearMorphTimer, reducedMotion, scheduleTimer, squishFab],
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

  const currentStrokeIdx = useMemo(() => {
    let best = 0;
    let bestDist = Infinity;
    STROKE_STEPS.forEach((s, idx) => {
      const d = Math.abs(strokeWidth - s.value);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return best;
  }, [strokeWidth]);

  const currentFontIdx = useMemo(() => {
    let best = 0;
    let bestDist = Infinity;
    FONT_STEPS.forEach((s, idx) => {
      const d = Math.abs(typewriterFontSize - s.value);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    return best;
  }, [typewriterFontSize]);

  const items: GooeyItem[] = useMemo(() => {
    if (menuView === 'style' && (activeTool === 'eraser' || activeTool === 'rectangle')) {
      const isEraser = activeTool === 'eraser';
      const steps = isEraser ? ERASER_STEPS : STROKE_STEPS;
      return [
        {
          id: 'back-tools',
          label: 'Đổi công cụ khác',
          icon: <ArrowLeft size={19} aria-hidden="true" />,
        },
        ...steps.map((step, idx) => {
          const selected = currentStrokeIdx === idx;
          return {
            id: `size-step:${step.value}`,
            label: isEraser
              ? `Độ dày tẩy: ${step.label} (${step.value.toFixed(1)})`
              : `Độ dày khung: ${step.label} (${step.value.toFixed(1)})`,
            isActive: selected,
            pressed: selected,
            icon: (
              <span className="u460-size-ring" aria-hidden="true">
                <span
                  className="u460-size-dot"
                  style={{ transform: `scale(${step.dotPx / 16})` }}
                />
              </span>
            ),
          };
        }),
        {
          id: 'open-tools',
          label: isEraser ? 'Tùy chỉnh độ dày tẩy' : 'Tùy chỉnh độ dày khung',
          icon: <SlidersHorizontal size={19} aria-hidden="true" />,
        },
      ];
    }

    if (menuView === 'style' && hasColorOptions(activeTool)) {
      const isTypewriter = activeTool === 'typewriter';
      const activeStep = isTypewriter
        ? FONT_STEPS[currentFontIdx]
        : STROKE_STEPS[currentStrokeIdx];

      return [
        {
          id: 'back-tools',
          label: 'Đổi công cụ khác',
          icon: <ArrowLeft size={19} aria-hidden="true" />,
        },
        ...QUICK_COLORS.map((c) => {
          const selected = drawColor.toLowerCase() === c.hex;
          return {
            id: `color:${c.hex}`,
            label: c.label,
            isActive: selected,
            pressed: selected,
            icon: (
              <span
                className="u460-swatch"
                style={{ backgroundColor: c.hex }}
                aria-hidden="true"
              />
            ),
          };
        }),
        {
          id: 'cycle-size',
          label: isTypewriter
            ? `Cỡ chữ: ${activeStep.label} (${typewriterFontSize}px) · Chạm để đổi`
            : `Độ dày nét: ${activeStep.label} (${strokeWidth.toFixed(1)}) · Chạm để đổi`,
          icon: (
            <span className="u460-size-ring" aria-hidden="true">
              <span
                className="u460-size-dot"
                style={{ transform: `scale(${activeStep.dotPx / 16})` }}
              />
            </span>
          ),
        },
        {
          id: 'open-tools',
          label: 'Màu khác & Tùy chỉnh đầy đủ',
          icon: <SlidersHorizontal size={19} aria-hidden="true" />,
        },
      ];
    }

    return [
      {
        id: 'select',
        label: 'Chọn chữ (Highlight / Note)',
        isActive: activeTool === 'select',
        pressed: activeTool === 'select',
        icon: <MousePointer2 size={20} aria-hidden="true" />,
      },
      {
        id: 'pencil',
        label: 'Bút chì (Pencil)',
        isActive: activeTool === 'pencil',
        pressed: activeTool === 'pencil',
        icon: <Pencil size={20} aria-hidden="true" />,
      },
      {
        id: 'highlighter',
        label: 'Bút dạ quang',
        isActive: activeTool === 'highlighter',
        pressed: activeTool === 'highlighter',
        icon: <Highlighter size={20} aria-hidden="true" />,
      },
      {
        id: 'eraser',
        label: 'Cục tẩy (Eraser)',
        isActive: activeTool === 'eraser',
        pressed: activeTool === 'eraser',
        icon: <Eraser size={20} aria-hidden="true" />,
      },
      {
        id: 'rectangle',
        label: 'Khung chữ nhật (Rectangle)',
        isActive: activeTool === 'rectangle',
        pressed: activeTool === 'rectangle',
        icon: <Square size={19} aria-hidden="true" />,
      },
      {
        id: 'typewriter',
        label: 'Gõ chữ (Typewriter)',
        isActive: activeTool === 'typewriter',
        pressed: activeTool === 'typewriter',
        icon: <Type size={20} aria-hidden="true" />,
      },
      {
        id: 'open-annotations',
        label: 'Mục đánh dấu & Quét AI',
        badge: annotationsCount > 0 ? annotationsCount : undefined,
        icon: <StickyNote size={19} aria-hidden="true" />,
      },
    ];
  }, [
    activeTool,
    annotationsCount,
    currentFontIdx,
    currentStrokeIdx,
    drawColor,
    menuView,
    strokeWidth,
    typewriterFontSize,
  ]);

  const positions = useMemo(() => {
    const angles = items.length === 5 ? RING_ANGLES_5 : RING_ANGLES_7;
    return angles.map((angleDeg) => {
      const rad = (angleDeg * Math.PI) / 180;
      return {
        x: `${(Math.cos(rad) * TOOL_RADIUS).toFixed(1)}px`,
        y: `${(Math.sin(rad) * TOOL_RADIUS).toFixed(1)}px`,
      };
    });
  }, [items.length]);

  const pulseBlob = (idx: number) => {
    const blob = blobRefs.current[idx];
    const pos = positions[idx];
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
  };

  const handleItemClick = (idx: number, item: GooeyItem) => {
    if (!isOpen || isMorphing) return;
    const btn = actRefs.current[idx];
    const hadFocus = document.activeElement === btn;

    if (item.id === 'back-tools') {
      setLiveAnnouncement('Quay lại chọn công cụ');
      morphToView('tools', 'Chọn công cụ');
      return;
    }

    if (item.id.startsWith('color:')) {
      const hex = item.id.slice('color:'.length);
      onChangeDrawColor(hex);
      pulseBlob(idx);
      setStatusCaption(item.label);
      setLiveAnnouncement(`Đã chọn ${item.label}`);
      return;
    }

    if (item.id.startsWith('size-step:')) {
      const nextVal = Number(item.id.slice('size-step:'.length));
      if (Number.isFinite(nextVal)) {
        onChangeStrokeWidth(nextVal);
      }
      pulseBlob(idx);
      setStatusCaption(item.label);
      setLiveAnnouncement(`Đã chọn ${item.label}`);
      return;
    }

    if (item.id === 'cycle-size') {
      pulseBlob(idx);
      if (activeTool === 'typewriter') {
        const next = FONT_STEPS[(currentFontIdx + 1) % FONT_STEPS.length];
        onChangeTypewriterFontSize(next.value);
        const msg = `Cỡ chữ: ${next.label} (${next.value}px)`;
        setStatusCaption(msg);
        setLiveAnnouncement(msg);
      } else {
        const next = STROKE_STEPS[(currentStrokeIdx + 1) % STROKE_STEPS.length];
        onChangeStrokeWidth(next.value);
        const msg = `Độ dày nét: ${next.label} (${next.value.toFixed(1)})`;
        setStatusCaption(msg);
        setLiveAnnouncement(msg);
      }
      return;
    }

    if (item.id === 'open-tools') {
      pulseBlob(idx);
      onOpenPanel('tools');
      setLiveAnnouncement('Đã mở bảng công cụ và màu sắc');
      scheduleTimer(() => setOpenState(false, false), reducedMotion ? 0 : 180);
      return;
    }

    if (item.id === 'open-annotations') {
      pulseBlob(idx);
      onOpenPanel('annotations');
      setLiveAnnouncement('Đã mở danh sách mục đánh dấu');
      scheduleTimer(() => setOpenState(false, false), reducedMotion ? 0 : 180);
      return;
    }

    const nextTool = item.id as ActiveDrawTool;
    onSelectTool(nextTool);
    setLiveAnnouncement(`Đã chọn ${item.label}`);

    if (hasStyleRing(nextTool)) {
      morphToView(
        'style',
        nextTool === 'eraser'
          ? `${TOOL_NAMES[nextTool]} · Chọn độ dày tẩy`
          : nextTool === 'rectangle'
            ? `${TOOL_NAMES[nextTool]} · Chọn độ dày khung`
            : `${TOOL_NAMES[nextTool]} · Chọn màu hoặc độ dày`,
      );
      return;
    }

    pulseBlob(idx);
    scheduleTimer(() => {
      setOpenState(false, hadFocus);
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
      const count = items.length;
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

  const activeToolIcon =
    activeTool === 'pencil' ? (
      <Pencil size={22} aria-hidden="true" />
    ) : activeTool === 'highlighter' ? (
      <Highlighter size={22} aria-hidden="true" />
    ) : activeTool === 'rectangle' ? (
      <Square size={21} aria-hidden="true" />
    ) : activeTool === 'typewriter' ? (
      <Type size={22} aria-hidden="true" />
    ) : activeTool === 'eraser' ? (
      <Eraser size={22} aria-hidden="true" />
    ) : null;

  const showClosedToolBadge = !isOpen && activeToolIcon !== null;

  const isExpanded = isOpen && !isMorphing;
  const captionText =
    hoveredIdx !== null && items[hoveredIdx]
      ? items[hoveredIdx].label
      : statusCaption
        ? statusCaption
        : menuView === 'style'
          ? activeTool === 'eraser'
            ? `${TOOL_NAMES[activeTool]} · Chọn độ dày tẩy`
            : activeTool === 'rectangle'
              ? `${TOOL_NAMES[activeTool]} · Chọn độ dày khung`
              : `${TOOL_NAMES[activeTool]} · Chọn màu & kích thước`
          : 'Chọn công cụ hoặc mở bảng';

  return (
    <div className={`u460-floating ${hidden ? 'is-hidden' : ''}`} aria-hidden={hidden || undefined}>
      <div
        ref={rootRef}
        className={`ux u460 ${isOpen ? 'is-open' : ''} ${isExpanded ? 'is-expanded' : ''}`}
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
              {items.map((_, i) => (
                <i
                  key={i}
                  ref={(el) => {
                    blobRefs.current[i] = el;
                  }}
                  className={`u460-bb ${isExpanded && hoveredIdx === i ? 'is-hov' : ''}`}
                  style={
                    {
                      '--u460-i': i,
                      '--u460-tx': isExpanded ? positions[i].x : '0px',
                      '--u460-ty': isExpanded ? positions[i].y : '0px',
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
            className={`u460-fab ${showClosedToolBadge ? 'has-tool-badge' : ''}`}
            aria-label={
              isOpen
                ? 'Đóng menu công cụ'
                : activeTool === 'eraser'
                  ? 'Tùy chỉnh độ dày cục tẩy'
                  : activeTool === 'rectangle'
                    ? 'Tùy chỉnh độ dày khung chữ nhật'
                    : hasColorOptions(activeTool)
                      ? `Tùy chỉnh ${TOOL_NAMES[activeTool]} (màu, kích thước)`
                      : 'Mở menu công cụ nhanh'
            }
            aria-expanded={isOpen}
            aria-controls={groupId}
            tabIndex={hidden ? -1 : 0}
            onClick={() => setOpenState(!isOpen)}
          >
            <svg className="u460-plus" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {activeToolIcon && (
              <span className="u460-fab-tool" aria-hidden="true">
                {activeToolIcon}
                {hasColorOptions(activeTool) && (
                  <span
                    className="u460-fab-color-dot"
                    style={{ backgroundColor: drawColor }}
                  />
                )}
              </span>
            )}
          </button>

          <div
            id={groupId}
            className="u460-ic"
            role="group"
            aria-label={
              menuView === 'style'
                ? `Tùy chỉnh màu và kích thước cho ${TOOL_NAMES[activeTool]}`
                : 'Menu công cụ PDF nhanh'
            }
          >
            {items.map((item, i) => (
              <button
                key={i}
                ref={(el) => {
                  actRefs.current[i] = el;
                }}
                type="button"
                className={`u460-a ${item.isActive ? 'is-active' : ''}`}
                style={
                  {
                    '--u460-i': i,
                    '--u460-tx': isExpanded ? positions[i].x : '0px',
                    '--u460-ty': isExpanded ? positions[i].y : '0px',
                  } as React.CSSProperties
                }
                title={item.label}
                aria-label={item.label}
                aria-pressed={item.pressed}
                tabIndex={isExpanded && !hidden ? 0 : -1}
                onPointerEnter={() => isExpanded && setHoveredIdx(i)}
                onPointerLeave={() => setHoveredIdx((prev) => (prev === i ? null : prev))}
                onFocus={() => isExpanded && setHoveredIdx(i)}
                onBlur={() => setHoveredIdx((prev) => (prev === i ? null : prev))}
                onClick={() => handleItemClick(i, item)}
              >
                {item.icon}
                {item.badge !== undefined && <span className="u460-badge">{item.badge}</span>}
              </button>
            ))}
          </div>
        </div>

        <span className="u460-live" role="status" aria-live="polite">
          {liveAnnouncement}
        </span>
      </div>
    </div>
  );
};
