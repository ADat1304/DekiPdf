import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, RotateCcw, Volume2 } from 'lucide-react';
import type { DailySynthesisCard, DailySynthesisCompleteResult } from '../../types/erd';
import {
  completeDailySynthesis,
  fetchDailySynthesis,
  getLocalDateIso,
} from '../../shared/api';
import { useToast } from '../../app/providers/ToastProvider';
import { usePronunciation } from '../study/hooks/usePronunciation';
import { getStreakTier, StreakFlame } from './StreakFlame';

function shuffleCards<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export const DailySynthesisPage: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [todayDate] = useState<string>(() => getLocalDateIso());
  const [cards, setCards] = useState<DailySynthesisCard[]>([]);
  const [index, setIndex] = useState(0);
  const [isRevealed, setIsRevealed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completedResult, setCompletedResult] = useState<DailySynthesisCompleteResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    void fetchDailySynthesis(todayDate)
      .then((res) => {
        if (cancelled) return;
        if (res.cards.length === 0) {
          pushToast('info', 'Hôm nay chưa có thẻ nào để tổng hợp.');
          navigate('/dashboard', { replace: true });
          return;
        }
        setCards(shuffleCards(res.cards));
        setIndex(0);
        setIsRevealed(false);
      })
      .catch((err) => {
        if (cancelled) return;
        pushToast(
          'info',
          err instanceof Error ? err.message : 'Chưa thể mở bài tổng hợp cuối buổi',
        );
        navigate('/dashboard', { replace: true });
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [navigate, pushToast, todayDate]);

  const currentCard = cards[index] ?? null;
  const { pronInfo, playingAccent, playWordAudio } = usePronunciation(currentCard?.term ?? null);

  const handleNext = useCallback(async () => {
    if (isCompleting || cards.length === 0) return;
    if (index + 1 < cards.length) {
      setIndex((i) => i + 1);
      setIsRevealed(false);
      return;
    }

    setIsCompleting(true);
    try {
      const result = await completeDailySynthesis(todayDate);
      setCompletedResult(result);
      pushToast('success', `Check-in thành công! Chuỗi học hiện tại: ${result.current_streak} ngày.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu check-in hôm nay');
    } finally {
      setIsCompleting(false);
    }
  }, [cards.length, index, isCompleting, pushToast, todayDate]);

  useEffect(() => {
    if (isLoading || completedResult || !currentCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsRevealed((r) => !r);
      } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (!isRevealed) setIsRevealed(true);
        else void handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [completedResult, currentCard, handleNext, isLoading, isRevealed]);

  const progressPct =
    cards.length > 0 ? Math.round(((index + (isRevealed ? 1 : 0)) / cards.length) * 100) : 0;

  return (
    <div className="focus-learn-shell">
      <div className="focus-learn-screen">
        <div className="focus-learn-header">
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => navigate('/dashboard')}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Về Tổng quan
          </button>
          <div className="focus-learn-title-group">
            <strong className="focus-learn-title">Tổng hợp cuối buổi</strong>
            {cards.length > 0 && !completedResult && (
              <span className="focus-learn-counter">
                Từ {index + 1} / {cards.length} · Nhắc lại 1 lượt
              </span>
            )}
          </div>
          <div style={{ width: '88px' }} aria-hidden="true" />
        </div>

        {isLoading ? (
          <div className="study-empty-card">Đang gom toàn bộ từ hôm nay...</div>
        ) : completedResult ? (
          (() => {
            const doneTier = getStreakTier(completedResult.current_streak);
            return (
              <div className="dash-synthesis-done-card">
                <div
                  className="dash-done-flame-wrap"
                  style={{
                    background: doneTier.bgTint,
                    borderColor: doneTier.borderTint,
                  }}
                >
                  <StreakFlame streak={completedResult.current_streak} lit={true} size={58} />
                </div>
                <h2>Hoàn thành buổi học hôm nay!</h2>
                <p>
                  Bạn đã ôn xong toàn bộ lộ trình và hoàn tất lượt tổng hợp cuối buổi ({cards.length}{' '}
                  từ).
                </p>
                <div
                  className="dash-done-streak-badge"
                  style={{
                    background: doneTier.bgTint,
                    borderColor: doneTier.borderTint,
                    color: doneTier.accent,
                  }}
                >
                  <span>
                    Chuỗi hiện tại: <strong>{completedResult.current_streak} ngày</strong>
                  </span>
                </div>
                <div className="hero-cta-row">
                  <button
                    type="button"
                    className="btn-primary-lg"
                    onClick={() => navigate('/dashboard')}
                  >
                    Về trang Tổng quan
                  </button>
                  <button
                    type="button"
                    className="btn-secondary-lg"
                    onClick={() => {
                      setCards((prev) => shuffleCards(prev));
                      setIndex(0);
                      setIsRevealed(false);
                      setCompletedResult(null);
                    }}
                  >
                    <RotateCcw size={15} aria-hidden="true" /> Lật nhắc lại lần nữa
                  </button>
                </div>
              </div>
            );
          })()
        ) : currentCard ? (
          <div className="dash-synthesis-stage">
            <div className="dash-progress-track" aria-hidden="true">
              <div
                className="dash-progress-fill"
                style={{ transform: `scaleX(${progressPct / 100})` }}
              />
            </div>

            {/* Flat 2D card — crisp text at every DPR/zoom with zero GPU preserve-3d blur */}
            <div className={`dash-recall-card ${isRevealed ? 'is-revealed' : ''}`}>
              <div className="dash-recall-card-head">
                <span className="dash-recall-label">
                  {isRevealed ? 'ĐÁP ÁN' : 'THUẬT NGỮ'}
                </span>
                <span className="dash-folder-tag">{currentCard.deck_name}</span>
              </div>

              <button
                type="button"
                className="dash-recall-surface"
                onClick={() => setIsRevealed((r) => !r)}
                aria-label={isRevealed ? 'Ẩn đáp án' : 'Chạm để xem đáp án'}
              >
                <div className="dash-recall-term">{currentCard.term}</div>
                {isRevealed ? (
                  <div className="dash-recall-def">{currentCard.definition}</div>
                ) : (
                  <div className="dash-recall-prompt">Chạm vào thẻ để nhớ lại nghĩa</div>
                )}
              </button>

              <div className="study-audio-bar">
                <button
                  type="button"
                  className={`audio-accent-btn uk ${playingAccent === 'uk' ? 'playing' : ''}`}
                  onClick={(e) => void playWordAudio(currentCard.term, 'uk', e)}
                >
                  <Volume2 size={14} aria-hidden="true" /> UK
                </button>
                <button
                  type="button"
                  className={`audio-accent-btn us ${playingAccent === 'us' ? 'playing' : ''}`}
                  onClick={(e) => void playWordAudio(currentCard.term, 'us', e)}
                >
                  <Volume2 size={14} aria-hidden="true" /> US
                </button>
                {(pronInfo?.ipa_uk || pronInfo?.ipa_us) && (
                  <span className="ipa-pill">{pronInfo.ipa_uk || pronInfo.ipa_us}</span>
                )}
              </div>
            </div>

            <div className="dash-synthesis-actions">
              {!isRevealed ? (
                <button
                  type="button"
                  className="btn-primary-lg"
                  onClick={() => setIsRevealed(true)}
                >
                  Hiện đáp án
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary-lg"
                  disabled={isCompleting}
                  onClick={() => void handleNext()}
                >
                  {isCompleting
                    ? 'Đang check-in...'
                    : index + 1 < cards.length
                      ? 'Đã nhớ · Tiếp theo'
                      : 'Hoàn thành & Check-in'}
                  {!isCompleting && <ArrowRight size={16} aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};

export default DailySynthesisPage;
