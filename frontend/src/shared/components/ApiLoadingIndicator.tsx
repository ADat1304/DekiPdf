import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { getPendingApiCount, subscribePendingApi } from '../api/client';

interface LoadingSpinnerProps {
  size?: number;
  label?: string;
}

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({ size = 20, label }) => (
  <span className="loading-spinner-inline" role="status" aria-live="polite">
    <span
      className="loading-spinner-circle"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
    {label && <span>{label}</span>}
  </span>
);

export const GlobalApiLoader: React.FC = () => {
  const pendingCount = useSyncExternalStore(
    subscribePendingApi,
    getPendingApiCount,
    () => 0,
  );
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (pendingCount === 0) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(timer);
  }, [pendingCount]);

  if (!visible) return null;

  return (
    <div className="global-api-loader" role="status" aria-live="polite" aria-label="Đang tải dữ liệu">
      <span className="loading-spinner-circle" aria-hidden="true" />
      <span>Đang tải...</span>
    </div>
  );
};
