import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  ChevronDown,
  Cloud,
  CloudUpload,
  Download,
  Folder,
  Layers,
  List,
  Play,
  Plus,
  Shuffle,
  Trash2,
  Upload,
} from 'lucide-react';
import type { StudyFilter, VocabFile, VocabFolder } from '../../../types/erd';
import {
  exportVocabFileExcelApi,
  exportVocabFileZipApi,
  fetchDashboardToday,
  getLocalDateIso,
  importExcelToVocabFileApi,
  importPdfToVocabFileApi,
  removeCardFromVocabFileApi,
  syncVocabFileDriveApi,
  type VocabExcelExportMode,
} from '../../../shared/api';
import { isManualDeckDoc, useDocuments } from '../../../app/providers/DocumentsProvider';
import { usePreferences } from '../../../app/providers/PreferencesProvider';
import { useToast } from '../../../app/providers/ToastProvider';
import { useStudyContext } from '../studyContext';
import { usePronunciation } from '../hooks/usePronunciation';
import { useStudyDeck, type ActiveDeckTarget } from '../hooks/useStudyDeck';
import { AddCardsPanel } from '../components/AddCardsPanel';
import { DeckRoadmapPanel } from '../components/DeckRoadmapPanel';
import { FlashcardStage, MASTERY_LABELS } from '../components/FlashcardStage';
import { SlidingPillTabs } from '../../../shared/components/SlidingPillTabs';

type ViewMode = 'flip' | 'list' | 'roadmap';

interface DeckPageProps {
  kind: 'all' | 'vocab_file' | 'doc';
  isLearnMode?: boolean;
}

