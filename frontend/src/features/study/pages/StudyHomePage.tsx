import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronLeft, ChevronRight, Layers, Plus, Search } from 'lucide-react';
import type { VocabFileWithProgress } from '../../../types/erd';
import { getLocalDateIso } from '../../../shared/api';
import { StudyLoadState } from '../components/StudyLoadState';
import { useStudyContext } from '../studyContext';

function formatShortIsoDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const normalized = /([zZ]|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const ts = Date.parse(normalized);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return 'Hôm qua';
  if (diffDay < 30) return `${diffDay} ngày trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
}

function describeProgress(vf: VocabFileWithProgress, todayIso: string): { pct: number; text: string } {
  if (vf.card_count === 0) return { pct: 0, text: 'Chưa có thẻ nào' };
  const next = vf.next_review_date;
  const stage = vf.stage_label;
  if (next && next > todayIso && (vf.srs_stage ?? 0) >= 1) {
    return {
      pct: 100,
      text: `Đã ôn · Hẹn ôn ${formatShortIsoDate(next)}${stage ? ` (${stage})` : ''}`,
    };
  }
  const pct = vf.daily_progress_pct ?? 0;
  const today = `${vf.easy_today_count ?? 0}/${vf.card_count} Dễ hôm nay`;
  if (!next) return { pct, text: `${today} · Chưa lên lộ trình` };
  if (next > todayIso) return { pct, text: `${today} · Hẹn học ${formatShortIsoDate(next)}` };
  return { pct, text: stage ? `${today} · ${stage}` : today };
}

export const StudyHomePage: React.FC = () => {
  const navigate = useNavigate();
  const { folders, status, refreshFolders } = useStudyContext();

  const [homeSearch, setHomeSearch] = useState('');
  const [jumpScroll, setJumpScroll] = useState({
    active: 0,
    maxIndex: 0,
    canPrev: false,
    canNext: false,
  });
  const jumpTrackRef = useRef<HTMLDivElement | null>(null);

  const todayIso = useMemo(() => getLocalDateIso(), []);

  // Every deck, last opened first; decks never opened come after
  const allDecks = useMemo(
    () =>
      folders
        .flatMap((folder) => folder.files.map((file) => ({ file, folderName: folder.name })))
        .sort((a, b) =>
          (b.file.last_opened_at ?? '').localeCompare(a.file.last_opened_at ?? ''),
        ),
    [folders],
  );

  const q = homeSearch.trim().toLowerCase();
  const jumpDecks = useMemo(
    () => (q ? [] : allDecks.filter((d) => d.file.last_opened_at).slice(0, 6)),
    [allDecks, q],
  );
  const listDecks = useMemo(
    () =>
      q
        ? allDecks.filter(
            (d) =>
              d.file.name.toLowerCase().includes(q) || d.folderName.toLowerCase().includes(q),
          )
        : allDecks.slice(jumpDecks.length),
    [allDecks, jumpDecks.length, q],
  );

  const syncJumpScroll = useCallback(() => {
    const el = jumpTrackRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll <= 2) {
      setJumpScroll({ active: 0, maxIndex: 0, canPrev: false, canNext: false });
      return;
    }
    const firstCard = el.children[0] as HTMLElement | undefined;
    const step =
      firstCard && firstCard.offsetWidth > 0 ? firstCard.offsetWidth + 16 : el.clientWidth;
    const maxIndex = Math.max(1, Math.ceil(maxScroll / step));
    const atEnd = el.scrollLeft >= maxScroll - 2;
    const active = atEnd ? maxIndex : Math.min(maxIndex, Math.round(el.scrollLeft / step));
    setJumpScroll({
      active,
      maxIndex,
      canPrev: el.scrollLeft > 2,
      canNext: !atEnd,
    });
  }, []);

  useEffect(() => {
    const el = jumpTrackRef.current;
    if (!el) return;
    syncJumpScroll();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncJumpScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [jumpDecks.length, syncJumpScroll]);

  const scrollJumpTo = (idx: number) => {
    const el = jumpTrackRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const safeIdx = Math.max(0, Math.min(jumpScroll.maxIndex, idx));
    const firstCard = el.children[0] as HTMLElement | undefined;
    const step =
      firstCard && firstCard.offsetWidth > 0 ? firstCard.offsetWidth + 16 : el.clientWidth;
    const targetLeft =
      safeIdx >= jumpScroll.maxIndex ? maxScroll : Math.min(safeIdx * step, maxScroll);
    el.scrollTo({ left: targetLeft, behavior: 'smooth' });
  };

  return (
    <div className="study-home-container">
      <div className="study-search-row">
        <div className="study-search-bar">
          <Search size={16} />
          <input
            type="search"
            aria-label="Tìm bộ thẻ hoặc thư mục"
            placeholder="Tìm bộ thẻ hoặc thư mục..."
            value={homeSearch}
            onChange={(e) => setHomeSearch(e.target.value)}
          />
        </div>
        <div className="study-search-actions">
          <button
            type="button"
            className="btn-primary-sm study-create-deck-btn"
            onClick={() => navigate('/study/create')}
          >
            <Plus size={14} />
            <span>Tạo bộ thẻ</span>
          </button>
        </div>
      </div>

      {status !== 'ready' ? (
        <StudyLoadState status={status} onRetry={refreshFolders} />
      ) : allDecks.length === 0 ? (
        <div className="study-home-empty">
          Chưa có bộ thẻ nào. Bấm "Tạo bộ thẻ" ở trên, hoặc "Lưu vào thư mục" khi đọc PDF.
        </div>
      ) : (
        <>
          {jumpDecks.length > 0 && (
            <div className="study-home-section">
              <h2 className="study-section-heading">Tiếp tục học</h2>
              <div className="study-jump-carousel-wrap">
                <div ref={jumpTrackRef} className="study-jump-track" onScroll={syncJumpScroll}>
                  {jumpDecks.map(({ file, folderName }) => {
                    const progress = describeProgress(file, todayIso);
                    return (
                      <div key={file.id} className="study-jump-card">
                        <div className="study-jump-card-body">
                          <h3 className="study-jump-title">{file.name}</h3>
                          <div className="study-jump-progress-bar" aria-hidden="true">
                            <div
                              className="study-jump-progress-fill"
                              style={{ width: `${progress.pct}%` }}
                            />
                          </div>
                          <p className="study-jump-meta">
                            {progress.text}
                            <br />
                            {folderName} · {formatRelativeTime(file.last_opened_at)}
                          </p>
                          <button
                            type="button"
                            className="study-jump-cta"
                            aria-label={`Tiếp tục ${file.name}`}
                            onClick={() => navigate(`/study/file/${file.id}`)}
                          >
                            Tiếp tục
                          </button>
                        </div>
                        <div className="study-jump-art" aria-hidden="true">
                          <div className="study-art-card study-art-card-back" />
                          <div className="study-art-card study-art-card-front">
                            <span className="study-art-line short" />
                            <span className="study-art-line" />
                            <span className="study-art-dot" />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {jumpScroll.maxIndex > 0 && (
                  <>
                    {jumpScroll.canPrev && (
                      <button
                        type="button"
                        className="study-jump-arrow prev"
                        aria-label="Bộ thẻ trước"
                        onClick={() => scrollJumpTo(jumpScroll.active - 1)}
                      >
                        <ChevronLeft size={18} />
                      </button>
                    )}
                    {jumpScroll.canNext && (
                      <button
                        type="button"
                        className="study-jump-arrow next"
                        aria-label="Bộ thẻ tiếp theo"
                        onClick={() => scrollJumpTo(jumpScroll.active + 1)}
                      >
                        <ChevronRight size={18} />
                      </button>
                    )}
                    {/* Shows the position only: the arrows and the scroll do the moving */}
                    <div className="study-jump-dots" aria-hidden="true">
                      {Array.from({ length: jumpScroll.maxIndex + 1 }, (_, idx) => (
                        <span
                          key={idx}
                          className={`study-jump-dot ${idx === jumpScroll.active ? 'active' : ''}`}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {q && listDecks.length === 0 && (
            <div className="study-home-empty">Không tìm thấy bộ thẻ nào khớp "{homeSearch}".</div>
          )}

          {listDecks.length > 0 && (
            <div className="study-home-section">
              <h2 className="study-section-heading">
                {q
                  ? `${listDecks.length} bộ thẻ khớp`
                  : jumpDecks.length > 0
                    ? 'Bộ thẻ khác'
                    : 'Bộ thẻ của bạn'}
              </h2>
              <div className="study-recents-list-grid">
                {listDecks.map(({ file, folderName }) => (
                  <Link key={file.id} className="study-recent-row" to={`/study/file/${file.id}`}>
                    <span className="study-recent-icon-box" aria-hidden="true">
                      <Layers size={18} />
                    </span>
                    <span className="study-recent-row-text">
                      <strong className="study-recent-row-title">{file.name}</strong>
                      <span className="study-recent-row-meta">
                        {file.card_count} thẻ · {folderName}
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
