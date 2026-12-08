import { useCallback } from 'react';
import { useNavigate } from 'react-router';

export function hasHistoryBack(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.history.state) &&
    typeof window.history.state.idx === 'number' &&
    window.history.state.idx > 0
  );
}

export function useGoBack() {
  const navigate = useNavigate();

  return useCallback(
    (fallbackPath: string) => {
      if (hasHistoryBack()) {
        navigate(-1);
      } else {
        navigate(fallbackPath);
      }
    },
    [navigate],
  );
}
