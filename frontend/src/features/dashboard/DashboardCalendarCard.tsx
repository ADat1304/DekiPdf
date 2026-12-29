import React, { useMemo } from 'react';
import { Check, ChevronLeft, ChevronRight, CornerUpRight, RefreshCw } from 'lucide-react';
import type {
  DashboardCalendar,
  DashboardCalendarDay,
  DashboardCalendarDayStatus,
} from '../../types/erd';

interface DashboardCalendarCardProps {
  calendar: DashboardCalendar | null;
  month: string; // YYYY-MM
  todayDate: string;
  selectedDate: string;
  hasError: boolean;
  onRetry: () => void;
  onSelectDate: (isoDate: string) => void;
  onChangeMonth: (nextMonth: string) => void;
  onJumpToday: () => void;
}

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function shiftMonth(monthStr: string, delta: number): string {
  const [yStr, mStr] = monthStr.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthTitle(monthStr: string): string {
  const [yStr, mStr] = monthStr.split('-');
  if (!yStr || !mStr) return monthStr;
  return `Tháng ${Number(mStr)} / ${yStr}`;
}

function getMondayWeekdayIndex(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const jsDay = new Date(y, m - 1, d).getDay(); // 0=Sun..6=Sat
  return (jsDay + 6) % 7; // 0=Mon..6=Sun
}

function describeDay(day: DashboardCalendarDay): string {
  const parts = day.date.split('-');
  const label = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : day.date;
  if (day.checked_in) return `${label}: Đã check-in (${day.completed_count} bài xong)`;
  if (day.rescheduled_count > 0) return `${label}: ${day.rescheduled_count} bài đã dời sang ngày sau`;
  if (day.scheduled_count > 0) return `${label}: ${day.scheduled_count} bài theo lịch`;
  if (day.projected_count > 0) return `${label}: ${day.projected_count} bài dự kiến ôn`;
  if (day.completed_count > 0) return `${label}: ${day.completed_count} bài đã hoàn thành`;
  return `${label}: Nghỉ ôn`;
}

/** One shape per status, so the calendar reads without telling the colors apart. */
const DayMark: React.FC<{ status: DashboardCalendarDayStatus }> = ({ status }) => {
  if (status === 'rest') return null;
  return (
    <span className={`dash-cal-mark is-${status}`} aria-hidden="true">
      {status === 'checked_in' || status === 'completed' ? (
        <Check size={11} strokeWidth={3.2} />
      ) : status === 'missed' ? (
        <CornerUpRight size={11} strokeWidth={3} />
      ) : null}
    </span>
  );
};

export const DashboardCalendarCard: React.FC<DashboardCalendarCardProps> = ({
  calendar,
  month,
  todayDate,
  selectedDate,
  hasError,
  onRetry,
  onSelectDate,
  onChangeMonth,
  onJumpToday,
}) => {
  // The answer for another month is not this month's: show bare days until the right one is here
  const loadedDays = calendar?.month === month ? calendar.days : null;
  const dates = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    return Array.from(
      { length: new Date(y, m, 0).getDate() },
      (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
    );
  }, [month]);
  const leadingBlanks = getMondayWeekdayIndex(dates[0]);

  const todayMonth = todayDate.slice(0, 7);
  const showTodayBtn = month !== todayMonth || selectedDate !== todayDate;

  return (
    <section className="dash-section-card dash-cal-card" aria-labelledby="dash-cal-heading">
      <div className="dash-section-header">
        <h2 id="dash-cal-heading" className="dash-section-title">
          Lịch học
        </h2>

        <div className="dash-cal-nav">
          {showTodayBtn && (
            <button type="button" className="btn-ghost-sm dash-cal-today-btn" onClick={onJumpToday}>
              Hôm nay
            </button>
          )}
          <button
            type="button"
            className="btn-icon dash-cal-nav-btn"
            aria-label="Tháng trước"
            onClick={() => onChangeMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft size={15} />
          </button>
          <span className="dash-cal-month-label">{formatMonthTitle(month)}</span>
          <button
            type="button"
            className="btn-icon dash-cal-nav-btn"
            aria-label="Tháng sau"
            onClick={() => onChangeMonth(shiftMonth(month, 1))}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      <div className="dash-cal-weekdays" aria-hidden="true">
        {WEEKDAY_HEADERS.map((lbl) => (
          <span key={lbl}>{lbl}</span>
        ))}
      </div>

      {hasError && !loadedDays ? (
        <div className="dash-empty-inline" role="alert">
          <p>Chưa tải được lịch của tháng này.</p>
          <button type="button" className="btn-secondary-sm" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : (
        <div className={`dash-cal-grid ${loadedDays ? '' : 'is-loading'}`} aria-busy={!loadedDays}>
          {Array.from({ length: leadingBlanks }).map((_, idx) => (
            <span key={`blank-${idx}`} className="dash-cal-blank" aria-hidden="true" />
          ))}

          {dates.map((date, idx) => {
            const day = loadedDays?.[idx];
            const status = day?.day_status ?? 'rest';
            const isSelected = date === selectedDate;
            return (
              <button
                key={date}
                type="button"
                className={`dash-cal-cell is-${status} ${date === todayDate ? 'is-today' : ''} ${
                  isSelected ? 'is-selected' : ''
                }`}
                aria-pressed={isSelected}
                aria-label={day ? describeDay(day) : undefined}
                title={day ? describeDay(day) : undefined}
                onClick={() => onSelectDate(date)}
              >
                <span className="dash-cal-day-num">{idx + 1}</span>
                <span className="dash-cal-dots">
                  <DayMark status={status} />
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="dash-cal-legend" aria-hidden="true">
        <span>
          <DayMark status="checked_in" /> Đã xong
        </span>
        <span>
          <DayMark status="missed" /> Đã dời
        </span>
        <span>
          <DayMark status="scheduled" /> Theo lịch
        </span>
        <span>
          <DayMark status="projected" /> Dự kiến
        </span>
      </div>
    </section>
  );
};
