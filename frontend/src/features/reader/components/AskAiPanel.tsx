import React from 'react';
import { Link } from 'react-router';
import { RotateCw, X } from 'lucide-react';
import { LoadingSpinner } from '../../../shared/components/ApiLoadingIndicator';
import type { AskAiState } from '../hooks/useAskAi';

interface AskAiPanelProps {
  state: AskAiState;
  onRetry: () => void;
  onClose: () => void;
}

export const AskAiPanel: React.FC<AskAiPanelProps> = ({ state, onRetry, onClose }) => (
  <section className="ask-ai-panel" aria-label="AI giải thích">
    <div className="sidebar-header">
      <div>
        <h3>AI giải thích</h3>
      </div>
      <button type="button" className="ask-ai-close" aria-label="Đóng lời giải" title="Đóng" onClick={onClose}>
        <X size={16} />
      </button>
    </div>

    <div className="ask-ai-body">
      {state.image && <img className="ask-ai-image" src={state.image} alt="Vùng đã chụp" />}
      <div aria-live="polite">
        {state.status === 'loading' && <LoadingSpinner size={20} label="AI đang đọc ảnh..." />}
        {state.status === 'error' && <p className="ask-ai-error">{state.text}</p>}
        {state.status === 'done' && (
          <>
            <p className="ask-ai-answer">{state.text}</p>
            <p className="ask-ai-note">AI có thể giải sai. Hãy đối chiếu với đáp án của tài liệu.</p>
          </>
        )}
      </div>
    </div>

    {state.status !== 'loading' && (
      <div className="ask-ai-actions">
        <button type="button" className="btn-secondary-sm" onClick={onRetry}>
          <RotateCw size={14} /> Hỏi lại
        </button>
        <Link className="btn-ghost-sm" to="/settings?section=ai">
          Sửa prompt
        </Link>
      </div>
    )}
  </section>
);
