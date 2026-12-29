import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Folder } from 'lucide-react';
import type { VocabFolderWithProgress } from '../../types/erd';
import { fetchStudyOverview, getLocalDateIso } from '../../shared/api';
import { inertIf } from '../../shared/utils/keyboard';
import { isStudyLearnPath } from '../../shared/utils/studyRoutes';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { StudySidebar } from './components/StudySidebar';
import type { StudyLoadStatus, StudyOutletContext } from './studyContext';

export const StudyLayout: React.FC = () => {
  const location = useLocation();
  const { recentDocs, refreshRecentDocs } = useDocuments();
  const { pushToast } = useToast();

  const [status, setStatus] = useState<StudyLoadStatus>('loading');
  const hasLoadedRef = useRef(false);
  const [folders, setFolders] = useState<VocabFolderWithProgress[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const drawerToggleRef = useRef<HTMLButtonElement | null>(null);

  const isLearnMode = useMemo(() => isStudyLearnPath(location.pathname), [location.pathname]);

  const refreshFolders = useCallback(async () => {
    void refreshRecentDocs(); // the header badge counts the cards in decks
    try {
      const data = await fetchStudyOverview(getLocalDateIso());
      setFolders(data.folders);
      setStatus('ready');
      hasLoadedRef.current = true;
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const f of data.folders) {
          if (next[f.id] === undefined) next[f.id] = true;
        }
        return next;
      });
    } catch (err) {
      if (!hasLoadedRef.current) {
        setStatus('error'); // the page says so, with a retry button
        return;
      }
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải tổng quan học tập');
    }
  }, [pushToast, refreshRecentDocs]);

  const isHome = location.pathname === '/study';
  const hasStartedRef = useRef(false);
  useEffect(() => {
    if (hasStartedRef.current && !isHome) return;
    hasStartedRef.current = true;
    void refreshFolders();
  }, [isHome, refreshFolders]);

  const closeDrawer = useCallback(() => {
    setMobileDrawerOpen(false);
    // The button sits behind the drawer until this render is done
    requestAnimationFrame(() => drawerToggleRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeDrawer();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeDrawer, mobileDrawerOpen]);

  const pdfDocsForImport = useMemo(
    () => recentDocs.filter((d) => !isManualDeckDoc(d)),
    [recentDocs],
  );

  const outletContext = useMemo<StudyOutletContext>(
    () => ({ folders, status, pdfDocsForImport, refreshFolders }),
    [folders, pdfDocsForImport, refreshFolders, status],
  );

  return (
    <div className={isLearnMode ? 'focus-learn-shell' : 'study-layout-grid'}>
      {!isLearnMode && mobileDrawerOpen && (
        <button
          type="button"
          className="mobile-drawer-backdrop"
          aria-label="Đóng danh sách thư mục"
          onClick={closeDrawer}
        />
      )}

      {!isLearnMode && (
        <StudySidebar
          folders={folders}
          status={status}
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
          onCloseMobile={closeDrawer}
          onRefreshFolders={refreshFolders}
        />
      )}

      <section
        className={isLearnMode ? 'focus-learn-screen' : 'study-screen'}
        {...inertIf(mobileDrawerOpen && !isLearnMode)}
      >
        {!isLearnMode && (
          <div className="mobile-study-bar">
            <button
              ref={drawerToggleRef}
              type="button"
              className="btn-secondary-sm mobile-drawer-toggle-btn"
              onClick={() => setMobileDrawerOpen(true)}
            >
              <Folder size={14} /> Thư mục
            </button>
          </div>
        )}
        <Outlet context={outletContext} />
      </section>
    </div>
  );
};

export default StudyLayout;
