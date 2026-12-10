import type { StudyCard, StudyRating } from '../types/erd';

export interface LearnQueueItem {
  card: StudyCard;
  /** Number of turns remaining before this card should reappear (lower = sooner). */
  cooldown: number;
  lastRating: StudyRating | null;
  seenCount: number;
  order: number;
}

export interface LearnSessionInit {
  queue: LearnQueueItem[];
  activeCardId: string | null;
  easyIds: string[];
}

/**
 * In-session repeat spacing by rating:
 * - again (Quên): repeats most frequently (~after 1 card)
 * - hard  (Khó):  repeats less frequently (~after 3 cards)
 * - good  (Tốt):  repeats even less frequently (~after 6 cards)
 * - easy  (Dễ):   graduates card out of active repeat queue (counts toward 100%)
 */
export const RATING_REPEAT_DELAY: Record<Exclude<StudyRating, 'easy'>, number> = {
  again: 1,
  hard: 3,
  good: 6,
};

const RATING_PRIORITY: Record<StudyRating | 'unseen', number> = {
  again: 0,
  hard: 1,
  good: 2,
  unseen: 3,
  easy: 4,
};

function pickNextActiveCardId(queue: LearnQueueItem[], avoidCardId?: string | null): string | null {
  if (queue.length === 0) return null;
  const candidates =
    avoidCardId && queue.length > 1
      ? queue.filter((item) => item.card.id !== avoidCardId)
      : queue;

  const sorted = [...candidates].sort((a, b) => {
    if (a.cooldown !== b.cooldown) return a.cooldown - b.cooldown;
    const prioA = RATING_PRIORITY[a.lastRating ?? 'unseen'];
    const prioB = RATING_PRIORITY[b.lastRating ?? 'unseen'];
    if (prioA !== prioB) return prioA - prioB;
    return a.order - b.order;
  });

  return sorted[0]?.card.id ?? null;
}

export function initLearnSession(
  cards: StudyCard[],
  forceAll = false,
  dailyMode = false,
): LearnSessionInit {
  if (cards.length === 0) {
    return { queue: [], activeCardId: null, easyIds: [] };
  }

  let activeCards = cards;
  let easyIds: string[] = [];

  if (!forceAll) {
    const isAlreadyDone = (c: StudyCard) =>
      dailyMode ? c.is_easy_today === true : c.mastery_level === 'mastered';
    const alreadyMastered = cards.filter(isAlreadyDone);
    const remaining = cards.filter((c) => !isAlreadyDone(c));
    if (alreadyMastered.length > 0 && remaining.length > 0) {
      activeCards = remaining;
      easyIds = alreadyMastered.map((c) => c.id);
    }
  }

  const queue: LearnQueueItem[] = activeCards.map((card, index) => ({
    card,
    cooldown: index,
    lastRating: null,
    seenCount: 0,
    order: index,
  }));

  return {
    queue,
    activeCardId: queue[0]?.card.id ?? null,
    easyIds,
  };
}

export function applyLearnRating(
  queue: LearnQueueItem[],
  currentCardId: string,
  rating: StudyRating,
): { queue: LearnQueueItem[]; nextActiveCardId: string | null } {
  const current = queue.find((item) => item.card.id === currentCardId) ?? queue[0];
  if (!current) {
    return { queue: [], nextActiveCardId: null };
  }

  const others = queue
    .filter((item) => item.card.id !== current.card.id)
    .map((item) => ({
      ...item,
      cooldown: item.cooldown - 1,
    }));

  let nextQueue: LearnQueueItem[];
  if (rating === 'easy') {
    nextQueue = others;
  } else {
    const updatedCurrent: LearnQueueItem = {
      ...current,
      card: {
        ...current.card,
        mastery_level: 'learning',
      },
      cooldown: RATING_REPEAT_DELAY[rating],
      lastRating: rating,
      seenCount: current.seenCount + 1,
    };
    nextQueue = [...others, updatedCurrent];
  }

  const nextActiveCardId = pickNextActiveCardId(nextQueue, current.card.id);
  return { queue: nextQueue, nextActiveCardId };
}

export function skipLearnCard(
  queue: LearnQueueItem[],
  currentCardId: string,
): { queue: LearnQueueItem[]; nextActiveCardId: string | null } {
  if (queue.length <= 1) {
    return { queue, nextActiveCardId: queue[0]?.card.id ?? null };
  }
  const current = queue.find((item) => item.card.id === currentCardId);
  if (!current) {
    return { queue, nextActiveCardId: pickNextActiveCardId(queue) };
  }

  const others = queue
    .filter((item) => item.card.id !== current.card.id)
    .map((item) => ({
      ...item,
      cooldown: item.cooldown - 1,
    }));

  const maxCooldown = others.reduce((max, item) => Math.max(max, item.cooldown), 0);
  const movedCurrent: LearnQueueItem = {
    ...current,
    cooldown: maxCooldown + 1,
  };
  const nextQueue = [...others, movedCurrent];
  const nextActiveCardId = pickNextActiveCardId(nextQueue, current.card.id);
  return { queue: nextQueue, nextActiveCardId };
}
