import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudyCard, StudyFilter, StudyRating, StudySummary } from '../../../types/erd';
import {
  fetchStudyDeck,
  fetchVocabFileStudyDeck,
  LockedDeckError,
  logStudySession,
  submitCardReview,
} from '../../../shared/api';
import { keyBelongsToFocus } from '../../../shared/utils/keyboard';
import {
  applyLearnRating,
  initLearnSession,
  skipLearnCard,
  type LearnQueueItem,
} from '../../../utils/studyScheduler';

export type ActiveDeckTarget =
  | { kind: 'all' }
  | { kind: 'doc'; id: string }
  | { kind: 'vocab_file'; id: string };

const EMPTY_SUMMARY: StudySummary = {
  total: 0,
  due: 0,
  new_count: 0,
  learning: 0,
  mastered: 0,
};

interface UseStudyDeckOptions {
  target: ActiveDeckTarget;
  filter: StudyFilter;
  isLearnMode: boolean;
  isFlipActive: boolean;
  dailyDate?: string | null;
  enforceSequentialLock?: boolean;
  onError: (message: string) => void;
  onLockedError?: (message: string) => void;
  onProgressChanged?: () => void;
}

export function useStudyDeck({
  target,
  filter,
  isLearnMode,
  isFlipActive,
  dailyDate = null,
  enforceSequentialLock = true,
  onError,
  onLockedError,
  onProgressChanged,
}: UseStudyDeckOptions) {
  const [summary, setSummary] = useState<StudySummary>(EMPTY_SUMMARY);
  const [deck, setDeck] = useState<StudyCard[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [roundFinished, setRoundFinished] = useState(false);

  // Adaptive Learn Mode queue state:
  // Quên (again) repeats most often (~1 card), Khó (~3), Tốt (~6), Dễ (easy) graduates card toward 100%.
  const [learnQueue, setLearnQueue] = useState<LearnQueueItem[]>([]);
  const [activeLearnCardId, setActiveLearnCardId] = useState<string | null>(null);
  const [easyIds, setEasyIds] = useState<string[]>([]);
  const [reviewTurns, setReviewTurns] = useState(0);
  const [learnHistory, setLearnHistory] = useState<string[]>([]);

  const targetKind = target.kind;
  const targetId = target.kind === 'all' ? 'all' : target.id;

  const isDailyMode = Boolean(dailyDate && targetKind === 'vocab_file');

  const startLearnSession = useCallback(
    (cards: StudyCard[], forceAll = false) => {
      const init = initLearnSession(cards, forceAll, isDailyMode);
      setLearnQueue(init.queue);
      setActiveLearnCardId(init.activeCardId);
      setEasyIds(init.easyIds);
      setReviewTurns(0);
      setLearnHistory([]);
      setIsFlipped(false);
      setShowContext(false);
      setRoundFinished(false);
    },
    [isDailyMode],
  );

  const loadDeck = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const data =
        targetKind === 'vocab_file'
          ? await fetchVocabFileStudyDeck(targetId, filter, isDailyMode ? dailyDate : null)
          : await fetchStudyDeck(targetKind === 'doc' ? targetId : 'all', filter);
      setSummary(data.summary);
      setDeck(data.cards);
      setCurrentIndex(0);
      startLearnSession(data.cards, false);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Lỗi tải bộ thẻ ôn tập');
      setDeck([]);
      setLearnQueue([]);
      setActiveLearnCardId(null);
      setEasyIds([]);
    } finally {
      setIsLoading(false);
    }
  }, [dailyDate, filter, isDailyMode, startLearnSession, targetId, targetKind]);

  useEffect(() => {
    void loadDeck();
  }, [loadDeck]);

  const prevLearnModeRef = useRef(isLearnMode);
  useEffect(() => {
    if (isLearnMode && !prevLearnModeRef.current && deck.length > 0) {
      startLearnSession(deck, false);
    }
    prevLearnModeRef.current = isLearnMode;
  }, [deck, isLearnMode, startLearnSession]);

  const currentCard = isLearnMode
    ? learnQueue.find((item) => item.card.id === activeLearnCardId)?.card ||
    learnQueue[0]?.card ||
    null
    : deck[currentIndex] || null;

  const handleShuffle = useCallback(() => {
    if (deck.length <= 1) return;
    const copy = [...deck];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    setDeck(copy);
    setCurrentIndex(0);
    startLearnSession(copy, true);
  }, [deck, startLearnSession]);

  const handleRestartLearn = useCallback(() => {
    startLearnSession(deck, true);
  }, [deck, startLearnSession]);

  const handleRate = useCallback(
    async (rating: StudyRating) => {
      if (!currentCard || isSubmitting) return;
      setIsSubmitting(true);
      try {
        await submitCardReview(
          currentCard.id,
          rating,
          isDailyMode && dailyDate
            ? {
                studyDate: dailyDate,
                vocabFileId: targetId,
                enforceSequentialLock,
              }
            : null,
        );

        const nextMastery = rating === 'easy' ? 'mastered' : 'learning';
        setDeck((prev) =>
          prev.map((c) =>
            c.id === currentCard.id
              ? {
                  ...c,
                  mastery_level: nextMastery,
                  is_easy_today: isDailyMode ? rating === 'easy' : c.is_easy_today,
                }
              : c,
          ),
        );

        const { queue: nextQueue, nextActiveCardId } = applyLearnRating(
          learnQueue,
          currentCard.id,
          rating,
        );
        const nextEasyIds =
          rating === 'easy'
            ? Array.from(new Set([...easyIds, currentCard.id]))
            : easyIds.filter((id) => id !== currentCard.id);
        const nextTurns = reviewTurns + 1;

        setLearnQueue(nextQueue);
        setActiveLearnCardId(nextActiveCardId);
        setEasyIds(nextEasyIds);
        setReviewTurns(nextTurns);

        const remainingIds = new Set(nextQueue.map((item) => item.card.id));
        setLearnHistory((prev) => {
          const filtered = prev.filter((id) => remainingIds.has(id));
          if (rating !== 'easy' && remainingIds.has(currentCard.id)) {
            return [...filtered.slice(-19), currentCard.id];
          }
          return filtered;
        });

        const refreshSummaryPromise =
          targetKind === 'vocab_file'
            ? fetchVocabFileStudyDeck(targetId, 'all', isDailyMode ? dailyDate : null)
            : fetchStudyDeck(targetKind === 'doc' ? targetId : 'all', 'all');

        if (nextQueue.length === 0) {
          setRoundFinished(true);
          setIsFlipped(false);
          setShowContext(false);
          await logStudySession({
            documentId: targetKind === 'doc' ? targetId : null,
            mode: 'flip',
            totalCards: deck.length,
            knownCount: nextEasyIds.length,
          });
          refreshSummaryPromise.then((d) => setSummary(d.summary)).catch(() => { });
          onProgressChanged?.();
        } else {
          setIsFlipped(false);
          setShowContext(false);
          refreshSummaryPromise.then((d) => setSummary(d.summary)).catch(() => { });
          if (rating === 'easy') {
            onProgressChanged?.();
          }
        }
      } catch (err) {
        if (err instanceof LockedDeckError && onLockedError) {
          onLockedError(err.message);
        } else {
          onError(err instanceof Error ? err.message : 'Lỗi lưu kết quả ôn tập');
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      currentCard,
      dailyDate,
      deck.length,
      easyIds,
      enforceSequentialLock,
      isDailyMode,
      isSubmitting,
      learnQueue,
      onError,
      onLockedError,
      onProgressChanged,
      reviewTurns,
      targetId,
      targetKind,
    ],
  );

  const goPrev = useCallback(() => {
    if (isLearnMode) {
      if (learnHistory.length === 0) return;
      const queueIds = new Set(learnQueue.map((item) => item.card.id));
      for (let i = learnHistory.length - 1; i >= 0; i -= 1) {
        const candidateId = learnHistory[i];
        if (queueIds.has(candidateId) && candidateId !== activeLearnCardId) {
          setActiveLearnCardId(candidateId);
          setLearnHistory(learnHistory.slice(0, i));
          setIsFlipped(false);
          setShowContext(false);
          return;
        }
      }
      setLearnHistory([]);
      return;
    }

    setCurrentIndex((i) => Math.max(0, i - 1));
    setIsFlipped(false);
    setShowContext(false);
  }, [activeLearnCardId, isLearnMode, learnHistory, learnQueue]);

  const goNext = useCallback(() => {
    if (isLearnMode) {
      if (!currentCard || learnQueue.length <= 1) return;
      const { queue: nextQueue, nextActiveCardId } = skipLearnCard(learnQueue, currentCard.id);
      setLearnQueue(nextQueue);
      setActiveLearnCardId(nextActiveCardId);
      setLearnHistory((prev) => [...prev.slice(-19), currentCard.id]);
      setIsFlipped(false);
      setShowContext(false);
      return;
    }

    setCurrentIndex((i) => Math.min(deck.length - 1, i + 1));
    setIsFlipped(false);
    setShowContext(false);
  }, [currentCard, deck.length, isLearnMode, learnQueue]);

  const canGoPrev = isLearnMode ? learnHistory.length > 0 : currentIndex > 0;
  const canGoNext = isLearnMode ? learnQueue.length > 1 : currentIndex + 1 < deck.length;
  const learnProgressPct =
    deck.length > 0
      ? Math.round(((roundFinished ? deck.length : easyIds.length) / deck.length) * 100)
      : 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (keyBelongsToFocus(e)) return;
      if (!isFlipActive || !currentCard || roundFinished) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') {
        if (canGoNext) goNext();
      } else if (e.key === 'ArrowLeft') {
        if (canGoPrev) goPrev();
      } else if (isLearnMode) {
        if (e.key === '1') void handleRate('again');
        else if (e.key === '2') void handleRate('hard');
        else if (e.key === '3') void handleRate('good');
        else if (e.key === '4') void handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canGoNext,
    canGoPrev,
    currentCard,
    goNext,
    goPrev,
    handleRate,
    isFlipActive,
    isLearnMode,
    roundFinished,
  ]);

  return {
    summary,
    deck,
    currentCard,
    currentIndex,
    isFlipped,
    setIsFlipped,
    showContext,
    setShowContext,
    isLoading,
    loadError,
    isSubmitting,
    roundFinished,
    easyIds,
    reviewTurns,
    learnProgressPct,
    canGoPrev,
    canGoNext,
    loadDeck,
    handleShuffle,
    handleRestartLearn,
    handleRate,
    goPrev,
    goNext,
  };
}