export const DeckPage: React.FC<DeckPageProps> = ({ kind, isLearnMode = false }) => {
  const { fileId, docId } = useParams<{ fileId?: string; docId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const isDailyMode = isLearnMode && kind === 'vocab_file' && searchParams.get('daily') === '1';
  const studyDate = useMemo(
    () => (isLearnMode && kind === 'vocab_file' ? getLocalDateIso() : null),
    [isLearnMode, kind],
  );

  const { activeDoc, recentDocs, refreshRecentDocs } = useDocuments();
  const { preferences } = usePreferences();
  const { pushToast } = useToast();
  const { folders, pdfDocsForImport, refreshFolders } = useStudyContext();

  const tabParam = searchParams.get('tab');
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    kind === 'vocab_file' && tabParam === 'roadmap' ? 'roadmap' : 'flip',
  );
  const [filter, setFilter] = useState<StudyFilter>('all');

  useEffect(() => {
    if (kind === 'vocab_file' && tabParam === 'roadmap') {
      setViewMode('roadmap');
    } else if (kind !== 'vocab_file') {
      setViewMode((prev) => (prev === 'roadmap' ? 'flip' : prev));
    }
  }, [kind, tabParam]);

  const handleChangeViewMode = useCallback(
    (nextMode: ViewMode) => {
      setViewMode(nextMode);
      const currentTab = searchParams.get('tab');
      if (nextMode === 'roadmap' && currentTab !== 'roadmap') {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('tab', 'roadmap');
        setSearchParams(nextParams, { replace: true });
      } else if (nextMode !== 'roadmap' && currentTab === 'roadmap') {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('tab');
        setSearchParams(nextParams, { replace: true });
      }
    },
    [searchParams, setSearchParams],
  );
  const [showAddForm, setShowAddForm] = useState(false);
  const [importDocChoice, setImportDocChoice] = useState('');
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [isImportingExcel, setIsImportingExcel] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(ev.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [exportMenuOpen]);

  const target: ActiveDeckTarget = useMemo(() => {
    if (kind === 'vocab_file' && fileId) return { kind: 'vocab_file', id: fileId };
    if (kind === 'doc' && docId) return { kind: 'doc', id: docId };
    return { kind: 'all' };
  }, [docId, fileId, kind]);

  // In Learn Mode, always show the 3D flip stage regardless of previous list/flip toggle
  const effectiveViewMode: ViewMode = isLearnMode ? 'flip' : viewMode;

  const handleStudyError = useCallback(
    (msg: string) => pushToast('error', msg),
    [pushToast],
  );

  const handleProgressChanged = useCallback(() => {
    void refreshFolders();
  }, [refreshFolders]);

  const handleLockedDeck = useCallback(
    (msg: string) => {
      pushToast('info', msg);
      navigate('/dashboard', { replace: true });
    },
    [navigate, pushToast],
  );

  // Route guard for locked daily decks opened via direct URL
  useEffect(() => {
    if (!isDailyMode || !fileId || !studyDate) return;
    let cancelled = false;
    void fetchDashboardToday(studyDate)
      .then((dash) => {
        if (cancelled) return;
        const entry = dash.decks.find((d) => d.vocab_file_id === fileId);
        if (!entry) {
          pushToast('info', 'Bộ thẻ này chưa nằm trong lộ trình hôm nay.');
          navigate('/dashboard', { replace: true });
        } else if (entry.status === 'locked') {
          pushToast('info', 'Vui lòng hoàn thành 100% Dễ cho bài trước đó trước khi mở bài này.');
          navigate('/dashboard', { replace: true });
        }
      })
      .catch(() => {
        // Fallback: server-side 409 still protects reviews
      });
    return () => {
      cancelled = true;
    };
  }, [fileId, isDailyMode, navigate, pushToast, studyDate]);

  const study = useStudyDeck({
    target,
    filter: isLearnMode && kind === 'vocab_file' ? 'all' : filter,
    isLearnMode,
    isFlipActive: effectiveViewMode === 'flip',
    dailyDate: studyDate,
    enforceSequentialLock: isDailyMode,
    onError: handleStudyError,
    onLockedError: handleLockedDeck,
    onProgressChanged: handleProgressChanged,
  });

  const { pronInfo, playingAccent, playWordAudio } = usePronunciation(
    study.currentCard?.term ?? null,
  );

  const activeVocabFileInfo = useMemo<{
    folder: VocabFolder;
    file: VocabFile & { stage_label?: string | null };
  } | null>(() => {
    if (target.kind !== 'vocab_file') return null;
    for (const folder of folders) {
      const found = folder.files.find((f) => f.id === target.id);
      if (found) return { folder, file: found };
    }
    return null;
  }, [folders, target]);

  const bannerSrsLabel = useMemo(() => {
    const file = activeVocabFileInfo?.file;
    if (!file) return null;
    if (!file.next_review_date) return 'Chưa lên lộ trình';
    const parts = file.next_review_date.split('-');
    const shortDate = parts.length === 3 ? `${parts[2]}/${parts[1]}` : file.next_review_date;
    const stagePart = file.stage_label ? `${file.stage_label} · ` : '';
    return `${stagePart}Hẹn ôn ${shortDate}`;
  }, [activeVocabFileInfo]);

  const activeDeckTitle = activeVocabFileInfo
    ? activeVocabFileInfo.file.name
    : target.kind === 'doc'
      ? recentDocs.find((d) => d.id === target.id)?.title || 'Bộ thẻ tài liệu'
      : 'Tất cả thẻ đã lưu';

  const learnUrl =
    target.kind === 'vocab_file'
      ? `/study/file/${target.id}/learn`
      : target.kind === 'doc'
        ? `/study/doc/${target.id}/learn`
        : '/study/all/learn';

  const exitLearnUrl = isDailyMode
    ? '/dashboard'
    : target.kind === 'vocab_file'
      ? `/study/file/${target.id}`
      : target.kind === 'doc'
        ? `/study/doc/${target.id}`
        : '/study/all';

  const destinationLabel = activeVocabFileInfo
    ? `${activeVocabFileInfo.folder.name} / ${activeVocabFileInfo.file.name} (tự động lưu Google Drive)`
    : target.kind === 'doc'
      ? recentDocs.find((d) => d.id === target.id)?.title || 'Tài liệu hiện tại'
      : 'Bộ thẻ tự tạo';

  const handleSyncDriveNow = async () => {
    if (!activeVocabFileInfo) return;
    setIsSyncingDrive(true);
    try {
      const res = await syncVocabFileDriveApi(activeVocabFileInfo.file.id);
      await refreshFolders();
      if (res.drive_warning) {
        pushToast('error', res.drive_warning);
      } else if (res.file.drive_file_id) {
        pushToast('success', `Đã đồng bộ "${res.file.name}.json" lên Google Drive thành công!`);
      } else {
        pushToast('info', 'Đã lưu bản sao local (chưa bật Google Drive trong backend/.env).');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi đồng bộ Google Drive');
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleExportExcel = async (mode: VocabExcelExportMode) => {
    if (!activeVocabFileInfo || isExportingExcel) return;
    setExportMenuOpen(false);
    setIsExportingExcel(true);
    try {
      await exportVocabFileExcelApi(activeVocabFileInfo.file.id, activeVocabFileInfo.file.name, mode);
      pushToast(
        'success',
        mode === 'template'
          ? `Đã xuất file mẫu Excel cho bộ thẻ "${activeVocabFileInfo.file.name}".`
          : `Đã xuất file Excel "${activeVocabFileInfo.file.name}.xlsx" kèm danh sách từ.`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xuất file Excel');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleExportZip = async () => {
    if (!activeVocabFileInfo) return;
    setIsExportingZip(true);
    try {
      await exportVocabFileZipApi(activeVocabFileInfo.file.id, activeVocabFileInfo.file.name);
      pushToast('success', `Đã xuất bộ thẻ "${activeVocabFileInfo.file.name}" kèm tiến độ học.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xuất bộ thẻ');
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleImportExcelChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeVocabFileInfo || isImportingExcel) return;

    setIsImportingExcel(true);
    try {
      const res = await importExcelToVocabFileApi(activeVocabFileInfo.file.id, file);
      await refreshFolders();
      await refreshRecentDocs();
      await study.loadDeck();
      const skipNote = res.skipped_count > 0 ? ` (bỏ qua ${res.skipped_count} dòng trùng/thiếu)` : '';
      pushToast('success', `Đã nhập ${res.imported_count} thẻ từ Excel${skipNote}.`);
      if (res.drive_warning) pushToast('info', res.drive_warning);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi nhập từ vựng từ Excel');
    } finally {
      setIsImportingExcel(false);
    }
  };

  const handleImportFromPdf = async () => {
    if (!activeVocabFileInfo || !importDocChoice) return;
    try {
      const res = await importPdfToVocabFileApi(activeVocabFileInfo.file.id, importDocChoice);
      setImportDocChoice('');
      await refreshFolders();
      await study.loadDeck();
      if (res.drive_warning) {
        pushToast('info', `Đã import ${res.imported_count} thẻ. ${res.drive_warning}`);
      } else {
        pushToast(
          'success',
          `Đã import ${res.imported_count} thẻ từ PDF vào "${activeVocabFileInfo.file.name}" và đồng bộ Drive.`,
        );
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi import từ PDF');
    }
  };

  const handleRemoveCardFromFile = async (cardId: string) => {
    if (target.kind !== 'vocab_file') return;
    try {
      const res = await removeCardFromVocabFileApi(target.id, cardId);
      await refreshFolders();
      await study.loadDeck();
      if (res.drive_warning) {
        pushToast('info', res.drive_warning);
      } else {
        pushToast('info', 'Đã xóa thẻ khỏi file và cập nhật Google Drive.');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa thẻ');
    }
  };

  const handleJumpToPdfPage = useCallback(
    (cardDocId: string, pageNumber: number) => {
      const targetDoc =
        recentDocs.find((d) => d.id === cardDocId) ||
        (activeDoc && activeDoc.id === cardDocId ? activeDoc : null);
      if (targetDoc && isManualDeckDoc(targetDoc)) {
        return;
      }
      navigate(`/reader/${cardDocId}`, { state: { focusedPage: pageNumber } });
    },
    [activeDoc, navigate, recentDocs],
  );

  const handleGoToReview = () => {
    if (activeDoc) {
      navigate(`/review/${activeDoc.id}`);
    } else if (recentDocs.length > 0) {
      navigate(`/review/${recentDocs[0].id}`);
    } else {
      navigate('/library');
    }
  };

  return (
    <>
      {isLearnMode ? (
        <div className="focus-learn-header">
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => navigate(exitLearnUrl)}
            title="Thoát chế độ học tập trung"
          >
            <ArrowLeft size={15} /> Thoát
          </button>
          <div className="focus-learn-title-group">
            <strong className="focus-learn-title">{activeDeckTitle}</strong>
            {study.deck.length > 0 && !study.roundFinished && (
              <span className="focus-learn-counter">
                Đạt “Dễ”: {study.easyIds.length} / {study.deck.length} ({study.learnProgressPct}%)
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={study.handleShuffle}
            disabled={study.deck.length <= 1}
            title="Xáo trộn thứ tự thẻ"
          >
            <Shuffle size={14} /> Xáo trộn
          </button>
        </div>
      ) : (
        <>
          {activeVocabFileInfo && (
            <div className="vocab-file-banner">
              <div>
                <div className="vocab-breadcrumb">
                  <Folder size={13} /> {activeVocabFileInfo.folder.name} /{' '}
                  <strong>{activeVocabFileInfo.file.name}</strong>
                </div>
                <div className="vocab-sync-meta">
                  {activeVocabFileInfo.file.drive_file_id ? (
                    <span className="storage-badge gdrive">
                      <Cloud size={11} /> Đã lưu Google Drive ({activeVocabFileInfo.file.name}.json)
                    </span>
                  ) : (
                    <span className="storage-badge local">Chưa đồng bộ Google Drive</span>
                  )}
                  {bannerSrsLabel && (
                    <button
                      type="button"
                      className="deck-banner-srs-pill"
                      onClick={() => handleChangeViewMode('roadmap')}
                      title="Xem lộ trình & lịch sử học của bộ thẻ này"
                    >
                      <Calendar size={11} aria-hidden="true" /> {bannerSrsLabel}
                    </button>
                  )}
                </div>
              </div>

              <div className="vocab-banner-actions">
                {pdfDocsForImport.length > 0 && (
                  <div className="import-pdf-inline">
                    <select
                      value={importDocChoice}
                      onChange={(e) => setImportDocChoice(e.target.value)}
                    >
                      <option value="">Import thẻ từ PDF...</option>
                      {pdfDocsForImport.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title} ({d.draft_count} thẻ)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      disabled={!importDocChoice}
                      onClick={() => void handleImportFromPdf()}
                    >
                      Import
                    </button>
                  </div>
                )}
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  hidden
                  onChange={(e) => void handleImportExcelChange(e)}
                />
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={isExportingZip}
                  onClick={() => void handleExportZip()}
                  title="Tải bộ thẻ này về máy kèm tiến độ học. Nhập lại bằng nút .zip cạnh tên thư mục"
                >
                  <Download size={14} />
                  {isExportingZip ? 'Đang xuất...' : 'Xuất .zip'}
                </button>
                <div ref={exportMenuRef} className="excel-export-menu">
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    disabled={isExportingExcel}
                    aria-haspopup="menu"
                    aria-expanded={exportMenuOpen}
                    onClick={() => setExportMenuOpen((v) => !v)}
                  >
                    <Download size={14} />
                    {isExportingExcel ? 'Đang xuất...' : 'Xuất Excel'}
                    <ChevronDown size={13} />
                  </button>
                  {exportMenuOpen && (
                    <div className="excel-export-dropdown" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        className="excel-export-option"
                        disabled={study.summary.total === 0}
                        onClick={() => void handleExportExcel('with_cards')}
                      >
                        <strong>Xuất kèm danh sách từ ({study.summary.total} thẻ)</strong>
                        <small>
                          {study.summary.total > 0
                            ? 'Gồm tên bộ thẻ, đầu mục và toàn bộ từ hiện có'
                            : 'Bộ thẻ này chưa có từ nào — hãy dùng mẫu trống bên dưới'}
                        </small>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="excel-export-option"
                        onClick={() => void handleExportExcel('template')}
                      >
                        <strong>Xuất file mẫu trống (.xlsx)</strong>
                        <small>Gồm tên bộ thẻ và đầu mục Term / Definition để nhập từ mới</small>
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={isImportingExcel}
                  onClick={() => excelInputRef.current?.click()}
                  title="Nhập thêm thẻ từ vựng từ file Excel (.xlsx) gồm 2 cột Term và Definition"
                >
                  <Upload size={14} />
                  {isImportingExcel ? 'Đang nhập...' : 'Nhập Excel'}
                </button>
                <button
                  type="button"
                  className="btn-secondary-sm"
                  disabled={isSyncingDrive}
                  onClick={() => void handleSyncDriveNow()}
                >
                  <CloudUpload size={14} />
                  {isSyncingDrive ? 'Đang đồng bộ...' : 'Đồng bộ Drive'}
                </button>
              </div>
            </div>
          )}

          <div className="study-topbar">
            <SlidingPillTabs<StudyFilter>
              ariaLabel="Lọc thẻ ôn tập"
              size="sm"
              activeId={filter}
              onChange={setFilter}
              items={[
                { id: 'all', label: 'Tất cả', badge: study.summary.total },
                { id: 'due', label: 'Cần ôn', badge: study.summary.due },
                { id: 'learning', label: 'Chưa thuộc', badge: study.summary.new_count + study.summary.learning },
                { id: 'mastered', label: 'Đã thuộc', badge: study.summary.mastered },
              ]}
            />

            <div className="study-toolbar-actions">
              {viewMode === 'flip' && (
                <button
                  type="button"
                  className="btn-secondary-sm"
                  onClick={study.handleShuffle}
                  disabled={study.deck.length <= 1}
                >
                  <Shuffle size={14} /> Xáo trộn
                </button>
              )}

              <SlidingPillTabs<ViewMode>
                ariaLabel="Chế độ xem thẻ"
                size="sm"
                activeId={viewMode}
                onChange={handleChangeViewMode}
                items={[
                  {
                    id: 'flip',
                    label: (
                      <>
                        <Layers size={13} /> Lật thẻ
                      </>
                    ),
                  },
                  {
                    id: 'list',
                    label: (
                      <>
                        <List size={13} /> Danh sách
                      </>
                    ),
                  },
                  ...(target.kind === 'vocab_file'
                    ? [
                        {
                          id: 'roadmap' as const,
                          label: (
                            <>
                              <Calendar size={13} /> Lộ trình &amp; Lịch sử
                            </>
                          ),
                        },
                      ]
                    : []),
                ]}
              />

              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => setShowAddForm((v) => !v)}
              >
                <Plus size={14} /> Tạo thẻ bổ sung
              </button>

              <button
                type="button"
                className="btn-primary-sm study-enter-learn-btn"
                disabled={study.deck.length === 0}
                onClick={() => navigate(learnUrl)}
                title="Mở trang học tập trung với 4 mức đánh giá Quên / Khó / Tốt / Dễ"
              >
                <Play size={14} /> Vào học
              </button>
            </div>
          </div>
        </>
      )}

      {!isLearnMode && showAddForm && (
        <AddCardsPanel
          target={target}
          destinationLabel={destinationLabel}
          onClose={() => setShowAddForm(false)}
          onSaved={async () => {
            if (target.kind === 'vocab_file') {
              await refreshFolders();
            }
            await refreshRecentDocs();
            await study.loadDeck();
          }}
        />
      )}

      {effectiveViewMode === 'roadmap' && target.kind === 'vocab_file' ? (
        <DeckRoadmapPanel
          vocabFileId={target.id}
          onStartStudyToday={() => navigate(learnUrl)}
          onScheduleChanged={() => void refreshFolders()}
        />
      ) : study.isLoading ? (
        <div className="study-empty-card">Đang tải bộ thẻ ôn tập...</div>
      ) : study.deck.length === 0 ? (
        <div className="study-empty-card">
          <BookOpen size={28} className="study-empty-icon" />
          <h3>
            {study.summary.total === 0
              ? 'Chưa có thẻ từ vựng nào trong mục này'
              : 'Tuyệt vời! Bạn đã ôn xong hết các thẻ trong mục lọc này'}
          </h3>
          <p>
            {study.summary.total === 0
              ? 'Bấm "+ Tạo thẻ bổ sung" để thêm từ vựng mới (tự động lưu Google Drive nếu đang mở File từ vựng), hoặc import thẻ từ PDF.'
              : 'Chuyển sang bộ lọc "Tất cả" để ôn tập thêm.'}
          </p>
          <div className="hero-cta-row">
            {!isLearnMode && (
              <button
                type="button"
                className="btn-primary-sm"
                onClick={() => setShowAddForm(true)}
              >
                <Plus size={14} /> Tạo thẻ mới ngay
              </button>
            )}
            {study.summary.total > 0 && filter !== 'all' ? (
              <button type="button" className="btn-secondary-sm" onClick={() => setFilter('all')}>
                Ôn toàn bộ {study.summary.total} thẻ
              </button>
            ) : (
              <button type="button" className="btn-secondary-sm" onClick={handleGoToReview}>
                Mở bảng Review
              </button>
            )}
          </div>
        </div>
      ) : effectiveViewMode === 'list' ? (
        <div className="vocab-list-table-card">
          <table className="review-table">
            <thead>
              <tr>
                <th style={{ width: '32%' }}>Từ vựng / Cấu trúc</th>
                <th>Nghĩa / Giải thích</th>
                <th style={{ width: '110px' }}>Phát âm</th>
                <th style={{ width: '95px' }}>Trạng thái</th>
                {target.kind === 'vocab_file' && <th style={{ width: '48px' }}></th>}
              </tr>
            </thead>
            <tbody>
              {study.deck.map((card) => (
                <tr key={card.id}>
                  <td>
                    <strong>{card.term}</strong>
                  </td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{card.definition}</td>
                  <td>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <button
                        type="button"
                        className="audio-accent-btn uk"
                        onClick={(e) => void playWordAudio(card.term, 'uk', e)}
                      >
                        UK
                      </button>
                      <button
                        type="button"
                        className="audio-accent-btn us"
                        onClick={(e) => void playWordAudio(card.term, 'us', e)}
                      >
                        US
                      </button>
                    </div>
                  </td>
                  <td>
                    <span className={`mastery-pill ${card.mastery_level}`}>
                      {MASTERY_LABELS[card.mastery_level]}
                    </span>
                  </td>
                  {target.kind === 'vocab_file' && (
                    <td className="td-center">
                      <button
                        type="button"
                        className="icon-danger-btn"
                        title="Xóa thẻ khỏi file này"
                        onClick={() => void handleRemoveCardFromFile(card.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <FlashcardStage
          deck={study.deck}
          summary={study.summary}
          currentCard={study.currentCard}
          currentIndex={study.currentIndex}
          isFlipped={study.isFlipped}
          showContext={study.showContext}
          isLearnMode={isLearnMode}
          isDailyMode={isDailyMode}
          isSubmitting={study.isSubmitting}
          roundFinished={study.roundFinished}
          easyIds={study.easyIds}
          remainingCount={study.remainingCount}
          reviewTurns={study.reviewTurns}
          learnProgressPct={study.learnProgressPct}
          canGoPrev={study.canGoPrev}
          canGoNext={study.canGoNext}
          reverseDirection={preferences.flashcardFront === 'vi'}
          pronInfo={pronInfo}
          playingAccent={playingAccent}
          onToggleFlip={() => study.setIsFlipped((f) => !f)}
          onShowContext={() => study.setShowContext(true)}
          onPlayAudio={(term, accent, e) => void playWordAudio(term, accent, e)}
          onRate={(rating) => void study.handleRate(rating)}
          onPrev={study.goPrev}
          onNext={study.goNext}
          onRestartRound={study.handleRestartLearn}
          onExitLearnMode={() => navigate(exitLearnUrl)}
          onJumpToPdfPage={handleJumpToPdfPage}
        />
      )}
    </>
  );
};
