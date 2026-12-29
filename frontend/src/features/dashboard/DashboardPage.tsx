import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CornerUpRight,
  Layers,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { DashboardCalendar, DashboardDayDetail, DashboardToday } from '../../types/erd';
import {
  addDeckToDailyPlan,
  deleteDeckSchedule,
  fetchDashboardCalendar,
  fetchDashboardDay,
  fetchDashboardToday,
  getLocalDateIso,
  removeDeckFromDailyPlan,
  scheduleDeckForDate,
} from '../../shared/api';
import { useToast } from '../../app/providers/ToastProvider';
import { AddDailyDeckModal } from './AddDailyDeckModal';
import { DashboardCalendarCard } from './DashboardCalendarCard';
import { DashboardDayDetail as DashboardDayDetailPanel } from './DashboardDayDetail';
import { getStreakTier, StreakFlame } from './StreakFlame';

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

const WEEK_STATUS_LABELS: Record<DashboardToday['week_days'][number]['status'], string> = {
  checked_in: 'đã check-in',
  missed: 'bỏ lỡ',
  today_pending: 'hôm nay, chưa check-in',
  future: 'sắp tới',
  rest: 'nghỉ ôn',
};

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [todayDate, setTodayDate] = useState<string>(() => getLocalDateIso());
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalDateIso());
  const [calendarMonth, setCalendarMonth] = useState<string>(() => getLocalDateIso().slice(0, 7));
  const [data, setData] = useState<DashboardToday | null>(null);
  const [calendar, setCalendar] = useState<DashboardCalendar | null>(null);
  const [dayDetail, setDayDetail] = useState<DashboardDayDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failedMonth, setFailedMonth] = useState<string | null>(null);
  const [failedDay, setFailedDay] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [showAllForgotten, setShowAllForgotten] = useState(false);

  // A slow answer for a day or month the user has left must not replace the one on screen
  const shownMonthRef = useRef(calendarMonth);
  shownMonthRef.current = calendarMonth;
  const shownDayRef = useRef(selectedDate);
  shownDayRef.current = selectedDate;

  const loadCalendar = useCallback(
    async (month: string, refToday: string) => {
      setFailedMonth(null);
      try {
        const res = await fetchDashboardCalendar(month, refToday);
        setCalendar((prev) => (month === shownMonthRef.current ? res : prev));
      } catch {
        setFailedMonth(month);
      }
    },
    [],
  );

  const loadDayDetail = useCallback(
    async (targetDate: string, refToday: string) => {
      if (targetDate === refToday) {
        setDayDetail(null);
        return;
      }
      setFailedDay(null);
      try {
        const res = await fetchDashboardDay(targetDate, refToday);
        setDayDetail((prev) => (targetDate === shownDayRef.current ? res : prev));
      } catch {
        setFailedDay(targetDate);
      }
    },
    [],
  );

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

  useEffect(() => {
    void loadCalendar(calendarMonth, todayDate);
  }, [calendarMonth, loadCalendar, todayDate]);

  useEffect(() => {
    void loadDayDetail(selectedDate, todayDate);
  }, [loadDayDetail, selectedDate, todayDate]);

  // Refresh cleanly if the user leaves the tab open across 00:00 local midnight
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const currentLocal = getLocalDateIso();
        if (currentLocal !== todayDate) {
          setSelectedDate(currentLocal);
          setCalendarMonth(currentLocal.slice(0, 7));
          void loadDashboard(currentLocal);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [loadDashboard, todayDate]);

  const handleSelectDate = useCallback((isoDate: string) => {
    setSelectedDate(isoDate);
    const nextMonth = isoDate.slice(0, 7);
    setCalendarMonth((prev) => (prev === nextMonth ? prev : nextMonth));
  }, []);

  const handleJumpToday = useCallback(() => {
    setSelectedDate(todayDate);
    setCalendarMonth(todayDate.slice(0, 7));
  }, [todayDate]);

  const handleAddDeck = async (vocabFileId: string) => {
    setIsMutating(true);
    try {
      if (selectedDate > todayDate) {
        const updatedDay = await scheduleDeckForDate(vocabFileId, selectedDate, todayDate);
        setDayDetail(updatedDay);
        setIsAddModalOpen(false);
        pushToast('success', `Đã lên lịch bài mới vào ngày ${formatShortDate(selectedDate)}.`);
        void loadCalendar(calendarMonth, todayDate);
      } else {
        const updated = await addDeckToDailyPlan(vocabFileId, todayDate);
        setData(updated);
        setIsAddModalOpen(false);
        pushToast('success', 'Đã thêm bài học vào lộ trình hôm nay.');
        void loadCalendar(calendarMonth, todayDate);
      }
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
      void loadCalendar(calendarMonth, todayDate);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể gỡ bài học');
    } finally {
      setIsMutating(false);
    }
  };

  const handleDeleteScheduledDeck = async (scheduleId: string, deckName: string) => {
    setIsMutating(true);
    try {
      const updatedDay = await deleteDeckSchedule(scheduleId, todayDate);
      setDayDetail(updatedDay);
      pushToast('info', `Đã hủy lịch bài "${deckName}".`);
      void loadCalendar(calendarMonth, todayDate);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể hủy lịch bài học');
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

  const streakTier = getStreakTier(data.current_streak);
  const isViewingToday = selectedDate === todayDate;
  const shownDay = dayDetail?.date === selectedDate ? dayDetail : null;
  const modalExistingIds = isViewingToday
    ? data.decks.map((d) => d.vocab_file_id)
    : (shownDay?.items ?? []).map((item) => item.vocab_file_id);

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

          <div className="dash-week-strip" role="group" aria-label="Tiến độ check-in trong tuần">
            {data.week_days.map((day) => {
              const isSelected = day.date === selectedDate;
              return (
                <button
                  key={day.date}
                  type="button"
                  aria-pressed={isSelected}
                  className={`dash-week-cell is-${day.status} ${isSelected ? 'is-selected' : ''}`}
                  aria-label={`${day.label} ${formatShortDate(day.date)}: ${WEEK_STATUS_LABELS[day.status]}`}
                  title={`Xem chi tiết ${day.label} (${formatShortDate(day.date)})`}
                  onClick={() => handleSelectDate(day.date)}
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
                </button>
              );
            })}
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

        {/* Primary Roadmap: Today interactive OR Selected Past/Future Day Detail */}
        {!isViewingToday ? (
          <DashboardDayDetailPanel
            detail={shownDay}
            selectedDate={selectedDate}
            todayDate={todayDate}
            hasError={failedDay === selectedDate && !shownDay}
            onRetry={() => void loadDayDetail(selectedDate, todayDate)}
            isMutating={isMutating}
            onBackToToday={handleJumpToday}
            onOpenScheduleModal={() => setIsAddModalOpen(true)}
            onDeleteSchedule={handleDeleteScheduledDeck}
            onOpenDeckRoadmap={(vocabFileId) =>
              navigate(`/study/file/${vocabFileId}?tab=roadmap`)
            }
          />
        ) : (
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
                      <button
                        type="button"
                        className="dash-deck-name-link"
                        onClick={() => navigate(`/study/file/${deck.vocab_file_id}?tab=roadmap`)}
                        title="Xem lộ trình & lịch sử học của bộ thẻ này"
                      >
                        {deck.name}
                      </button>
                      <span className="dash-stage-pill">{deck.stage_label}</span>
                      {deck.shifted_from_date && (
                        <span
                          className="dash-shifted-pill"
                          title={`Tự động dời từ ngày ${formatShortDate(deck.shifted_from_date)}`}
                        >
                          <CornerUpRight size={11} aria-hidden="true" /> Dời từ{' '}
                          {formatShortDate(deck.shifted_from_date)}
                        </span>
                      )}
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
        )}

        {/* Bottom 2-column Grid: Ephemeral Forgotten Words Today + Interactive Month Calendar */}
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
                Hôm nay chưa có từ nào bị chấm Quên hoặc Khó.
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

          <DashboardCalendarCard
            calendar={calendar}
            month={calendarMonth}
            todayDate={todayDate}
            selectedDate={selectedDate}
            hasError={failedMonth === calendarMonth}
            onRetry={() => void loadCalendar(calendarMonth, todayDate)}
            onSelectDate={handleSelectDate}
            onChangeMonth={setCalendarMonth}
            onJumpToday={handleJumpToday}
          />
        </div>
      </div>

      {isAddModalOpen && (
        <AddDailyDeckModal
          todayDate={todayDate}
          targetDate={selectedDate}
          onlyUnstarted={!isViewingToday && selectedDate > todayDate}
          existingDeckIds={modalExistingIds}
          isSubmitting={isMutating}
          onClose={() => setIsAddModalOpen(false)}
          onAddDeck={handleAddDeck}
        />
      )}
    </div>
  );
};

export default DashboardPage;
