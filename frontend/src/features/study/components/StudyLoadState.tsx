import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { StudyLoadStatus } from '../studyContext';

interface StudyLoadStateProps {
  status: Exclude<StudyLoadStatus, 'ready'>;
  onRetry: () => Promise<void>;
}

/** Stands in for the decks until they are here, so a failed load never looks like an empty one. */
export const StudyLoadState: React.FC<StudyLoadStateProps> = ({ status, onRetry }) =>
  status === 'loading' ? (
    <div className="study-home-empty">Đang tải bộ thẻ...</div>
  ) : (
    <div className="study-home-empty" role="alert">
      <p>Chưa tải được bộ thẻ. Hãy kiểm tra mạng rồi thử lại.</p>
      <button type="button" className="btn-secondary-sm" onClick={() => void onRetry()}>
        <RefreshCw size={14} aria-hidden="true" /> Thử lại
      </button>
    </div>
  );
