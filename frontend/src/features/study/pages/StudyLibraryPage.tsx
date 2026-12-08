import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Cloud, FileText, Plus, Search } from 'lucide-react';
import { useStudyContext } from '../studyContext';

export const StudyLibraryPage: React.FC = () => {
  const navigate = useNavigate();
  const { folders } = useStudyContext();
  const [searchQuery, setSearchQuery] = useState('');

  const allDecksByDate = useMemo(
    () =>
      folders
        .flatMap((folder) =>
          folder.files.map((vf) => ({
            id: vf.id,
            title: vf.name,
            folderName: folder.name,
            cardCount: vf.card_count,
            masteredCount: vf.mastered_count ?? 0,
            dueCount: vf.due_count ?? 0,
            progressPct: vf.progress_pct ?? 0,
            createdAt: vf.created_at,
            hasDrive: Boolean(vf.drive_file_id),
          })),
        )
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [folders],
  );

  const q = searchQuery.trim().toLowerCase();

  const grouped = useMemo(() => {
    const filtered = q
      ? allDecksByDate.filter(
          (d) =>
            d.title.toLowerCase().includes(q) || d.folderName.toLowerCase().includes(q),
        )
      : allDecksByDate;

    const groups: Array<{ dateLabel: string; items: typeof filtered }> = [];
    const todayKey = new Date().toLocaleDateString('vi-VN');
    for (const item of filtered) {
      const dt = new Date(item.createdAt);
      const rawDate = Number.isNaN(dt.getTime())
        ? 'Không rõ ngày'
        : dt.toLocaleDateString('vi-VN', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          });
      const dateLabel =
        !Number.isNaN(dt.getTime()) && dt.toLocaleDateString('vi-VN') === todayKey
          ? `Hôm nay (${rawDate})`
          : rawDate;
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.dateLabel === dateLabel) {
        lastGroup.items.push(item);
      } else {
        groups.push({ dateLabel, items: [item] });
      }
    }
    return groups;
  }, [allDecksByDate, q]);

  return (
    <div className="study-home-container">
      <div className="study-home-header">
        <div>
          <h2>Thư viện của bạn</h2>
          <p>{allDecksByDate.length} bộ thẻ ghi nhớ — sắp xếp theo ngày tạo mới nhất.</p>
        </div>
        <div className="study-home-actions">
          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => navigate('/study/create')}
          >
            <Plus size={14} /> Tạo bộ thẻ ghi nhớ
          </button>
        </div>
      </div>

      <div className="study-search-row">
        <div className="study-search-bar">
          <Search size={16} />
          <input
            type="search"
            aria-label="Lọc bộ thẻ trong thư viện"
            placeholder="Lọc bộ thẻ theo tên hoặc thư mục..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {grouped.length === 0 ? (
        <div className="study-home-empty">
          {q
            ? `Không tìm thấy bộ thẻ nào khớp "${searchQuery}".`
            : 'Chưa có bộ thẻ ghi nhớ nào. Bấm "Thẻ ghi nhớ" ở sidebar trái hoặc "Lưu vào thư mục" khi đọc PDF để tạo.'}
        </div>
      ) : (
        <div className="study-library-timeline">
          {grouped.map((group) => (
            <div key={group.dateLabel} className="study-library-date-group">
              <div className="study-library-date-label">{group.dateLabel}</div>
              <div className="study-library-deck-list">
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="study-library-deck-row"
                    onClick={() => navigate(`/study/file/${item.id}`)}
                  >
                    <span className="study-recent-icon-box" aria-hidden="true">
                      <FileText size={18} />
                    </span>
                    <span className="study-library-deck-main">
                      <strong className="study-recent-row-title">{item.title}</strong>
                      <span className="study-recent-row-meta">
                        {item.cardCount} thẻ · {item.folderName} · {item.masteredCount}/
                        {item.cardCount} đã thuộc
                      </span>
                    </span>
                    <span className="study-library-deck-right">
                      {item.dueCount > 0 && (
                        <span className="study-due-badge">{item.dueCount} cần ôn</span>
                      )}
                      {item.hasDrive && (
                        <span className="storage-badge gdrive">
                          <Cloud size={11} /> Drive
                        </span>
                      )}
                      <span className="study-progress-pct">{item.progressPct}%</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
