import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Folder } from 'lucide-react';
import type { StudyOverview, VocabFolderWithProgress } from '../../types/erd';
import { fetchStudyOverview, getLocalDateIso } from '../../shared/api';
import { isStudyLearnPath } from '../../shared/utils/studyRoutes';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { StudySidebar } from './components/StudySidebar';
import type { StudyOutletContext } from './studyContext';

export const StudyLayout: React.FC = () => {
  const location = useLocation();
  const { recentDocs, refreshRecentDocs } = useDocuments();
  const { pushToast } = useToast();

  const [overview, setOverview] = useState<StudyOverview | null>(null);
  const [folders, setFolders] = useState<VocabFolderWithProgress[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const isLearnMode = useMemo(() => isStudyLearnPath(location.pathname), [location.pathname]);

  const refreshFolders = useCallback(async () => {
    void refreshRecentDocs(); // the header badge counts the cards in decks
    try {
      const data = await fetchStudyOverview(getLocalDateIso());
      setOverview(data);
      setFolders(data.folders);
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const f of data.folders) {
          if (next[f.id] === undefined) next[f.id] = true;
        }
        return next;
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải tổng quan học tập');
    }
  }, [pushToast, refreshRecentDocs]);

  useEffect(() => {
    void refreshFolders();
  }, [refreshFolders]);

  useEffect(() => {
    if (location.pathname === '/study') {
      void refreshFolders();
    }
  }, [location.pathname, refreshFolders]);

  const pdfDocsForImport = useMemo(
    () => recentDocs.filter((d) => !isManualDeckDoc(d)),
    [recentDocs],
  );

  const outletContext = useMemo<StudyOutletContext>(
    () => ({ overview, folders, pdfDocsForImport, refreshFolders }),
    [folders, overview, pdfDocsForImport, refreshFolders],
  );

  return (
    <div className={isLearnMode ? 'focus-learn-shell' : 'study-layout-grid'}>
      {!isLearnMode && mobileDrawerOpen && (
        <button
          type="button"
          className="mobile-drawer-backdrop"
          aria-label="Đóng danh sách thư mục"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}

      {!isLearnMode && (
        <StudySidebar
          folders={folders}
          expandedFolders={expandedFolders}
          onToggleFolder={(folderId) =>
            setExpandedFolders((prev) => ({
              ...prev,
              [folderId]: !(prev[folderId] ?? true),
            }))
          }
          onExpandFolder={(folderId) =>
            setExpandedFolders((prev) => ({ ...prev, [folderId]: true }))
          }
          pdfDocsForImport={pdfDocsForImport}
          mobileOpen={mobileDrawerOpen}
          onCloseMobile={() => setMobileDrawerOpen(false)}
          onRefreshFolders={refreshFolders}
        />
      )}

      <section className={isLearnMode ? 'focus-learn-screen' : 'study-screen'}>
        {!isLearnMode && (
          <div className="mobile-study-bar">
            <button
              type="button"
              className="btn-secondary-sm mobile-drawer-toggle-btn"
              onClick={() => setMobileDrawerOpen(true)}
            >
              <Folder size={14} /> Thư mục &amp; Menu
            </button>
          </div>
        )}
        <Outlet context={outletContext} />
      </section>
    </div>
  );
};

export default StudyLayout;
