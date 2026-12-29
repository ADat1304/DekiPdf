import React, { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import type {
  PronunciationInfo,
  StudyCard,
  StudyRating,
  StudySummary,
} from '../../../types/erd';
import { inertIf } from '../../../shared/utils/keyboard';

export const MASTERY_LABELS: Record<string, string> = {
  new: 'Thẻ mới',
  learning: 'Đang học',
  mastered: 'Đã thuộc',
};

interface FlashcardStageProps {
  deck: StudyCard[];
  summary: StudySummary;
  currentCard: StudyCard | null;
  currentIndex: number;
  isFlipped: boolean;
  showContext: boolean;
  isLearnMode: boolean;
  isDailyMode?: boolean;
  isSubmitting: boolean;
  roundFinished: boolean;
  easyIds: string[];
  reviewTurns: number;
  learnProgressPct: number;
  canGoPrev: boolean;
  canGoNext: boolean;
  reverseDirection: boolean;
  pronInfo: PronunciationInfo | null;
  playingAccent: 'uk' | 'us' | null;
  onToggleFlip: () => void;
  onShowContext: () => void;
  onPlayAudio: (term: string, accent: 'uk' | 'us', e?: React.MouseEvent) => void;
  onRate: (rating: StudyRating) => void;
  onPrev: () => void;
  onNext: () => void;
  onRestartRound: () => void;
  onExitLearnMode: () => void;
  onJumpToPdfPage: (docId: string, pageNumber: number) => void;
}

export const FlashcardStage: React.FC<FlashcardStageProps> = ({
  deck,
  summary,
  currentCard,
  currentIndex,
  isFlipped,
  showContext,
  isLearnMode,
  isDailyMode = false,
  isSubmitting,
  roundFinished,
  easyIds,
  reviewTurns,
  learnProgressPct,
  canGoPrev,
  canGoNext,
  reverseDirection,
  pronInfo,
  playingAccent,
  onToggleFlip,
  onShowContext,
  onPlayAudio,
  onRate,
  onPrev,
  onNext,
  onRestartRound,
  onExitLearnMode,
  onJumpToPdfPage,
}) => {
  const frontTriggerRef = useRef<HTMLButtonElement | null>(null);
  const backTriggerRef = useRef<HTMLButtonElement | null>(null);
  const flippedFromCardRef = useRef(false);
  const flipFromCard = () => {
    flippedFromCardRef.current = true;
    onToggleFlip();
  };
  // The face turned away cannot hold the focus: hand it to the side now showing
  useEffect(() => {
    if (!flippedFromCardRef.current) return;
    flippedFromCardRef.current = false;
    (isFlipped ? backTriggerRef : frontTriggerRef).current?.focus({ preventScroll: true });
  }, [isFlipped]);

  if (roundFinished) {
    return (
      <div className="study-summary-card">
        <CheckCircle2 size={42} className="summary-check-icon" />
        <h2>Hoàn thành bài học 100%!</h2>
        <p className="summary-score">
          Tất cả{' '}
          <strong>
            {deck.length} / {deck.length}
          </strong>{' '}
          từ đã được đánh dấu <strong>“Dễ”</strong> (100%)
        </p>
        <div className="summary-metrics-row">
          <div className="metric-box good">
            <span>Đã đạt “Dễ”</span>
            <strong>{easyIds.length}</strong>
          </div>
          <div className="metric-box again">
            <span>Tổng lượt ôn</span>
            <strong>{reviewTurns}</strong>
          </div>
          <div className="metric-box total">
            <span>Đã thuộc toàn bộ</span>
            <strong>
              {summary.mastered} / {summary.total}
            </strong>
          </div>
        </div>
        <div className="hero-cta-row">
          {isDailyMode ? (
            <>
              <button type="button" className="btn-primary-lg" onClick={onExitLearnMode}>
                Quay về Lộ trình hôm nay
              </button>
              <button type="button" className="btn-secondary-lg" onClick={onRestartRound}>
                <RotateCcw size={16} /> Ôn lại lần nữa
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn-primary-lg" onClick={onRestartRound}>
                <RotateCcw size={16} /> Học lại từ đầu
              </button>
              <button type="button" className="btn-secondary-lg" onClick={onExitLearnMode}>
                Quay lại bộ thẻ
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!currentCard) return null;

  const progressPct = isLearnMode
    ? learnProgressPct
    : deck.length > 0
      ? Math.round(((currentIndex + 1) / deck.length) * 100)
      : 0;

  const renderAudioControls = () => (
    <div className="study-audio-bar">
      <button
        type="button"
        className={`audio-accent-btn uk ${playingAccent === 'uk' ? 'playing' : ''}`}
        onClick={(e) => onPlayAudio(currentCard.term, 'uk', e)}
        title={pronInfo?.audio_uk ? 'Phát âm chuẩn Anh-Anh (Dictionary MP3)' : 'Đọc Anh-Anh (TTS)'}
      >
        <Volume2 size={14} /> UK
      </button>
      <button
        type="button"
        className={`audio-accent-btn us ${playingAccent === 'us' ? 'playing' : ''}`}
        onClick={(e) => onPlayAudio(currentCard.term, 'us', e)}
        title={pronInfo?.audio_us ? 'Phát âm chuẩn Anh-Mỹ (Dictionary MP3)' : 'Đọc Anh-Mỹ (TTS)'}
      >
        <Volume2 size={14} /> US
      </button>
      {(pronInfo?.ipa_uk || pronInfo?.ipa_us) && (
        <span className="ipa-pill">{pronInfo.ipa_uk || pronInfo.ipa_us}</span>
      )}
    </div>
  );

  return (
    <div className="study-stage">
      <div className="study-progress-wrap">
        <div className="study-progress-meta">
          {isLearnMode ? (
            <span>
              Đạt “Dễ”: <strong>{easyIds.length}</strong> / {deck.length} ({progressPct}%)
            </span>
          ) : (
            <span>
              Thẻ <strong>{currentIndex + 1}</strong> / {deck.length}
            </span>
          )}
          <span className={`mastery-pill ${currentCard.mastery_level}`}>
            {MASTERY_LABELS[currentCard.mastery_level] || currentCard.mastery_level}
          </span>
          {isLearnMode && (
            <span className="round-mini-stats">
              Lượt ôn: <strong>{reviewTurns}</strong>
            </span>
          )}
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ transform: `scaleX(${progressPct / 100})` }} />
        </div>
      </div>

      <div
        className={`flashcard-scene ${isLearnMode ? 'focus-learn-card' : 'preview-compact'} ${isFlipped ? 'is-flipped' : ''}`}
      >
        <div className="flashcard-inner">
          <div className="flashcard-face flashcard-front" {...inertIf(isFlipped)}>
            <div className="card-face-header">
              <span className="face-label">
                {reverseDirection ? 'Định nghĩa' : 'Thuật ngữ'}
              </span>
              <div className="card-face-meta">
                {currentCard.page_number !== null && (
                  <button
                    type="button"
                    className="page-jump-pill"
                    onClick={() =>
                      onJumpToPdfPage(currentCard.document_id, currentCard.page_number!)
                    }
                  >
                    <BookOpen size={11} /> Tr. {currentCard.page_number}
                  </button>
                )}
              </div>
            </div>

            <div className="card-main-content">
              <button
                ref={frontTriggerRef}
                type="button"
                className="flashcard-flip-trigger"
                aria-label={`${reverseDirection ? currentCard.definition : currentCard.term}. Lật xem đáp án`}
                onClick={flipFromCard}
              >
                <div className="card-primary-text">
                  {reverseDirection ? currentCard.definition : currentCard.term}
                </div>
              </button>
              {!reverseDirection && renderAudioControls()}
            </div>

            <div className="card-face-footer">
              <span className="key-hint">
                Nhấn <strong>Space</strong> hoặc bấm vào từ để xem đáp án
              </span>
              <span className="touch-hint">Chạm vào từ để xem đáp án</span>
            </div>
          </div>

          <div className="flashcard-face flashcard-back" {...inertIf(!isFlipped)}>
            <div className="card-face-header">
              <span className="face-label">
                {reverseDirection ? 'Đáp án: thuật ngữ' : 'Đáp án: định nghĩa'}
              </span>
              <div className="card-face-meta">
                {currentCard.page_number !== null && (
                  <button
                    type="button"
                    className="page-jump-pill"
                    onClick={() =>
                      onJumpToPdfPage(currentCard.document_id, currentCard.page_number!)
                    }
                  >
                    <BookOpen size={11} /> Mở trang {currentCard.page_number}
                  </button>
                )}
              </div>
            </div>

            <div className="card-main-content">
              <button
                ref={backTriggerRef}
                type="button"
                className="flashcard-flip-trigger"
                aria-label={`${reverseDirection ? currentCard.term : currentCard.definition}. Lật lại mặt trước`}
                onClick={flipFromCard}
              >
                <div className="card-answer-text">
                  {reverseDirection ? currentCard.term : currentCard.definition}
                </div>
              </button>
              {reverseDirection && renderAudioControls()}
              {currentCard.context_text && (
                <div className="card-context-wrap">
                  {!showContext ? (
                    <button type="button" className="btn-ghost-sm" onClick={onShowContext}>
                      <Eye size={14} /> Xem câu ngữ cảnh gốc trên PDF
                    </button>
                  ) : (
                    <div className="card-context-box">
                      <strong>Ngữ cảnh PDF:</strong> “{currentCard.context_text}”
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="card-face-footer">
              {isLearnMode ? (
                <>
                  Chọn mức độ ghi nhớ bên dưới
                  <span className="key-hint">
                    {' '}
                    (phím <strong>1 – 4</strong>)
                  </span>
                </>
              ) : (
                <>
                  <span className="key-hint">
                    Nhấn <strong>Space</strong> hoặc bấm vào nghĩa để lật lại
                  </span>
                  <span className="touch-hint">Chạm vào nghĩa để lật lại</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="study-controls-area">
        {isLearnMode ? (
          <>
            <div className="srs-rating-grid">
              <button
                type="button"
                className="srs-btn again"
                disabled={isSubmitting}
                onClick={() => onRate('again')}
              >
                <span className="srs-key">1</span>
                <strong>Quên</strong>
                <small>Lặp lại ngay (~1 thẻ)</small>
              </button>
              <button
                type="button"
                className="srs-btn hard"
                disabled={isSubmitting}
                onClick={() => onRate('hard')}
              >
                <span className="srs-key">2</span>
                <strong>Khó</strong>
                <small>Lặp lại sớm (~3 thẻ)</small>
              </button>
              <button
                type="button"
                className="srs-btn good"
                disabled={isSubmitting}
                onClick={() => onRate('good')}
              >
                <span className="srs-key">3</span>
                <strong>Tốt</strong>
                <small>Lặp lại sau (~6 thẻ)</small>
              </button>
              <button
                type="button"
                className="srs-btn easy"
                disabled={isSubmitting}
                onClick={() => onRate('easy')}
              >
                <span className="srs-key">4</span>
                <strong>Dễ</strong>
                <small>Hoàn thành thẻ ✓</small>
              </button>
            </div>
            <div className="study-nav-row focus-nav-row">
              <button
                type="button"
                className="btn-ghost-sm"
                disabled={!canGoPrev}
                onClick={onPrev}
              >
                <ArrowLeft size={14} /> Thẻ trước
              </button>
              <button type="button" className="btn-secondary-sm" onClick={onToggleFlip}>
                {isFlipped ? 'Xem mặt trước' : 'Xem đáp án'}
                <span className="key-hint"> (Space)</span>
              </button>
              <button
                type="button"
                className="btn-ghost-sm"
                disabled={!canGoNext}
                onClick={onNext}
              >
                Bỏ qua <ArrowRight size={14} />
              </button>
            </div>
          </>
        ) : (
          <div className="study-nav-row">
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={currentIndex === 0}
              onClick={onPrev}
            >
              <ArrowLeft size={15} /> Thẻ trước
            </button>
            <button type="button" className="btn-secondary-sm" onClick={onToggleFlip}>
              {isFlipped ? 'Xem mặt trước' : 'Xem đáp án'}
              <span className="key-hint"> (Space)</span>
            </button>
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={currentIndex + 1 >= deck.length}
              onClick={onNext}
            >
              Thẻ sau <ArrowRight size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
