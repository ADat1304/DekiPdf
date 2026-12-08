import React, { createContext, useCallback, useContext, useState } from 'react';
import type { AiRuntimeSettings } from '../../types/erd';

export interface AppPreferences {
  ctrlWheelZoom: boolean;
  autoOcrOnUpload: boolean;
  flashcardFront: 'en' | 'vi';
}

interface PreferencesContextValue {
  preferences: AppPreferences;
  aiSettings: AiRuntimeSettings;
  saveSettings: (nextAi: AiRuntimeSettings, nextPrefs: AppPreferences) => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function loadInitialPreferences(): AppPreferences {
  try {
    const ctrl = localStorage.getItem('dekipdf_ctrl_wheel_zoom');
    const ocr = localStorage.getItem('dekipdf_auto_ocr');
    const front = localStorage.getItem('dekipdf_flashcard_front');
    return {
      ctrlWheelZoom: ctrl === null ? true : ctrl === 'true',
      autoOcrOnUpload: ocr === null ? true : ocr === 'true',
      flashcardFront: front === 'vi' ? 'vi' : 'en',
    };
  } catch {
    return { ctrlWheelZoom: true, autoOcrOnUpload: true, flashcardFront: 'en' };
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
  const [preferences, setPreferences] = useState<AppPreferences>(loadInitialPreferences);
  const [aiSettings, setAiSettings] = useState<AiRuntimeSettings>(loadInitialAiSettings);

  const saveSettings = useCallback((nextAi: AiRuntimeSettings, nextPrefs: AppPreferences) => {
    setAiSettings(nextAi);
    setPreferences(nextPrefs);
    try {
      sessionStorage.setItem('dekipdf_ai_settings', JSON.stringify(nextAi));
      localStorage.setItem('dekipdf_ctrl_wheel_zoom', String(nextPrefs.ctrlWheelZoom));
      localStorage.setItem('dekipdf_auto_ocr', String(nextPrefs.autoOcrOnUpload));
      localStorage.setItem('dekipdf_flashcard_front', nextPrefs.flashcardFront);
    } catch {
      // ignore
    }
  }, []);

  return (
    <PreferencesContext.Provider value={{ preferences, aiSettings, saveSettings }}>
      {children}
    </PreferencesContext.Provider>
  );
};

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
