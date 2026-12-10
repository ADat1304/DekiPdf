import React, { useMemo } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import type { DashboardCalendar, DashboardCalendarDay } from '../../types/erd';

interface DashboardCalendarCardProps {
  calendar: DashboardCalendar | null;
  month: string; // YYYY-MM
  todayDate: string;
  selectedDate: string;
  isLoading: boolean;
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
  if (day.projected_count > 0) return `${label}: ${day.projected_count} bài dự kiến ôn (SRS)`;
  if (day.completed_count > 0) return `${label}: ${day.completed_count} bài đã hoàn thành`;
  return `${label}: Nghỉ ôn`;
}

export const DashboardCalendarCard: React.FC<DashboardCalendarCardProps> = ({
  calendar,
  month,
  todayDate,
  selectedDate,
  isLoading,
  onSelectDate,
  onChangeMonth,
  onJumpToday,
}) => {
  const leadingBlanks = useMemo(() => {
    const firstDay = calendar?.days[0]?.date ?? `${month}-01`;
    return getMondayWeekdayIndex(firstDay);
  }, [calendar?.days, month]);

  const todayMonth = todayDate.slice(0, 7);
  const showTodayBtn = month !== todayMonth || selectedDate !== todayDate;

  return (
    <section className="dash-section-card dash-cal-card" aria-labelledby="dash-cal-heading">
      <div className="dash-section-header">
        <div className="dash-cal-title-wrap">
          <Calendar size={16} className="dash-header-icon" aria-hidden="true" />
          <h2 id="dash-cal-heading" className="dash-section-title">
            Lịch học theo ngày
          </h2>
        </div>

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

      <div className={`dash-cal-grid ${isLoading ? 'is-loading' : ''}`} role="grid">
        {Array.from({ length: leadingBlanks }).map((_, idx) => (
          <span key={`blank-${idx}`} className="dash-cal-blank" aria-hidden="true" />
        ))}

        {(calendar?.days ?? []).map((day) => {
          const dayNum = Number(day.date.split('-')[2]);
          const isSelected = day.date === selectedDate;
          return (
            <button
              key={day.date}
              type="button"
              className={`dash-cal-cell is-${day.day_status} ${day.is_today ? 'is-today' : ''} ${
                isSelected ? 'is-selected' : ''
              }`}
              aria-pressed={isSelected}
              title={describeDay(day)}
              onClick={() => onSelectDate(day.date)}
            >
              <span className="dash-cal-day-num">{dayNum}</span>
              <span className="dash-cal-dots" aria-hidden="true">
                {day.day_status !== 'rest' && (
                  <span className={`dash-cal-dot is-${day.day_status}`} />
                )}
              </span>
            </button>
          );
        })}
      </div>

      <div className="dash-cal-legend" aria-label="Chú thích lịch">
        <span>
          <i className="dash-cal-dot is-checked_in" /> Đã xong
        </span>
        <span>
          <i className="dash-cal-dot is-missed" /> Đã dời
        </span>
        <span>
          <i className="dash-cal-dot is-scheduled" /> Theo lịch
        </span>
        <span>
          <i className="dash-cal-dot is-projected" /> Dự kiến SRS
        </span>
      </div>
    </section>
  );
};
