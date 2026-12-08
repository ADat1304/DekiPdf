import React, { useEffect, useRef, useState } from 'react';

interface HsvColor {
  h: number; // 0..360
  s: number; // 0..100
  v: number; // 0..100
}

const HEX_PATTERN = /^#?[0-9a-fA-F]{6}$/;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function normalizeHex(raw: string): string | null {
  const trimmed = raw.trim();
  if (!HEX_PATTERN.test(trimmed)) return null;
  const bare = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return `#${bare.toLowerCase()}`;
}

function hexToHsv(hex: string): HsvColor {
  const normalized = normalizeHex(hex) || '#1c1917';
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta > 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : (delta / max) * 100;
  const v = max * 100;
  return { h: Math.round(h), s: Math.round(s), v: Math.round(v) };
}

function hsvToHex(h: number, s: number, v: number): string {
  const sat = clamp(s, 0, 100) / 100;
  const val = clamp(v, 0, 100) / 100;
  const c = val * sat;
  const hh = ((h % 360) + 360) % 360;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = val - c;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const EXTRA_SWATCHES = [
  '#ffffff',
  '#64748b',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#ec4899',
  '#92400e',
];

interface CustomColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  onClose: () => void;
}

export const CustomColorPicker: React.FC<CustomColorPickerProps> = ({
  value,
  onChange,
  onClose,
}) => {
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(value));
  const [hexInput, setHexInput] = useState<string>(() => normalizeHex(value) || '#1c1917');
  const svAreaRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  // Sync internal HSV only when external value changes outside our own output
  useEffect(() => {
    const normalized = normalizeHex(value);
    if (!normalized) return;
    setHexInput(normalized);
    setHsv((prev) => {
      if (hsvToHex(prev.h, prev.s, prev.v) === normalized) return prev;
      return hexToHsv(normalized);
    });
  }, [value]);

  const emitHsv = (next: HsvColor) => {
    setHsv(next);
    const hex = hsvToHex(next.h, next.s, next.v);
    setHexInput(hex);
    onChange(hex);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const el = svAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const s = Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * 100);
    const v = Math.round((1 - clamp((clientY - rect.top) / rect.height, 0, 1)) * 100);
    emitHsv({ ...hsv, s, v });
  };

  const handleSvPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleSvPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateSvFromPointer(e.clientX, e.clientY);
  };

  const handleSvPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleHexChange = (raw: string) => {
    setHexInput(raw);
    const normalized = normalizeHex(raw);
    if (normalized) {
      setHsv(hexToHsv(normalized));
      onChange(normalized);
    }
  };

  const pureHueHex = hsvToHex(hsv.h, 100, 100);

  return (
    <div className="custom-color-panel" role="group" aria-label="Bảng chọn màu tùy chỉnh">
      <div
        ref={svAreaRef}
        className="custom-color-sv"
        style={{ backgroundColor: pureHueHex }}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        onPointerUp={handleSvPointerUp}
        onPointerCancel={handleSvPointerUp}
      >
        <div className="custom-color-sv-white" />
        <div className="custom-color-sv-black" />
        <span
          className="custom-color-sv-thumb"
          style={{
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            backgroundColor: value,
          }}
        />
      </div>

      <div className="custom-color-hue-row">
        <input
          type="range"
          min={0}
          max={360}
          step={1}
          value={hsv.h}
          aria-label="Sắc độ màu"
          className="custom-color-hue-slider"
          onChange={(e) => emitHsv({ ...hsv, h: Number(e.target.value) })}
        />
      </div>

      <div className="custom-color-presets">
        {EXTRA_SWATCHES.map((hex) => (
          <button
            key={hex}
            type="button"
            className={`custom-color-mini-swatch ${value.toLowerCase() === hex ? 'active' : ''}`}
            style={{ backgroundColor: hex }}
            aria-label={`Màu ${hex}`}
            onClick={() => {
              const nextHsv = hexToHsv(hex);
              setHsv(nextHsv);
              setHexInput(hex);
              onChange(hex);
            }}
          />
        ))}
      </div>

      <div className="custom-color-footer">
        <span className="custom-color-preview" style={{ backgroundColor: value }} />
        <input
          type="text"
          className="custom-color-hex-input"
          aria-label="Mã màu HEX"
          value={hexInput}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => handleHexChange(e.target.value)}
          onBlur={() => setHexInput(normalizeHex(value) || '#1c1917')}
        />
        <button type="button" className="btn-ghost-sm" onClick={onClose}>
          Xong
        </button>
      </div>
    </div>
  );
};
