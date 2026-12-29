import React, { useEffect, useRef, useState } from 'react';
import {
  Eraser,
  Highlighter,
  LassoSelect,
  ListChecks,
  MousePointer2,
  Pencil,
  Redo2,
  Sparkles,
  Square,
  StickyNote,
  Type,
  Undo2,
} from 'lucide-react';
import type { ActiveDrawTool } from '../../../types/erd';
import {
  formatShortcutLabel,
  type KeyboardShortcutsMap,
  type ShortcutActionId,
} from '../../../shared/constants/shortcuts';
import { CustomColorPicker } from './CustomColorPicker';
import {
  DRAW_COLORS,
  ERASER_SIZE_PRESETS,
  FONT_SIZE_PRESETS,
  STROKE_WIDTH_PRESETS,
  TOOL_HINTS,
  TOOL_LABELS,
  TOOL_ORDER,
  toolOptions,
} from '../toolMeta';
import { DEFAULT_FONT_SIZE, MIN_FONT_SIZE } from '../ink/textSize';

const TOOL_ICONS: Record<ActiveDrawTool, React.ReactNode> = {
  select: <MousePointer2 size={17} />,
  pencil: <Pencil size={17} />,
  highlighter: <Highlighter size={17} />,
  eraser: <Eraser size={17} />,
  lasso: <LassoSelect size={17} />,
  rectangle: <Square size={17} />,
  typewriter: <Type size={17} />,
  note: <StickyNote size={17} />,
  ask: <Sparkles size={17} />,
};

const TOOL_SHORTCUT_IDS: Partial<Record<ActiveDrawTool, ShortcutActionId>> = {
  select: 'toolSelect',
  pencil: 'toolPencil',
  highlighter: 'toolHighlighter',
  eraser: 'toolEraser',
  lasso: 'toolLasso',
  rectangle: 'toolRectangle',
  typewriter: 'toolTypewriter',
};

type PopoverView = 'color' | 'size' | null;

