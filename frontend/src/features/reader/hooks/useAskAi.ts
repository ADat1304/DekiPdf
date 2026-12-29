import { useCallback, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { NormalizedRect } from '../../../types/erd';
import { usePreferences } from '../../../app/providers/PreferencesProvider';
import { captureRegion } from '../../../services/pdfService';
import { explainImageApi } from '../../../shared/api';

export interface PageRegion {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  rect: NormalizedRect;
}

export interface AskAiState {
  image: string | null;
  status: 'loading' | 'done' | 'error';
  /** The answer, or what went wrong. */
  text: string;
}

/** One question to the AI at a time; null when none is open. */
export function useAskAi() {
  const { aiSettings } = usePreferences();
  const [state, setState] = useState<AskAiState | null>(null);
  const regionRef = useRef<PageRegion | null>(null);
  // An answer that comes after the panel was closed, or after a newer question, is dropped
  const runRef = useRef(0);

  const ask = useCallback(
    async (region: PageRegion, taken: string | null = null) => {
      runRef.current += 1;
      const run = runRef.current;
      const show = (next: AskAiState) => {
        if (run === runRef.current) setState(next);
      };
      regionRef.current = region;
      let image = taken;
      show({ image, status: 'loading', text: '' });
      try {
        image ??= await captureRegion(region.pdfDoc, region.pageNumber, region.rect);
        if (run !== runRef.current) return;
        show({ image, status: 'loading', text: '' });
        show({ image, status: 'done', text: await explainImageApi(image, aiSettings) });
      } catch (err) {
        show({ image, status: 'error', text: err instanceof Error ? err.message : 'Không hỏi được AI.' });
      }
    },
    [aiSettings],
  );

  const retry = useCallback(() => {
    if (regionRef.current) void ask(regionRef.current, state?.image);
  }, [ask, state?.image]);

  const close = useCallback(() => {
    runRef.current += 1;
    setState(null);
  }, []);

  return { state, ask, retry, close };
}
