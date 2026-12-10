import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Layers,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { DashboardToday } from '../../types/erd';
import {
  addDeckToDailyPlan,
  fetchDashboardToday,
  getLocalDateIso,
  removeDeckFromDailyPlan,
} from '../../shared/api';
import { useToast } from '../../app/providers/ToastProvider';
import { AddDailyDeckModal } from './AddDailyDeckModal';
import { getStreakTier, StreakFlame } from './StreakFlame';

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [todayDate, setTodayDate] = useState<string>(() => getLocalDateIso());
  const [data, setData] = useState<DashboardToday | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isMutating, setIsMutating] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [showAllForgotten, setShowAllForgotten] = useState(false);

  const loadDashboard = useCallback(
    async (targetDate?: string) => {
      const activeDate = targetDate || getLocalDateIso();
      setTodayDate(activeDate);
      setIsLoading(true);
      try {
        const res = await fetchDashboardToday(activeDate);
        setData(res);
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Không tải được dữ liệu tổng quan hôm nay',
        );
      } finally {
        setIsLoading(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Refresh cleanly if the user leaves the tab open across 00:00 local midnight
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const currentLocal = getLocalDateIso();
        if (currentLocal !== todayDate) {
          void loadDashboard(currentLocal);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [loadDashboard, todayDate]);

  const handleAddDeck = async (vocabFileId: string) => {
    setIsMutating(true);
    try {
      const updated = await addDeckToDailyPlan(vocabFileId, todayDate);
      setData(updated);
      setIsAddModalOpen(false);
      pushToast('success', 'Đã thêm bài học vào lộ trình hôm nay.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể thêm bài học');
    } finally {
      setIsMutating(false);
    }
  };

  const handleRemoveDeck = async (vocabFileId: string, deckName: string) => {
    setIsMutating(true);
    try {
      const updated = await removeDeckFromDailyPlan(vocabFileId, todayDate);
      setData(updated);
      pushToast('info', `Đã gỡ "${deckName}" khỏi lộ trình hôm nay.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể gỡ bài học');
    } finally {
      setIsMutating(false);
    }
  };

  const speakTerm = (term: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(term);
      utter.lang = 'en-US';
      utter.rate = 0.94;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore TTS failures
    }
  };

  if (isLoading && !data) {
    return (
      <div className="dash-page">
        <div className="dash-loading-card">Đang tải lộ trình học hôm nay...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="dash-page">
        <div className="dash-loading-card">
          <p>Không tải được bảng điều khiển hôm nay.</p>
          <button type="button" className="btn-primary-sm" onClick={() => void loadDashboard()}>
            <RefreshCw size={14} /> Thử lại
          </button>
        </div>
      </div>
    );
  }

  const overallPct =
    data.total_decks_count > 0
      ? Math.round((data.completed_decks_count / data.total_decks_count) * 100)
      : 0;

  const visibleForgotten = showAllForgotten
    ? data.forgotten_today
    : data.forgotten_today.slice(0, 8);

  const maxForecastCards = Math.max(
    1,
    ...data.forecast_7d.map((day) => day.card_count),
  );
  const streakTier = getStreakTier(data.current_streak);

  return (
    <div className="dash-page">
      <div className="dash-container">
        {/* Streak & Check-in Hero */}
        <section className="dash-hero-card" aria-label="Chuỗi ngày học và Check-in">
          <div className="dash-hero-top">
            <div className="dash-streak-cluster">
              <div
                className={`dash-streak-icon ${data.checked_in_today ? 'is-lit' : ''}`}
                style={{
                  background: streakTier.bgTint,
                  borderColor: streakTier.borderTint,
                }}
                title={`${streakTier.name} (${streakTier.rangeLabel})`}
              >
                <StreakFlame
                  streak={data.current_streak}
                  lit={data.checked_in_today}
                  size={44}
                />
              </div>
              <div className="dash-streak-value">
                <strong>{data.current_streak}</strong> ngày liên tiếp
              </div>
            </div>

            <div className="dash-checkin-pill-wrap">
              <span
                className={`dash-checkin-status ${data.checked_in_today ? 'is-done' : 'is-pending'}`}
              >
                {data.checked_in_today ? (
                  <>
                    <CheckCircle2 size={14} aria-hidden="true" /> Đã check-in hôm nay
                  </>
                ) : (
                  <>Chưa check-in · {data.completed_decks_count}/{data.total_decks_count} bài</>
                )}
              </span>
            </div>
          </div>

          <div className="dash-week-strip" role="list" aria-label="Tiến độ check-in trong tuần">
            {data.week_days.map((day) => (
              <div
                key={day.date}
                role="listitem"
                className={`dash-week-cell is-${day.status}`}
                title={`${day.label} (${formatShortDate(day.date)})`}
              >
                <span className="dash-week-label">{day.label}</span>
                <span className="dash-week-marker" aria-hidden="true">
                  {day.status === 'checked_in' ? (
                    <Check size={13} strokeWidth={2.6} />
                  ) : day.status === 'missed' ? (
                    '!'
                  ) : day.status === 'today_pending' ? (
                    '•'
                  ) : (
                    ''
                  )}
                </span>
              </div>
            ))}
          </div>

          {data.had_overdue_srs && !data.checked_in_today && (
            <div className="dash-overdue-alert" role="status">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                Bạn đã bỏ lỡ lịch ôn trước đó nên chuỗi bị đặt lại về 0. Hoàn thành lộ trình hôm nay
                để bắt đầu lại chuỗi mới!
              </span>
            </div>
          )}

          {data.total_decks_count > 0 && (
            <div className="dash-hero-progress">
              <div className="dash-progress-track" aria-hidden="true">
                <div
                  className="dash-progress-fill"
                  style={{ transform: `scaleX(${overallPct / 100})` }}
                />
              </div>
              <span className="dash-progress-label">
                {data.completed_decks_count}/{data.total_decks_count} bài đạt 100% Dễ ({overallPct}
                %)
              </span>
            </div>
          )}
        </section>

        {/* Daily Sequential Roadmap */}
        <section className="dash-section-card" aria-labelledby="dash-roadmap-heading">
          <div className="dash-section-header">
            <h1 id="dash-roadmap-heading" className="dash-section-title">
              Lộ trình hôm nay
            </h1>
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => setIsAddModalOpen(true)}
            >
              <Plus size={14} aria-hidden="true" /> Thêm bài mới
            </button>
          </div>

          {data.decks.length === 0 ? (
            <div className="dash-empty-roadmap">
              <Layers size={26} aria-hidden="true" />
              <h3>Hôm nay chưa có bài đến hạn ôn</h3>
              <p>
                Thêm một bộ thẻ mới để bắt đầu lịch ôn ngắt quãng (1 → 3 → 7 → 14 → 30 ngày) hoặc tạo
                bộ thẻ mới trong mục Flashcard.
              </p>
              <div className="dash-empty-actions">
                <button
                  type="button"
                  className="btn-primary-sm"
                  onClick={() => setIsAddModalOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" /> Chọn bài học hôm nay
                </button>
                <button
                  type="button"
                  className="btn-secondary-sm"
                  onClick={() => navigate('/study/create')}
                >
                  Tạo bộ thẻ mới
                </button>
              </div>
            </div>
          ) : (
            <ol className="dash-roadmap-list">
              {data.decks.map((deck, idx) => (
                <li key={deck.vocab_file_id} className={`dash-deck-row is-${deck.status}`}>
                  <div className="dash-step-num" aria-hidden="true">
                    {deck.status === 'completed' ? (
                      <Check size={14} strokeWidth={2.6} />
                    ) : deck.status === 'locked' ? (
                      <Lock size={13} />
                    ) : (
                      idx + 1
                    )}
                  </div>

                  <div className="dash-deck-body">
                    <div className="dash-deck-title-row">
                      <span className="dash-deck-name">{deck.name}</span>
                      <span className="dash-stage-pill">{deck.stage_label}</span>
                      <span className="dash-folder-tag">{deck.folder_name}</span>
                    </div>

                    <div className="dash-deck-progress-row">
                      <div className="dash-mini-track" aria-hidden="true">
                        <div
                          className="dash-mini-fill"
                          style={{ transform: `scaleX(${deck.progress_pct / 100})` }}
                        />
                      </div>
                      <span className="dash-deck-count">
                        {deck.easy_today_count}/{deck.total_cards} Dễ ({deck.progress_pct}%)
                      </span>
                    </div>
                  </div>

                  <div className="dash-deck-actions">
                    {deck.can_remove && (
                      <button
                        type="button"
                        className="btn-icon dash-remove-deck-btn"
                        disabled={isMutating}
                        title="Gỡ bài này khỏi lộ trình hôm nay"
                        aria-label={`Gỡ ${deck.name} khỏi lộ trình hôm nay`}
                        onClick={() => void handleRemoveDeck(deck.vocab_file_id, deck.name)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}

                    {deck.status === 'locked' ? (
                      <button
                        type="button"
                        className="btn-ghost-sm dash-locked-btn"
                        disabled
                        title="Hoàn thành 100% Dễ bài trước để mở khóa"
                      >
                        <Lock size={13} aria-hidden="true" /> Đang khóa
                      </button>
                    ) : deck.status === 'completed' ? (
                      <button
                        type="button"
                        className="btn-secondary-sm"
                        onClick={() =>
                          navigate(`/study/file/${deck.vocab_file_id}/learn?daily=1`)
                        }
                      >
                        <CheckCircle2 size={14} aria-hidden="true" /> Đã xong
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary-sm"
                        onClick={() =>
                          navigate(`/study/file/${deck.vocab_file_id}/learn?daily=1`)
                        }
                      >
                        <Play size={13} aria-hidden="true" />
                        {deck.easy_today_count > 0 ? 'Học tiếp' : 'Vào học'}
                      </button>
                    )}
                  </div>
                </li>
              ))}

              {/* Final Step: Synthesis Pass */}
              <li
                className={`dash-deck-row dash-synthesis-row ${
                  data.synthesis_completed
                    ? 'is-completed'
                    : data.synthesis_unlocked
                      ? 'is-active'
                      : 'is-locked'
                }`}
              >
                <div className="dash-step-num" aria-hidden="true">
                  {data.synthesis_completed ? (
                    <Check size={14} strokeWidth={2.6} />
                  ) : data.synthesis_unlocked ? (
                    data.decks.length + 1
                  ) : (
                    <Lock size={13} />
                  )}
                </div>

                <div className="dash-deck-body">
                  <div className="dash-deck-title-row">
                    <span className="dash-deck-name">Tổng hợp cuối buổi</span>
                    <span className="dash-stage-pill is-synthesis">Nhắc lại 1 lượt</span>
                  </div>
                  <p className="dash-synthesis-desc">
                    Gom toàn bộ {data.total_cards_today} từ hôm nay để lật nhắc lại nhanh một lần và
                    hoàn tất Check-in.
                  </p>
                </div>

                <div className="dash-deck-actions">
                  {!data.synthesis_unlocked ? (
                    <button
                      type="button"
                      className="btn-ghost-sm dash-locked-btn"
                      disabled
                      title="Hoàn thành 100% Dễ tất cả các bài phía trên để mở khóa"
                    >
                      <Lock size={13} aria-hidden="true" /> Chưa mở khóa
                    </button>
                  ) : data.synthesis_completed ? (
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      onClick={() => navigate('/dashboard/synthesis')}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" /> Ôn lại
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary-sm"
                      onClick={() => navigate('/dashboard/synthesis')}
                    >
                      <Play size={13} aria-hidden="true" /> Tổng hợp &amp; Check-in
                    </button>
                  )}
                </div>
              </li>
            </ol>
          )}
        </section>

        {/* Bottom 2-column Grid: Ephemeral Forgotten Words Today + 7-Day Forecast */}
        <div className="dash-secondary-grid">
          <section className="dash-section-card" aria-labelledby="dash-forgotten-heading">
            <div className="dash-section-header">
              <h2 id="dash-forgotten-heading" className="dash-section-title">
                Từ hay quên hôm nay
              </h2>
              {data.forgotten_today.length > 0 && (
                <span className="dash-count-badge">{data.forgotten_today.length} từ</span>
              )}
            </div>

            {data.forgotten_today.length === 0 ? (
              <div className="dash-empty-inline">
                Hôm nay chưa có từ nào bị bấm Quên hoặc Khó — giữ phong độ nhé!
              </div>
            ) : (
              <>
                <ul className="dash-forgotten-list">
                  {visibleForgotten.map((item) => (
                    <li key={`${item.vocab_file_id}-${item.card_id}`} className="dash-forgotten-item">
                      <div className="dash-forgotten-main">
                        <div className="dash-forgotten-term-row">
                          <strong className="dash-forgotten-term">{item.term}</strong>
                          <span className="dash-forgot-pill">
                            Quên {item.forgot_count_today} lần
                          </span>
                          <span className="dash-folder-tag">{item.deck_name}</span>
                        </div>
                        <p className="dash-forgotten-def">{item.definition}</p>
                      </div>
                      <button
                        type="button"
                        className="btn-icon dash-tts-btn"
                        aria-label={`Nghe phát âm ${item.term}`}
                        title="Nghe phát âm"
                        onClick={() => speakTerm(item.term)}
                      >
                        <Volume2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
                {data.forgotten_today.length > 8 && (
                  <button
                    type="button"
                    className="btn-ghost-sm dash-show-more-btn"
                    onClick={() => setShowAllForgotten((v) => !v)}
                  >
                    {showAllForgotten
                      ? 'Thu gọn'
                      : `Xem thêm ${data.forgotten_today.length - 8} từ khác`}
                  </button>
                )}
              </>
            )}
          </section>

          <section className="dash-section-card" aria-labelledby="dash-forecast-heading">
            <div className="dash-section-header">
              <h2 id="dash-forecast-heading" className="dash-section-title">
                Lịch ôn 7 ngày tới
              </h2>
              <Calendar size={16} className="dash-header-icon" aria-hidden="true" />
            </div>

            <div className="dash-forecast-bars" role="list">
              {data.forecast_7d.map((day) => {
                const barRatio = day.card_count > 0 ? Math.max(0.16, day.card_count / maxForecastCards) : 0;
                const tooltip =
                  day.deck_count > 0
                    ? `${day.label} (${formatShortDate(day.date)}): ${day.deck_names.join(', ')} (${day.card_count} thẻ)`
                    : `${day.label} (${formatShortDate(day.date)}): Nghỉ ôn`;
                return (
                  <div
                    key={day.date}
                    role="listitem"
                    className={`dash-forecast-col ${day.deck_count > 0 ? 'has-load' : ''}`}
                    title={tooltip}
                  >
                    <span className="dash-forecast-count">
                      {day.deck_count > 0 ? `${day.deck_count} bài` : '—'}
                    </span>
                    <div className="dash-forecast-bar-well" aria-hidden="true">
                      <div
                        className="dash-forecast-bar-fill"
                        style={{ transform: `scaleY(${barRatio})` }}
                      />
                    </div>
                    <span className="dash-forecast-day">{day.label}</span>
                    <span className="dash-forecast-date">{formatShortDate(day.date)}</span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      <AddDailyDeckModal
        open={isAddModalOpen}
        todayDate={todayDate}
        existingDeckIds={data.decks.map((d) => d.vocab_file_id)}
        isSubmitting={isMutating}
        onClose={() => setIsAddModalOpen(false)}
        onAddDeck={handleAddDeck}
      />
    </div>
  );
};

export default DashboardPage;
