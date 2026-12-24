// Circular-reveal motion curve ported from Lucian UX/UI Prompt #219 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#219
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { AiRuntimeSettings } from '../../types/erd';
import {
  DEFAULT_KEYBOARD_SHORTCUTS,
  mergeWithDefaultShortcuts,
  type KeyboardShortcutsMap,
} from '../../shared/constants/shortcuts';

export type AppTheme = 'dark' | 'light';

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

export interface AppPreferences {
  ctrlWheelZoom: boolean;
  drawWithFinger: boolean;
  autoOcrOnUpload: boolean;
  flashcardFront: 'en' | 'vi';
  shortcuts: KeyboardShortcutsMap;
}

interface PreferencesContextValue {
  theme: AppTheme;
  setTheme: (next: AppTheme, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
  preferences: AppPreferences;
  aiSettings: AiRuntimeSettings;
  saveSettings: (nextAi: AiRuntimeSettings, nextPrefs: AppPreferences) => void;
  /** First pen contact on this device: fingers scroll from now on (Settings can turn it back). */
  notePenDetected: () => void;
}

type ViewTransitionLike = {
  ready: Promise<void>;
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function loadInitialTheme(): AppTheme {
  try {
    return localStorage.getItem('dekipdf_theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function loadInitialPreferences(): AppPreferences {
  try {
    const ctrl = localStorage.getItem('dekipdf_ctrl_wheel_zoom');
    const ocr = localStorage.getItem('dekipdf_auto_ocr');
    const front = localStorage.getItem('dekipdf_flashcard_front');
    const rawShortcuts = localStorage.getItem('dekipdf_shortcuts');
    const parsedShortcuts = rawShortcuts ? (JSON.parse(rawShortcuts) as Record<string, unknown>) : null;
    return {
      ctrlWheelZoom: ctrl === null ? true : ctrl === 'true',
      drawWithFinger: localStorage.getItem('dekipdf_draw_with_finger') !== 'false',
      autoOcrOnUpload: ocr === null ? true : ocr === 'true',
      flashcardFront: front === 'vi' ? 'vi' : 'en',
      shortcuts: mergeWithDefaultShortcuts(parsedShortcuts),
    };
  } catch {
    return {
      ctrlWheelZoom: true,
      drawWithFinger: true,
      autoOcrOnUpload: true,
      flashcardFront: 'en',
      shortcuts: { ...DEFAULT_KEYBOARD_SHORTCUTS },
    };
  }
}

function loadInitialAiSettings(): AiRuntimeSettings {
  try {
    const saved = sessionStorage.getItem('dekipdf_ai_settings');
    if (saved) return JSON.parse(saved) as AiRuntimeSettings;
  } catch {
    // ignore
  }
  return {
    provider: 'auto',
    apiKey: '',
    aiModel: '',
    preserveEditedOnRescan: true,
  };
}

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<AppTheme>(loadInitialTheme);
  const themeRef = useRef<AppTheme>(theme);
  themeRef.current = theme;

  const [preferences, setPreferences] = useState<AppPreferences>(loadInitialPreferences);
  const [aiSettings, setAiSettings] = useState<AiRuntimeSettings>(loadInitialAiSettings);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('dekipdf_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const applyThemeWithReveal = useCallback(
    (next: AppTheme, origin?: ThemeTransitionOrigin) => {
      if (next === themeRef.current) return;

      const commit = () => {
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem('dekipdf_theme', next);
        } catch {
          // ignore
        }
        flushSync(() => {
          setThemeState(next);
        });
      };

      const doc = document as DocumentWithViewTransition;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (!doc.startViewTransition || prefersReducedMotion) {
        commit();
        return;
      }

      const cx = origin?.x ?? Math.max(0, window.innerWidth - 40);
      const cy = origin?.y ?? 29;
      const endRadius = Math.hypot(
        Math.max(cx, window.innerWidth - cx),
        Math.max(cy, window.innerHeight - cy),
      );

      const transition = doc.startViewTransition(commit);
      void transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${cx}px ${cy}px)`,
                `circle(${endRadius.toFixed(0)}px at ${cx}px ${cy}px)`,
              ],
            },
            {
              duration: 700,
              easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
              pseudoElement: '::view-transition-new(root)',
            },
          );
        })
        .catch(() => { });
    },
    [],
  );

  const setTheme = useCallback(
    (next: AppTheme, origin?: ThemeTransitionOrigin) => {
      applyThemeWithReveal(next, origin);
    },
    [applyThemeWithReveal],
  );

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      applyThemeWithReveal(themeRef.current === 'dark' ? 'light' : 'dark', origin);
    },
    [applyThemeWithReveal],
  );

  const saveSettings = useCallback((nextAi: AiRuntimeSettings, nextPrefs: AppPreferences) => {
    setAiSettings(nextAi);
    setPreferences(nextPrefs);
    try {
      sessionStorage.setItem('dekipdf_ai_settings', JSON.stringify(nextAi));
      localStorage.setItem('dekipdf_ctrl_wheel_zoom', String(nextPrefs.ctrlWheelZoom));
      localStorage.setItem('dekipdf_draw_with_finger', String(nextPrefs.drawWithFinger));
      localStorage.setItem('dekipdf_auto_ocr', String(nextPrefs.autoOcrOnUpload));
      localStorage.setItem('dekipdf_flashcard_front', nextPrefs.flashcardFront);
      localStorage.setItem('dekipdf_shortcuts', JSON.stringify(nextPrefs.shortcuts));
    } catch {
      // ignore
    }
  }, []);

  const notePenDetected = useCallback(() => {
    try {
      if (localStorage.getItem('dekipdf_pen_seen')) return;
      localStorage.setItem('dekipdf_pen_seen', 'true');
      localStorage.setItem('dekipdf_draw_with_finger', 'false');
    } catch {
      return; // without storage, "first contact" cannot be told apart from later ones
    }
    setPreferences((prev) => ({ ...prev, drawWithFinger: false }));
  }, []);

  return (
    <PreferencesContext.Provider
      value={{ theme, setTheme, toggleTheme, preferences, aiSettings, saveSettings, notePenDetected }}
    >
      {children}
    </PreferencesContext.Provider>
  );
};

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
