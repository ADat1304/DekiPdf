import React, { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useToast } from '../../../app/providers/ToastProvider';
import { openBoardFor } from '../../../shared/api';
import { LoadingSpinner } from '../../../shared/components/ApiLoadingIndicator';

/** /reader/:docId goes to the board that holds this PDF. */
export const OpenReader: React.FC = () => {
  const { docId } = useParams<{ docId: string }>();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  useEffect(() => {
    let cancelled = false;
    openBoardFor(docId!)
      .then((board) => {
        if (cancelled) return;
        const focusedPage = (state as { focusedPage?: number } | null)?.focusedPage ?? 1;
        navigate(`/board/${board.id}`, { replace: true, state: { focusDocId: docId, focusedPage } });
      })
      .catch((err) => {
        if (cancelled) return;
        pushToast('error', err instanceof Error ? err.message : 'Không mở được tài liệu');
        navigate('/library', { replace: true });
      });
    return () => {
      cancelled = true;
    };
  }, [docId, navigate, pushToast, state]);

  return (
    <div className="welcome-screen">
      <div className="empty-state-lg">
        <LoadingSpinner size={28} label="Đang mở tài liệu..." />
      </div>
    </div>
  );
};
