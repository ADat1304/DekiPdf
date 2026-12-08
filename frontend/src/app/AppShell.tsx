import React, { useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import {
  ArrowLeft,
  BookOpen,
  FileText,
  GraduationCap,
  Home,
  LogOut,
  Settings,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from './providers/AuthProvider';
import { isManualDeckDoc, useDocuments } from './providers/DocumentsProvider';
import { ThemeToggleButton } from '../shared/components/ThemeToggleButton';
import { hasHistoryBack, useGoBack } from '../shared/hooks/useGoBack';
import { isStudyLearnPath } from '../shared/utils/studyRoutes';
import { SaveToFolderModal } from '../features/library/SaveToFolderModal';

type AppTab = 'reader' | 'review' | 'study' | 'settings';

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
    uploadAndOpenPdf,
    clearActiveDoc,
    refreshRecentDocs,
  } = useDocuments();

  const activeTab: AppTab = location.pathname.startsWith('/settings')
    ? 'settings'
    : location.pathname.startsWith('/study')
      ? 'study'
      : location.pathname.startsWith('/review')
        ? 'review'
        : 'reader';

  const isStudyLearnMode = isStudyLearnPath(location.pathname);
  const hasSelectedPdf = Boolean(activeDoc && !isManualDeckDoc(activeDoc));
  const totalSavedFlashcards = recentDocs.reduce((sum, d) => sum + d.draft_count, 0);
  const canGoBack = hasHistoryBack();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await uploadAndOpenPdf(buffer, file.name);
    e.target.value = '';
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
      goBackOrFallback('/library');
    } else {
      navigate('/settings');
    }
  };

  if (!currentUser) return null;

  return (
    <div className={`app-shell ${isStudyLearnMode ? 'focus-mode' : ''}`}>
      {!isStudyLearnMode && (
        <header className="top-navbar">
          <div className="brand-block">
            <div className="brand-logo">DP</div>
            <div>
              <div className="brand-title">DekiPdf</div>
              <div className="brand-sub">
                {backendInfo
                  ? `DB: ${backendInfo.db.toUpperCase()} · Storage: ${backendInfo.storage === 'gdrive' ? 'Google Drive' : 'Local'}`
                  : 'PDF English Flashcard Studio'}
              </div>
            </div>
          </div>

          <nav className="main-tabs">
            <button
              type="button"
              className={`main-tab-btn ${activeTab === 'reader' ? 'active' : ''}`}
              onClick={handleGoReader}
            >
              <BookOpen size={15} />
              Đọc PDF &amp; Đánh dấu
              {hasSelectedPdf && <span className="tab-badge">{activeDocStats.flaggedCount} cờ</span>}
            </button>
            <button
              type="button"
              className={`main-tab-btn ${activeTab === 'study' ? 'active' : ''}`}
              onClick={() => navigate('/study')}
            >
              <GraduationCap size={15} />
              Học Flashcard
              <span className="tab-badge">
                {activeDoc ? activeDocStats.draftCount : totalSavedFlashcards}
              </span>
            </button>
          </nav>

          <div className="header-actions">
            {activeDoc && (
              <>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => void handleGoHome()}
                  title="Quay về danh sách tài liệu đã lưu"
                >
                  <Home size={14} /> Tài liệu
                </button>
                <span className="active-doc-pill" title={activeDoc.file_name}>
                  <FileText size={14} /> {activeDoc.title}
                </span>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              hidden
              onChange={(e) => void handleFileChange(e)}
            />
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploadingPdf}
            >
              <Upload size={14} /> {isUploadingPdf ? 'Đang xử lý...' : 'Mở PDF'}
            </button>
            <ThemeToggleButton />
            <button
              type="button"
              className={`btn-icon ${activeTab === 'settings' ? 'active' : ''}`}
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
              className="btn-icon"
              aria-label="Đăng xuất"
              title="Đăng xuất"
              onClick={logout}
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>
      )}

      {!isStudyLearnMode && canGoBack && (
        <div className="sub-back-bar">
          <button
            type="button"
            className="sub-back-btn"
            aria-label="Quay lại trang trước"
            title="Quay lại trang trước"
            onClick={() => goBackOrFallback('/library')}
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

      {!isStudyLearnMode && (
        <nav className="mobile-bottom-nav" aria-label="Điều hướng chính">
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
