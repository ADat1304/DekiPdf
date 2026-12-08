import { useCallback, useEffect, useRef, useState } from 'react';
import type { PronunciationInfo } from '../../../types/erd';
import { fetchPronunciation } from '../../../shared/api';

function speakWithBrowserTts(text: string, accent: 'uk' | 'us') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const lang = accent === 'uk' ? 'en-GB' : 'en-US';
  utterance.lang = lang;
  utterance.rate = 0.92;
  const voices = window.speechSynthesis.getVoices();
  const matched = voices.find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase()));
  if (matched) utterance.voice = matched;
  window.speechSynthesis.speak(utterance);
}

export function usePronunciation(activeTerm: string | null) {
  const cacheRef = useRef<Map<string, PronunciationInfo>>(new Map());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [pronInfo, setPronInfo] = useState<PronunciationInfo | null>(null);
  const [playingAccent, setPlayingAccent] = useState<'uk' | 'us' | null>(null);

  useEffect(() => {
    if (!activeTerm) {
      setPronInfo(null);
      return;
    }
    const key = activeTerm.trim().toLowerCase();
    const cached = cacheRef.current.get(key);
    if (cached) {
      setPronInfo(cached);
      return;
    }
    let cancelled = false;
    setPronInfo(null);
    fetchPronunciation(activeTerm).then((info) => {
      if (!cancelled) {
        cacheRef.current.set(key, info);
        setPronInfo(info);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTerm]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const playWordAudio = useCallback(
    async (term: string, accent: 'uk' | 'us', e?: React.MouseEvent) => {
      e?.stopPropagation();
      const key = term.trim().toLowerCase();
      let info = cacheRef.current.get(key);
      if (!info) {
        info = await fetchPronunciation(term);
        cacheRef.current.set(key, info);
      }
      const url = accent === 'uk' ? info.audio_uk : info.audio_us;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (url) {
        const audio = new Audio(url);
        audioRef.current = audio;
        setPlayingAccent(accent);
        audio.onended = () => setPlayingAccent(null);
        audio.onerror = () => {
          setPlayingAccent(null);
          speakWithBrowserTts(term, accent);
        };
        audio.play().catch(() => {
          setPlayingAccent(null);
          speakWithBrowserTts(term, accent);
        });
      } else {
        setPlayingAccent(accent);
        speakWithBrowserTts(term, accent);
        setTimeout(() => setPlayingAccent(null), 900);
      }
    },
    [],
  );

  return { pronInfo, playingAccent, playWordAudio };
}