interface ReaderToolDockProps {
  activeTool: ActiveDrawTool;
  drawColor: string;
  strokeWidth: number;
  /** Null: as large as the text of the page. */
  typewriterFontSize: number | null;
  shortcuts?: KeyboardShortcutsMap;
  canUndo: boolean;
  canRedo: boolean;
  annotationsCount: number;
  dimmed: boolean;
  hidden: boolean;
  onSelectTool: (tool: ActiveDrawTool) => void;
  onChangeDrawColor: (hex: string) => void;
  onChangeStrokeWidth: (w: number) => void;
  onChangeTypewriterFontSize: (size: number | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenAnnotations: () => void;
}

const withShortcut = (label: string, key?: string) =>
  key ? `${label} (${formatShortcutLabel(key)})` : label;

export const ReaderToolDock: React.FC<ReaderToolDockProps> = ({
  activeTool,
  drawColor,
  strokeWidth,
  typewriterFontSize,
  shortcuts,
  canUndo,
  canRedo,
  annotationsCount,
  dimmed,
  hidden,
  onSelectTool,
  onChangeDrawColor,
  onChangeStrokeWidth,
  onChangeTypewriterFontSize,
  onUndo,
  onRedo,
  onOpenAnnotations,
}) => {
  const [popover, setPopover] = useState<PopoverView>(null);
  const [isCustomColorOpen, setIsCustomColorOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const options = toolOptions(activeTool);

  // Close the popover when the new tool has no such option
  useEffect(() => {
    if ((popover === 'color' && !options.color) || (popover === 'size' && !options.size)) {
      setPopover(null);
    }
  }, [popover, options.color, options.size]);

  useEffect(() => {
    if (!popover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPopover(null);
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPopover(null);
    };
    window.addEventListener('keydown', onKey, true);
    // capture phase: PdfPageCanvas stops propagation on note/typewriter taps
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, [popover]);

  // The tool strip scrolls on narrow screens; keep the active tool in view
  useEffect(() => {
    rootRef.current
      ?.querySelector<HTMLElement>('.dock-tools .dock-btn.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTool]);

  const togglePopover = (view: Exclude<PopoverView, null>) => {
    setIsCustomColorOpen(false);
    setPopover((prev) => (prev === view ? null : view));
  };

  const sizeValue = options.size === 'font' ? typewriterFontSize : strokeWidth;
  const sizePresets =
    options.size === 'font'
      ? FONT_SIZE_PRESETS
      : options.size === 'eraser'
        ? ERASER_SIZE_PRESETS
        : STROKE_WIDTH_PRESETS;
  const sizeLabel =
    options.size === 'font' ? 'Cỡ chữ' : options.size === 'eraser' ? 'Độ dày tẩy' : 'Độ dày nét';
  const changeSize = options.size === 'font' ? onChangeTypewriterFontSize : onChangeStrokeWidth;
  const hint = TOOL_HINTS[activeTool];

  return (
    <div
      ref={rootRef}
      className={`reader-tool-dock-wrap ${dimmed && !popover ? 'is-dimmed' : ''} ${hidden ? 'is-hidden' : ''}`}
    >
      {popover && (
        <div className="dock-popover" role="dialog" aria-label={popover === 'color' ? 'Màu sắc' : sizeLabel}>
          {popover === 'color' ? (
            <>
              <div className="dock-popover-title">Màu sắc</div>
              <div className="dock-color-row">
                {DRAW_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    className={`dock-swatch ${drawColor.toLowerCase() === c.hex ? 'active' : ''}`}
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                    aria-label={c.label}
                    aria-pressed={drawColor.toLowerCase() === c.hex}
                    onClick={() => onChangeDrawColor(c.hex)}
                  />
                ))}
                <button
                  type="button"
                  className={`dock-swatch-custom ${isCustomColorOpen ? 'active' : ''}`}
                  aria-expanded={isCustomColorOpen}
                  onClick={() => setIsCustomColorOpen((v) => !v)}
                >
                  Khác
                </button>
              </div>
              {isCustomColorOpen && (
                <CustomColorPicker
                  value={drawColor}
                  onChange={onChangeDrawColor}
                  onClose={() => setIsCustomColorOpen(false)}
                />
              )}
            </>
          ) : (
            <>
              <div className="dock-popover-title">
                {sizeLabel}
                <span className="dock-popover-value">
                  {options.size === 'font' ? (typewriterFontSize ?? 'Theo trang') : strokeWidth.toFixed(1)}
                </span>
              </div>
              <div className="dock-preset-row">
                {options.size === 'font' && (
                  <button
                    type="button"
                    className={`pill-btn ${typewriterFontSize === null ? 'active' : ''}`}
                    title="Bằng cỡ chữ của trang PDF"
                    onClick={() => onChangeTypewriterFontSize(null)}
                  >
                    Theo trang
                  </button>
                )}
                {sizePresets.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={`pill-btn ${sizeValue !== null && Math.abs(sizeValue - p.value) < 0.2 ? 'active' : ''}`}
                    onClick={() => changeSize(p.value)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <input
                type="range"
                className="dock-range"
                min={options.size === 'font' ? MIN_FONT_SIZE : 1}
                max={options.size === 'font' ? 32 : 10}
                step={options.size === 'font' ? 1 : 0.5}
                value={sizeValue ?? DEFAULT_FONT_SIZE}
                aria-label={sizeLabel}
                onChange={(e) => changeSize(Number(e.target.value))}
              />
            </>
          )}
        </div>
      )}

      {hint && !popover && (
        <p className="dock-hint" aria-live="polite">
          {hint}
        </p>
      )}

      <div className="reader-tool-dock" role="toolbar" aria-label="Công cụ vẽ và đánh dấu">
        <div className="dock-group dock-tools">
          {TOOL_ORDER.map((tool) => {
            const sid = TOOL_SHORTCUT_IDS[tool];
            const label = withShortcut(TOOL_LABELS[tool], sid ? shortcuts?.[sid] : undefined);
            return (
              <button
                key={tool}
                type="button"
                className={`dock-btn ${activeTool === tool ? 'active' : ''}`}
                aria-pressed={activeTool === tool}
                aria-label={TOOL_LABELS[tool]}
                title={label}
                onClick={() => onSelectTool(tool)}
              >
                {TOOL_ICONS[tool]}
                <span className="dock-label">{TOOL_LABELS[tool]}</span>
              </button>
            );
          })}
        </div>

        {(options.color || options.size) && (
          <div className="dock-group">
            {options.color && (
              <button
                type="button"
                className={`dock-btn dock-chip ${popover === 'color' ? 'active' : ''}`}
                aria-label="Chọn màu"
                title="Chọn màu"
                aria-expanded={popover === 'color'}
                onClick={() => togglePopover('color')}
              >
                <span className="dock-color-dot" style={{ backgroundColor: drawColor }} />
              </button>
            )}
            {options.size && (
              <button
                type="button"
                className={`dock-btn dock-chip ${popover === 'size' ? 'active' : ''}`}
                aria-label={sizeLabel}
                title={sizeLabel}
                aria-expanded={popover === 'size'}
                onClick={() => togglePopover('size')}
              >
                {options.size === 'font' ? (
                  <span className="dock-size-text">{typewriterFontSize ?? 'Theo trang'}</span>
                ) : (
                  <span
                    className="dock-size-dot"
                    style={{ width: 4 + strokeWidth * 1.6, height: 4 + strokeWidth * 1.6 }}
                  />
                )}
              </button>
            )}
          </div>
        )}

        <div className="dock-group">
          <button
            type="button"
            className="dock-btn"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="Hoàn tác"
            title={withShortcut('Hoàn tác', shortcuts?.undo)}
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            className="dock-btn"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="Làm lại"
            title={withShortcut('Làm lại', shortcuts?.redo)}
          >
            <Redo2 size={17} />
          </button>
        </div>

        <div className="dock-group dock-annotations-group">
          <button
            type="button"
            className="dock-btn dock-annotations-btn"
            onClick={onOpenAnnotations}
            aria-label={`Mục đánh dấu (${annotationsCount})`}
            title="Mục đánh dấu"
          >
            <ListChecks size={17} />
            <span className="dock-badge">{annotationsCount}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
