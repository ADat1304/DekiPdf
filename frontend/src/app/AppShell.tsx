import React, { useRef } from 'react';
import { matchPath, Outlet, useLocation, useNavigate } from 'react-router';
import {
  ArrowLeft,
  BookOpen,
  FileText,
  Flame,
  GraduationCap,
  Home,
  LogOut,
  Settings,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from './providers/AuthProvider';
import { isManualDeckDoc, useDocuments } from './providers/DocumentsProvider';
import { BrandMark, BrandWordmark } from '../shared/components/BrandLogo';
import { ThemeToggleButton } from '../shared/components/ThemeToggleButton';
import { SlidingPillTabs } from '../shared/components/SlidingPillTabs';
import { useGoBack } from '../shared/hooks/useGoBack';
import { isStudyLearnPath } from '../shared/utils/studyRoutes';
import { NotebookModal } from '../features/library/NotebookModal';
import { SaveToFolderModal } from '../features/library/SaveToFolderModal';
import { NOTEBOOK_ACCEPT } from '../shared/utils/notebookFiles';

type AppTab = 'dashboard' | 'reader' | 'review' | 'study' | 'settings';

export const AppShell: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const goBackOrFallback = useGoBack();

  const { currentUser, backendInfo, logout } = useAuth();
  const {
    recentDocs,
    activeDoc,
    activeDocStats,
    isUploadingPdf,
    openFiles,
    notebookFiles,
    createNotebook,
    closeNotebook,
    clearActiveDoc,
    refreshRecentDocs,
  } = useDocuments();

  const activeTab: AppTab = location.pathname.startsWith('/dashboard')
    ? 'dashboard'
    : location.pathname.startsWith('/settings')
      ? 'settings'
      : location.pathname.startsWith('/study')
        ? 'study'
        : location.pathname.startsWith('/review')
          ? 'review'
          : 'reader';

  const isStudyLearnMode =
    isStudyLearnPath(location.pathname) || location.pathname === '/dashboard/synthesis';
  const isReaderRoute = /^\/(reader|board)\//.test(location.pathname);
  const hasSelectedPdf = Boolean(activeDoc && !isManualDeckDoc(activeDoc));
  const totalSavedFlashcards = recentDocs.reduce((sum, d) => sum + d.draft_count, 0);

  // Only show the sub-header Back bar on child routes of top-level sections (/dashboard, /library, /study)
  const parentRoute = (() => {
    const p = location.pathname;
    if (p === '/dashboard' || p === '/library' || p === '/study' || p === '/settings') return null;
    if (p.startsWith('/study/')) return '/study';
    if (isReaderRoute) return '/library';
    const reviewMatch = matchPath('/review/:docId', p);
    if (reviewMatch?.params.docId) {
      return isManualDeckDoc(activeDoc) ? '/library' : `/reader/${reviewMatch.params.docId}`;
    }
    return null;
  })();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await openFiles(files);
  };

  const handleGoReader = () => {
    if (activeDoc && !isManualDeckDoc(activeDoc)) {
      navigate(`/reader/${activeDoc.id}`);
    } else {
      navigate('/library');
    }
  };

  const handleGoHome = async () => {
    clearActiveDoc();
    navigate('/library');
    await refreshRecentDocs();
  };

  const handleToggleSettings = () => {
    if (activeTab === 'settings') {
      goBackOrFallback('/dashboard');
    } else {
      navigate('/settings');
    }
  };

  if (!currentUser) return null;

  return (
    <div className={`app-shell ${isStudyLearnMode ? 'focus-mode' : ''}`}>
      {!isStudyLearnMode && (
        <header className={`top-navbar ${isReaderRoute ? 'is-reader-route' : ''}`}>
          {isReaderRoute && (
            <div className="mobile-reader-header-left">
              <button
                type="button"
                className="btn-icon mobile-reader-back-btn"
                onClick={() => void handleGoHome()}
                aria-label="Quay về danh sách tài liệu"
                title="Quay về danh sách tài liệu"
              >
                <ArrowLeft size={16} />
              </button>
              <span
                className="mobile-reader-doc-title"
                title={activeDoc?.file_name || activeDoc?.title || 'Đọc PDF'}
              >
                {activeDoc?.title || 'Đọc PDF'}
              </span>
            </div>
          )}
          <div className="brand-block">
            <BrandMark />
            <div>
              <div className="brand-title">
                <BrandWordmark />
              </div>
              <div className="brand-sub">
                {backendInfo
                  ? `DB: ${backendInfo.db.toUpperCase()} · Storage: ${backendInfo.storage === 'r2' ? 'Cloudflare R2' : 'Local'}`
                  : 'PDF English Flashcard Studio'}
              </div>
            </div>
          </div>

          <nav className="main-tabs" aria-label="Điều hướng chính">
            <SlidingPillTabs
              ariaLabel="Chuyển khu vực làm việc"
              activeId={
                activeTab === 'dashboard'
                  ? 'dashboard'
                  : activeTab === 'study'
                    ? 'study'
                    : activeTab === 'settings'
                      ? null
                      : 'reader'
              }
              onChange={(id) => {
                if (id === 'dashboard') navigate('/dashboard');
                else if (id === 'study') navigate('/study');
                else handleGoReader();
              }}
              items={[
                {
                  id: 'dashboard',
                  label: (
                    <>
                      <Flame size={15} /> Tổng quan
                    </>
                  ),
                },
                {
                  id: 'reader',
                  label: (
                    <>
                      <BookOpen size={15} /> Đọc PDF &amp; Đánh dấu
                    </>
                  ),
                  badge: hasSelectedPdf ? `${activeDocStats.flaggedCount} cờ` : undefined,
                },
                {
                  id: 'study',
                  label: (
                    <>
                      <GraduationCap size={15} /> Học Flashcard
                    </>
                  ),
                  badge: activeDoc ? activeDocStats.draftCount : totalSavedFlashcards,
                },
              ]}
            />
          </nav>

          <div className="header-actions">
            {activeDoc && (
              <>
                <button
                  type="button"
                  className="btn-ghost-sm header-docs-btn"
                  onClick={() => void handleGoHome()}
                  aria-label="Quay về danh sách tài liệu"
                  title="Quay về danh sách tài liệu đã lưu"
                >
                  <Home size={14} /> <span className="header-docs-label">Tài liệu</span>
                </button>
                <span className="active-doc-pill" title={activeDoc.file_name}>
                  <FileText size={14} /> {activeDoc.title}
                </span>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept={NOTEBOOK_ACCEPT}
              multiple
              hidden
              onChange={(e) => void handleFileChange(e)}
            />
            <button
              type="button"
              className="btn-secondary-sm header-upload-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingPdf}
            >
              <Upload size={14} /> {isUploadingPdf ? 'Đang xử lý...' : 'Mở PDF'}
            </button>
            <ThemeToggleButton />
            <button
              type="button"
              className={`btn-icon header-settings-btn ${activeTab === 'settings' ? 'active' : ''}`}
              aria-label="Cài đặt"
              title="Cài đặt ứng dụng"
              onClick={handleToggleSettings}
            >
              <Settings size={16} />
            </button>
            <span className="user-account-pill" title={currentUser.email}>
              {currentUser.avatar_url ? (
                <img src={currentUser.avatar_url} alt="" className="user-avatar-img" />
              ) : (
                <UserIcon size={13} />
              )}
              <span className="user-account-name">{currentUser.display_name}</span>
            </span>
            <button
              type="button"
              className="btn-icon header-logout-btn"
              aria-label="Đăng xuất"
              title="Đăng xuất"
              onClick={logout}
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>
      )}

      {!isStudyLearnMode && parentRoute && (
        <div className={`sub-back-bar ${isReaderRoute ? 'is-reader-route' : ''}`}>
          <button
            type="button"
            className="sub-back-btn"
            aria-label="Quay lại trang trước"
            title="Quay lại trang trước"
            onClick={() => navigate(parentRoute)}
          >
            <ArrowLeft size={14} />
            <span>Quay lại</span>
          </button>
        </div>
      )}

      <main className={`app-main ${isStudyLearnMode ? 'app-main-focus' : ''}`}>
        <Outlet />
      </main>

      <SaveToFolderModal />
      {notebookFiles && (
        <NotebookModal
          initialFiles={notebookFiles}
          onSubmit={(parts, { name }) => createNotebook(parts, name)}
          onClose={closeNotebook}
        />
      )}

      {!isStudyLearnMode && (
        <nav className="mobile-bottom-nav" aria-label="Điều hướng chính">
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => navigate('/dashboard')}
          >
            <Flame size={18} />
            <span>Tổng quan</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'reader' || activeTab === 'review' ? 'active' : ''}`}
            onClick={handleGoReader}
          >
            <BookOpen size={18} />
            <span>Đọc PDF</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'study' ? 'active' : ''}`}
            onClick={() => navigate('/study')}
          >
            <GraduationCap size={18} />
            <span>Flashcard</span>
            {(activeDoc ? activeDocStats.draftCount : totalSavedFlashcards) > 0 && (
              <span className="mobile-nav-badge">
                {activeDoc ? activeDocStats.draftCount : totalSavedFlashcards}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={handleToggleSettings}
          >
            <Settings size={18} />
            <span>Cài đặt</span>
          </button>
        </nav>
      )}
    </div>
  );
};
