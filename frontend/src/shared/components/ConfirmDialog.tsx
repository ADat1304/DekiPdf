import React, { useLayoutEffect, useRef, useState } from 'react';

interface ConfirmDialogProps {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  busyLabel: string;
  /** The parent closes the dialog when this went well; otherwise it stays open. */
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

/** Asks before something that cannot be undone. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title,
  children,
  confirmLabel,
  busyLabel,
  onConfirm,
  onCancel,
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Closed before it leaves the page, so the focus goes back to where it was
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const handleConfirm = async () => {
    setIsBusy(true);
    try {
      await onConfirm();
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="modal-backdrop"
      aria-labelledby="confirm-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!isBusy) onCancel();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h3 id="confirm-dialog-title">{title}</h3>
        </div>
        <p className="modal-desc">{children}</p>
        <div className="modal-footer">
          {/* First in the dialog, so it has the focus when the dialog opens */}
          <button type="button" className="btn-ghost-sm" disabled={isBusy} onClick={onCancel}>
            Hủy
          </button>
          <button
            type="button"
            className="btn-danger-sm"
            disabled={isBusy}
            onClick={() => void handleConfirm()}
          >
            {isBusy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
};
