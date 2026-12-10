import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  Check,
  CornerUpRight,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { DeckRoadmap } from '../../../types/erd';
import {
  fetchDeckRoadmap,
  getLocalDateIso,
  scheduleDeckForDate,
} from '../../../shared/api';
import { useToast } from '../../../app/providers/ToastProvider';

interface DeckRoadmapPanelProps {
  vocabFileId: string;
  onStartStudyToday: () => void;
  onScheduleChanged?: () => void;
}

function formatFullDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export const DeckRoadmapPanel: React.FC<DeckRoadmapPanelProps> = ({
  vocabFileId,
  onStartStudyToday,
  onScheduleChanged,
}) => {
  const { pushToast } = useToast();
  const [todayIso] = useState<string>(() => getLocalDateIso());
  const [roadmap, setRoadmap] = useState<DeckRoadmap | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isStarting, setIsStarting] = useState(false);

  const loadRoadmap = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetchDeckRoadmap(vocabFileId, todayIso);
      setRoadmap(res);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải lộ trình bộ thẻ');
    } finally {
      setIsLoading(false);
    }
  }, [pushToast, todayIso, vocabFileId]);

  useEffect(() => {
    void loadRoadmap();
  }, [loadRoadmap]);

  const handleStartRoadmapToday = async () => {
    setIsStarting(true);
    try {
      await scheduleDeckForDate(vocabFileId, todayIso, todayIso);
      pushToast('success', 'Đã đưa bộ thẻ vào lộ trình học hôm nay!');
      await loadRoadmap();
      onScheduleChanged?.();
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể bắt đầu lộ trình');
    } finally {
      setIsStarting(false);
    }
  };

  if (isLoading && !roadmap) {
    return <div className="study-empty-card">Đang tải lộ trình &amp; lịch sử bộ thẻ...</div>;
  }

  if (!roadmap) {
    return (
      <div className="study-empty-card">
        <p>Không tải được lộ trình học của bộ thẻ này.</p>
        <button type="button" className="btn-secondary-sm" onClick={() => void loadRoadmap()}>
          <RefreshCw size={14} /> Thử lại
        </button>
      </div>
    );
  }

  const isDueToday = Boolean(roadmap.active && roadmap.active.scheduled_date <= todayIso);

  return (
    <div className="deck-roadmap-panel">
      {/* Summary Header */}
      <div className="deck-roadmap-summary">
        <div className="deck-roadmap-stats">
          <div className="deck-roadmap-stat">
            <span>Trạng thái hiện tại</span>
            <strong>{roadmap.current_stage_label}</strong>
          </div>
          <div className="deck-roadmap-stat">
            <span>Lần ôn tiếp theo</span>
            <strong>
              {roadmap.next_review_date
                ? roadmap.next_review_date === todayIso
                  ? `Hôm nay (${formatShortDate(roadmap.next_review_date)})`
                  : formatFullDate(roadmap.next_review_date)
                : 'Chưa lên lịch'}
            </strong>
          </div>
          <div className="deck-roadmap-stat">
            <span>Đã hoàn thành</span>
            <strong>{roadmap.completed_count} mốc</strong>
          </div>
          <div className="deck-roadmap-stat">
            <span>Số lần dời ngày</span>
            <strong>{roadmap.rescheduled_count} lần</strong>
          </div>
        </div>

        <div className="deck-roadmap-cta">
          {!roadmap.has_started ? (
            <button
              type="button"
              className="btn-primary-sm"
              disabled={isStarting || roadmap.total_cards === 0}
              onClick={() => void handleStartRoadmapToday()}
            >
              <Plus size={14} aria-hidden="true" />
              {isStarting ? 'Đang khởi tạo...' : 'Bắt đầu lộ trình hôm nay'}
            </button>
          ) : isDueToday ? (
            <button type="button" className="btn-primary-sm" onClick={onStartStudyToday}>
              <Play size={14} aria-hidden="true" /> Vào học hôm nay
            </button>
          ) : (
            <span className="deck-roadmap-next-pill">
              <Calendar size={13} aria-hidden="true" />
              Hẹn ôn tiếp: {formatFullDate(roadmap.next_review_date)}
            </span>
          )}
        </div>
      </div>

      {/* Empty unstarted explanation */}
      {!roadmap.has_started ? (
        <div className="deck-roadmap-unstarted">
          <CalendarClock size={26} aria-hidden="true" />
          <h3>Bộ thẻ này chưa bắt đầu lộ trình lặp lại ngắt quãng</h3>
          <p>
            Khi bắt đầu lộ trình (hoặc học đạt 100% Dễ), hệ thống sẽ tự động xếp lịch ôn theo chu kỳ
            khoa học <strong>1 → 3 → 7 → 14 → 30 → 60 ngày</strong> và lưu đầy đủ lịch sử từng ngày.
            Nếu bỏ lỡ ngày nào, mốc ôn sẽ tự động chuyển sang ngày tiếp theo.
          </p>
        </div>
      ) : (
        <div className="deck-roadmap-timeline-wrap">
          <ol className="deck-roadmap-timeline">
            {/* Past history: completed & rescheduled */}
            {roadmap.history.map((entry) => (
              <li key={entry.schedule_id} className={`deck-tl-item is-${entry.status}`}>
                <div className="deck-tl-node" aria-hidden="true">
                  {entry.status === 'completed' ? (
                    <Check size={13} strokeWidth={2.7} />
                  ) : (
                    <CornerUpRight size={13} />
                  )}
                </div>
                <div className="deck-tl-content">
                  <div className="deck-tl-top">
                    <span className="deck-tl-date">{formatFullDate(entry.scheduled_date)}</span>
                    <span className="dash-stage-pill">{entry.stage_label}</span>
                    {entry.shifted_from_date && (
                      <span className="dash-shifted-pill">
                        Dời từ {formatShortDate(entry.shifted_from_date)}
                      </span>
                    )}
                  </div>
                  <div className="deck-tl-desc">
                    {entry.status === 'completed' ? (
                      <span className="dash-day-sub is-completed">
                        Hoàn thành · {entry.easy_cards_count}/{entry.total_cards_count} Dễ (100%)
                      </span>
                    ) : (
                      <span className="dash-day-sub is-rescheduled">
                        Chưa hoàn thành ({entry.easy_cards_count}/{entry.total_cards_count} Dễ)
                        {entry.shifted_to_date
                          ? ` → Tự động chuyển sang ${formatFullDate(entry.shifted_to_date)}`
                          : ''}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            ))}

            {/* Current active milestone */}
            {roadmap.active && (
              <li className="deck-tl-item is-active">
                <div className="deck-tl-node" aria-hidden="true">
                  <CalendarClock size={13} />
                </div>
                <div className="deck-tl-content">
                  <div className="deck-tl-top">
                    <span className="deck-tl-date">
                      {roadmap.active.scheduled_date === todayIso
                        ? `Hôm nay (${formatFullDate(roadmap.active.scheduled_date)})`
                        : formatFullDate(roadmap.active.scheduled_date)}
                    </span>
                    <span className="dash-stage-pill">{roadmap.active.stage_label}</span>
                    <span className="deck-tl-current-tag">Mốc hiện tại</span>
                    {roadmap.active.shifted_from_date && (
                      <span className="dash-shifted-pill">
                        <CornerUpRight size={11} aria-hidden="true" /> Dời từ{' '}
                        {formatShortDate(roadmap.active.shifted_from_date)}
                      </span>
                    )}
                  </div>
                  <div className="deck-tl-progress-row">
                    <div className="dash-mini-track" aria-hidden="true">
                      <div
                        className="dash-mini-fill"
                        style={{ transform: `scaleX(${roadmap.active.progress_pct / 100})` }}
                      />
                    </div>
                    <span className="dash-deck-count">
                      {roadmap.active.easy_cards_count}/{roadmap.active.total_cards_count} Dễ (
                      {roadmap.active.progress_pct}%)
                    </span>
                  </div>
                </div>
              </li>
            )}

            {/* Projected future milestones */}
            {roadmap.upcoming.map((up) => (
              <li
                key={`proj-${up.stage_index}-${up.projected_date}`}
                className="deck-tl-item is-upcoming"
              >
                <div className="deck-tl-node" aria-hidden="true">
                  <Sparkles size={12} />
                </div>
                <div className="deck-tl-content">
                  <div className="deck-tl-top">
                    <span className="deck-tl-date">{formatFullDate(up.projected_date)}</span>
                    <span className="dash-stage-pill is-projected">{up.stage_label}</span>
                    <span className="deck-tl-proj-tag">Dự kiến</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>

          {roadmap.upcoming.length > 0 && (
            <p className="deck-tl-footnote">
              * Các ngày dự kiến sẽ tự động cập nhật tương ứng nếu bạn hoàn thành sớm hoặc dời lịch.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
