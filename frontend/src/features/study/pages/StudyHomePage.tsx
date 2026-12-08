import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ChevronLeft, ChevronRight, Layers, Plus, Search } from 'lucide-react';
import { useStudyContext } from '../studyContext';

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

export const StudyHomePage: React.FC = () => {
  const navigate = useNavigate();
  const { overview, folders } = useStudyContext();

  const [homeSearch, setHomeSearch] = useState('');
  const [jumpScroll, setJumpScroll] = useState({
    active: 0,
    maxIndex: 0,
    canPrev: false,
    canNext: false,
  });
  const jumpTrackRef = useRef<HTMLDivElement | null>(null);

  const baseDecks = useMemo(() => {
    const recentFromOverview = (overview?.recent_decks ?? [])
      .filter((item) => item.kind === 'vocab_file')
      .map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        total_cards: item.total_cards,
        mastered_count: item.mastered_count,
        due_count: item.due_count,
        progress_pct: item.progress_pct,
        last_opened_at: item.last_opened_at,
      }));
    if (recentFromOverview.length > 0) return recentFromOverview;

    return folders.flatMap((folder) =>
      folder.files.map((vf) => ({
        id: vf.id,
        title: vf.name,
        subtitle: folder.name,
        total_cards: vf.card_count,
        mastered_count: vf.mastered_count ?? 0,
        due_count: vf.due_count ?? 0,
        progress_pct: vf.progress_pct ?? 0,
        last_opened_at: vf.updated_at,
      })),
    );
  }, [folders, overview?.recent_decks]);

  const q = homeSearch.trim().toLowerCase();
  const filteredDecks = useMemo(() => {
    if (!q) return baseDecks;
    return baseDecks.filter(
      (d) => d.title.toLowerCase().includes(q) || d.subtitle.toLowerCase().includes(q),
    );
  }, [baseDecks, q]);

  const jumpDecks = useMemo(() => filteredDecks.slice(0, 6), [filteredDecks]);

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
            aria-label="Tìm kiếm bộ thẻ ghi nhớ hoặc thư mục"
            placeholder="Tìm kiếm bộ thẻ ghi nhớ hoặc thư mục..."
            value={homeSearch}
            onChange={(e) => {
              setHomeSearch(e.target.value);
              jumpTrackRef.current?.scrollTo({ left: 0 });
            }}
          />
        </div>
        <button
          type="button"
          className="btn-primary-sm"
          onClick={() => navigate('/study/create')}
        >
          <Plus size={14} /> Tạo bộ thẻ
        </button>
      </div>

      <div className="study-home-section">
        <h2 className="study-section-heading">Tiếp tục học</h2>
        {jumpDecks.length === 0 ? (
          <div className="study-home-empty">
            {q
              ? `Không tìm thấy bộ thẻ nào khớp "${homeSearch}".`
              : 'Chưa có bộ thẻ ghi nhớ nào. Bấm "Thẻ ghi nhớ" ở sidebar trái hoặc "Lưu vào thư mục" khi đọc PDF để tạo bộ thẻ đầu tiên.'}
          </div>
        ) : (
          <div className="study-jump-carousel-wrap">
            <div
              ref={jumpTrackRef}
              className="study-jump-track"
              onScroll={syncJumpScroll}
            >
              {jumpDecks.map((item) => (
                <div key={item.id} className="study-jump-card">
                  <div className="study-jump-card-body">
                    <h3 className="study-jump-title">{item.title}</h3>
                    <div
                      className="study-jump-progress-bar"
                      aria-label={`Tiến độ ${item.progress_pct}%`}
                    >
                      <div
                        className="study-jump-progress-fill"
                        style={{
                          width: `${Math.max(item.progress_pct, item.total_cards > 0 ? 4 : 0)}%`,
                        }}
                      />
                    </div>
                    <p className="study-jump-meta">
                      {item.progress_pct}% đã thuộc · {item.mastered_count}/{item.total_cards} thẻ
                      {item.due_count > 0 ? ` · ${item.due_count} cần ôn` : ''}
                    </p>
                    <button
                      type="button"
                      className="study-jump-cta"
                      onClick={() => navigate(`/study/file/${item.id}`)}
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
              ))}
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
                <div className="study-jump-dots" role="tablist" aria-label="Chọn vị trí cuộn">
                  {Array.from({ length: jumpScroll.maxIndex + 1 }, (_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      aria-label={`Trang ${idx + 1}`}
                      className={`study-jump-dot ${idx === jumpScroll.active ? 'active' : ''}`}
                      onClick={() => scrollJumpTo(idx)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {filteredDecks.length > 0 && (
        <div className="study-home-section">
          <h2 className="study-section-heading">Gần đây</h2>
          <div className="study-recents-list-grid">
            {filteredDecks.map((item) => (
              <button
                key={item.id}
                type="button"
                className="study-recent-row"
                onClick={() => navigate(`/study/file/${item.id}`)}
              >
                <span className="study-recent-icon-box" aria-hidden="true">
                  <Layers size={18} />
                </span>
                <span className="study-recent-row-text">
                  <strong className="study-recent-row-title">{item.title}</strong>
                  <span className="study-recent-row-meta">
                    {item.total_cards} thẻ · {item.subtitle}
                    {item.last_opened_at ? ` · ${formatRelativeTime(item.last_opened_at)}` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
