import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Folder,
  Layers,
  List,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  Trash2,
} from 'lucide-react';
import type { StudyCard, StudyFilter, VocabFile, VocabFolder } from '../../../types/erd';
import {
  fetchDashboardToday,
  getLocalDateIso,
  removeCardFromVocabFileApi,
} from '../../../shared/api';
import { isManualDeckDoc, useDocuments } from '../../../app/providers/DocumentsProvider';
import { usePreferences } from '../../../app/providers/PreferencesProvider';
import { useToast } from '../../../app/providers/ToastProvider';
import { useStudyContext } from '../studyContext';
import { usePronunciation } from '../hooks/usePronunciation';
import { useStudyDeck, type ActiveDeckTarget } from '../hooks/useStudyDeck';
import { AddCardsPanel } from '../components/AddCardsPanel';
import { DeckTransferMenu } from '../components/DeckTransferMenu';
import { DeckRoadmapPanel } from '../components/DeckRoadmapPanel';
import { FlashcardStage, MASTERY_LABELS } from '../components/FlashcardStage';
import { ConfirmDialog } from '../../../shared/components/ConfirmDialog';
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
  const [cardToRemove, setCardToRemove] = useState<StudyCard | null>(null);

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
    ? `${activeVocabFileInfo.folder.name} / ${activeVocabFileInfo.file.name}`
    : target.kind === 'doc'
      ? recentDocs.find((d) => d.id === target.id)?.title || 'Tài liệu hiện tại'
      : 'Bộ thẻ tự tạo';

  const handleRemoveCardFromFile = async () => {
    if (target.kind !== 'vocab_file' || !cardToRemove) return;
    try {
      await removeCardFromVocabFileApi(target.id, cardToRemove.id);
      setCardToRemove(null);
      await refreshFolders();
      await study.loadDeck();
      pushToast('info', 'Đã xóa thẻ khỏi bộ.');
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
              <div className="vocab-banner-info">
                <div className="vocab-breadcrumb">
                  <Folder size={13} aria-hidden="true" />
                  <span>
                    {activeVocabFileInfo.folder.name} / <strong>{activeVocabFileInfo.file.name}</strong>
                  </span>
                </div>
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

              <DeckTransferMenu
                file={activeVocabFileInfo.file}
                totalCards={study.summary.total}
                pdfDocs={pdfDocsForImport}
                onImported={async () => {
                  await refreshFolders();
                  await study.loadDeck();
                }}
              />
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
                              <Calendar size={13} /> Lộ trình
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
                <Plus size={14} /> Thêm thẻ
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
      ) : study.loadError ? (
        <div className="study-empty-card" role="alert">
          <h3>Chưa tải được bộ thẻ</h3>
          <p>{study.loadError}</p>
          <button
            type="button"
            className="btn-primary-sm"
            onClick={() => {
              void refreshFolders();
              void study.loadDeck();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" /> Thử lại
          </button>
        </div>
      ) : study.deck.length === 0 ? (
        <div className="study-empty-card">
          <BookOpen size={28} className="study-empty-icon" />
          <h3>
            {study.summary.total === 0
              ? 'Chưa có thẻ từ vựng nào trong mục này'
              : 'Không có thẻ nào trong mục lọc này'}
          </h3>
          <p>
            {study.summary.total === 0
              ? 'Bấm "Thêm thẻ" để nhập từ mới, hoặc "Nhập / Xuất" để lấy thẻ từ PDF, Excel.'
              : 'Chọn "Tất cả" để xem toàn bộ thẻ.'}
          </p>
          <div className="hero-cta-row">
            {!isLearnMode && (
              <button
                type="button"
                className="btn-primary-sm"
                onClick={() => setShowAddForm(true)}
              >
                <Plus size={14} /> Thêm thẻ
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
                        title="Xóa thẻ khỏi bộ này"
                        aria-label={`Xóa thẻ ${card.term}`}
                        onClick={() => setCardToRemove(card)}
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

      {cardToRemove && (
        <ConfirmDialog
          title="Xóa thẻ này?"
          confirmLabel="Xóa thẻ"
          busyLabel="Đang xóa..."
          onConfirm={handleRemoveCardFromFile}
          onCancel={() => setCardToRemove(null)}
        >
          Thẻ <strong>{cardToRemove.term}</strong> sẽ bị xóa khỏi bộ thẻ này.
        </ConfirmDialog>
      )}
    </>
  );
};
