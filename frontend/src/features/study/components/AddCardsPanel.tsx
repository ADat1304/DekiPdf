import React, { useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { addCardToVocabFileApi, createStudyCardApi } from '../../../shared/api';
import { useToast } from '../../../app/providers/ToastProvider';
import type { ActiveDeckTarget } from '../hooks/useStudyDeck';

interface AddCardsPanelProps {
  target: ActiveDeckTarget;
  destinationLabel: string;
  onClose: () => void;
  onSaved: (lastDocumentId: string | null) => Promise<void>;
}

interface DraftRow {
  id: string;
  term: string;
  definition: string;
}

export const AddCardsPanel: React.FC<AddCardsPanelProps> = ({
  target,
  destinationLabel,
  onClose,
  onSaved,
}) => {
  const { pushToast } = useToast();
  const nextSeqRef = useRef(2);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const makeEmpty = (): DraftRow => ({
    id: `draft-${nextSeqRef.current++}`,
    term: '',
    definition: '',
  });

  const [drafts, setDrafts] = useState<DraftRow[]>(() => [{ id: 'draft-1', term: '', definition: '' }]);
  const [isCreating, setIsCreating] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  const lastDraft = drafts[drafts.length - 1];
  const isLastDraftComplete = Boolean(
    lastDraft && lastDraft.term.trim() && lastDraft.definition.trim(),
  );
  const validDraftCount = drafts.filter((c) => c.term.trim() && c.definition.trim()).length;

  const updateRow = (id: string, field: 'term' | 'definition', value: string) => {
    setDrafts((prev) => prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)));
    if (feedback) setFeedback(null);
  };

  const appendRow = () => {
    const nextCard = makeEmpty();
    setDrafts((prev) => [...prev, nextCard]);
    setFeedback(null);
    requestAnimationFrame(() => {
      const el = inputRefs.current[nextCard.id];
      if (el) {
        el.focus();
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  };

  const removeRow = (id: string) => {
    setDrafts((prev) => (prev.length <= 1 ? prev : prev.filter((item) => item.id !== id)));
    if (feedback) setFeedback(null);
  };

  const handleSave = async () => {
    if (isCreating) return;
    const hasIncomplete = drafts.some(
      (c) => (c.term.trim() && !c.definition.trim()) || (!c.term.trim() && c.definition.trim()),
    );
    if (hasIncomplete) {
      setFeedback({
        type: 'error',
        text: 'Vui lòng điền đủ cả Thuật ngữ và Nghĩa cho các thẻ đang nhập dở, hoặc xóa thẻ thừa.',
      });
      return;
    }

    const validCards = drafts.filter((c) => c.term.trim() && c.definition.trim());
    if (validCards.length === 0) return;

    setIsCreating(true);
    setFeedback(null);

    const savedIds = new Set<string>();
    let lastDocumentId: string | null = null;
    let lastDriveWarning: string | null = null;

    try {
      for (const card of validCards) {
        if (target.kind === 'vocab_file') {
          const res = await addCardToVocabFileApi(target.id, {
            term: card.term.trim(),
            definition: card.definition.trim(),
          });
          lastDocumentId = res.card.document_id;
          if (res.drive_warning) lastDriveWarning = res.drive_warning;
        } else {
          const created = await createStudyCardApi({
            document_id: target.kind === 'doc' ? target.id : null,
            term: card.term.trim(),
            definition: card.definition.trim(),
          });
          lastDocumentId = created.document_id;
        }
        savedIds.add(card.id);
      }

      await onSaved(lastDocumentId);
      if (lastDriveWarning) pushToast('info', lastDriveWarning);
      pushToast(
        'success',
        validCards.length === 1
          ? `Đã lưu thẻ "${validCards[0].term.trim()}".`
          : `Đã lưu ${validCards.length} thẻ từ mới.`,
      );
      onClose();
    } catch (err) {
      if (savedIds.size > 0) {
        await onSaved(lastDocumentId);
        setDrafts((prev) => {
          const remaining = prev.filter((item) => !savedIds.has(item.id));
          return remaining.length > 0 ? remaining : [makeEmpty()];
        });
      }
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi lưu danh sách thẻ mới',
      });
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="study-add-card-panel">
      <div className="study-add-header">
        <h4>
          <Plus size={15} /> Thêm thẻ vào: <span>{destinationLabel}</span>
        </h4>
        <button type="button" className="btn-icon" onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      <div className="study-add-cards-list">
        {drafts.map((draft, idx) => (
          <div key={draft.id} className="study-add-card-item">
            <div className="study-add-card-item-head">
              <span className="study-add-card-index">Từ mới #{idx + 1}</span>
              {drafts.length > 1 && (
                <button
                  type="button"
                  className="tiny-icon-btn danger"
                  aria-label={`Xóa từ mới ${idx + 1}`}
                  title="Xóa thẻ này"
                  disabled={isCreating}
                  onClick={() => removeRow(draft.id)}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>

            <div className="study-add-grid">
              <div className="form-field study-add-def">
                <label htmlFor={`study-new-term-${draft.id}`}>
                  Thuật ngữ / Cấu trúc tiếng Anh (Mặt trước)
                </label>
                <input
                  ref={(el) => {
                    inputRefs.current[draft.id] = el;
                  }}
                  id={`study-new-term-${draft.id}`}
                  type="text"
                  aria-label={`Thuật ngữ hoặc cấu trúc tiếng Anh ${idx + 1}`}
                  placeholder="VD: stipend, ubiquitous, Not only + aux + S + V..."
                  value={draft.term}
                  onChange={(e) => updateRow(draft.id, 'term', e.target.value)}
                  autoFocus={idx === 0}
                  disabled={isCreating}
                />
              </div>
              <div className="form-field study-add-def">
                <label htmlFor={`study-new-def-${draft.id}`}>
                  Nghĩa tiếng Việt / Giải thích / Ví dụ (Mặt sau)
                </label>
                <textarea
                  id={`study-new-def-${draft.id}`}
                  rows={2}
                  aria-label={`Nghĩa tiếng Việt hoặc giải thích ${idx + 1}`}
                  placeholder="VD: tiền trợ cấp / phụ cấp hàng tháng"
                  value={draft.definition}
                  onChange={(e) => updateRow(draft.id, 'definition', e.target.value)}
                  disabled={isCreating}
                />
              </div>
            </div>
          </div>
        ))}

        {isLastDraftComplete && !isCreating && (
          <div
            role="button"
            tabIndex={0}
            className="study-add-more-bar"
            onClick={appendRow}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                appendRow();
              }
            }}
          >
            <Plus size={15} />
            <span>Thêm</span>
          </div>
        )}
      </div>

      {feedback && (
        <div className={`study-add-feedback${feedback.type === 'error' ? ' error' : ''}`}>
          {feedback.text}
        </div>
      )}

      <div className="study-add-actions">
        <button type="button" className="btn-ghost-sm" disabled={isCreating} onClick={onClose}>
          Đóng
        </button>
        <button
          type="button"
          className="btn-primary-sm"
          disabled={validDraftCount === 0 || isCreating}
          onClick={() => void handleSave()}
        >
          {isCreating
            ? 'Đang lưu...'
            : validDraftCount > 1
              ? `Lưu (${validDraftCount} thẻ)`
              : 'Lưu'}
        </button>
      </div>
    </div>
  );
};
