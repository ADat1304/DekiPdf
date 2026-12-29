import React from 'react';
import {
  ArrowLeft,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  CornerUpRight,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { DashboardDayDetail as DashboardDayDetailData, DayScheduleItem } from '../../types/erd';

interface DashboardDayDetailProps {
  detail: DashboardDayDetailData | null;
  selectedDate: string;
  todayDate: string;
  hasError: boolean;
  onRetry: () => void;
  isMutating: boolean;
  onBackToToday: () => void;
  onOpenScheduleModal: () => void;
  onDeleteSchedule: (scheduleId: string, deckName: string) => Promise<void>;
  onOpenDeckRoadmap: (vocabFileId: string) => void;
}

function formatFullDate(iso: string): string {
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

function renderStatusSubtitle(item: DayScheduleItem): React.ReactNode {
  if (item.status === 'completed') {
    return (
      <span className="dash-day-sub is-completed">
        Đã hoàn thành · {item.easy_cards_count}/{item.total_cards} Dễ (100%)
      </span>
    );
  }
  if (item.status === 'rescheduled') {
    return (
      <span className="dash-day-sub is-rescheduled">
        <CornerUpRight size={12} aria-hidden="true" />
        Chưa xong ({item.easy_cards_count}/{item.total_cards} Dễ)
        {item.shifted_to_date ? ` → Chuyển sang ${formatShortDate(item.shifted_to_date)}` : ''}
      </span>
    );
  }
  if (item.is_projected || item.status === 'projected') {
    return (
      <span className="dash-day-sub is-projected">
        <Calendar size={12} aria-hidden="true" />
        Dự kiến ôn · {item.total_cards} thẻ
      </span>
    );
  }
  return (
    <span className="dash-day-sub is-scheduled">
      <CalendarClock size={12} aria-hidden="true" />
      Đã lên lịch · {item.total_cards} thẻ
      {item.shifted_from_date ? ` (dời từ ${formatShortDate(item.shifted_from_date)})` : ''}
    </span>
  );
}

export const DashboardDayDetail: React.FC<DashboardDayDetailProps> = ({
  detail,
  selectedDate,
  todayDate,
  hasError,
  onRetry,
  isMutating,
  onBackToToday,
  onOpenScheduleModal,
  onDeleteSchedule,
  onOpenDeckRoadmap,
}) => {
  const isFuture = selectedDate > todayDate;
  const heading = isFuture
    ? `Kế hoạch ngày ${formatFullDate(selectedDate)}`
    : `Lịch sử ngày ${formatFullDate(selectedDate)}`;

  return (
    <section className="dash-section-card dash-day-detail-card" aria-labelledby="dash-day-heading">
      <div className="dash-section-header dash-day-detail-header">
        <div className="dash-day-title-group">
          <button
            type="button"
            className="btn-ghost-sm dash-back-today-btn"
            onClick={onBackToToday}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Về hôm nay
          </button>
          <h1 id="dash-day-heading" className="dash-section-title">
            {heading}
          </h1>
          {detail && detail.relation === 'past' && (
            <span
              className={`dash-checkin-status ${detail.checked_in ? 'is-done' : 'is-pending'}`}
            >
              {detail.checked_in ? (
                <>
                  <CheckCircle2 size={13} aria-hidden="true" /> Đã check-in
                </>
              ) : (
                'Chưa check-in'
              )}
            </span>
          )}
        </div>

        {isFuture && (
          <button
            type="button"
            className="btn-primary-sm"
            disabled={isMutating}
            onClick={onOpenScheduleModal}
          >
            <Plus size={14} aria-hidden="true" /> Lên lịch bài mới
          </button>
        )}
      </div>

      {hasError ? (
        <div className="dash-empty-inline" role="alert">
          <p>Chưa tải được ngày {formatShortDate(selectedDate)}.</p>
          <button type="button" className="btn-secondary-sm" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : !detail ? (
        <div className="dash-empty-inline">Đang tải chi tiết ngày {formatShortDate(selectedDate)}...</div>
      ) : detail.items.length === 0 ? (
        <div className="dash-empty-roadmap">
          <Layers size={24} aria-hidden="true" />
          <h3>
            {isFuture
              ? `Chưa có bài nào dự kiến vào ngày ${formatShortDate(selectedDate)}`
              : `Ngày ${formatShortDate(selectedDate)} không có hoạt động nào trong lộ trình`}
          </h3>
          <p>
            {isFuture
              ? 'Bạn có thể chủ động lên lịch trước một bộ thẻ mới vào ngày này, hoặc tiếp tục học hôm nay để hệ thống tự xếp các mốc ôn kế tiếp.'
              : 'Các bộ thẻ hoàn thành hoặc bị dời lịch trong ngày sẽ được lưu lại đầy đủ tại đây.'}
          </p>
          {isFuture && (
            <div className="dash-empty-actions">
              <button
                type="button"
                className="btn-primary-sm"
                disabled={isMutating}
                onClick={onOpenScheduleModal}
              >
                <Plus size={14} aria-hidden="true" /> Lên lịch bài mới cho {formatShortDate(selectedDate)}
              </button>
            </div>
          )}
        </div>
      ) : (
        <ol className="dash-roadmap-list">
          {detail.items.map((item, idx) => (
            <li
              key={item.schedule_id || `${item.vocab_file_id}-${item.stage_index}-${idx}`}
              className={`dash-deck-row is-day-${item.status}`}
            >
              <div className="dash-step-num" aria-hidden="true">
                {item.status === 'completed' ? (
                  <Check size={14} strokeWidth={2.6} />
                ) : item.status === 'rescheduled' ? (
                  <CornerUpRight size={13} />
                ) : item.is_projected ? (
                  <Calendar size={13} />
                ) : (
                  idx + 1
                )}
              </div>

              <div className="dash-deck-body">
                <div className="dash-deck-title-row">
                  <button
                    type="button"
                    className="dash-deck-name-link"
                    onClick={() => onOpenDeckRoadmap(item.vocab_file_id)}
                    title="Xem lộ trình & lịch sử chi tiết của bộ thẻ này"
                  >
                    {item.deck_name}
                  </button>
                  <span
                    className={`dash-stage-pill ${item.is_projected ? 'is-projected' : ''}`}
                  >
                    {item.stage_label}
                  </span>
                  <span className="dash-folder-tag">{item.folder_name}</span>
                </div>
                {renderStatusSubtitle(item)}
              </div>

              <div className="dash-deck-actions">
                {item.can_remove && item.schedule_id && (
                  <button
                    type="button"
                    className="btn-icon dash-remove-deck-btn"
                    disabled={isMutating}
                    title="Hủy lịch bài mới này"
                    aria-label={`Hủy lịch ${item.deck_name}`}
                    onClick={() => void onDeleteSchedule(item.schedule_id as string, item.deck_name)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => onOpenDeckRoadmap(item.vocab_file_id)}
                >
                  <ExternalLink size={13} aria-hidden="true" /> Lộ trình thẻ
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
};
