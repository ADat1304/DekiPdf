import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type {
  ExportPreset,
  ExtractionBatch,
  FlashcardDraft,
  PdfDocument,
} from '../../types/erd';
import { DEFAULT_PRESETS } from '../../shared/constants/presets';
import {
  createManualFlashcardApi,
  createPresetApi,
  deleteFlashcardApi,
  downloadExportFile,
  fetchDocumentWorkspace,
  toggleAllFlashcardsApi,
  updateDocument,
  updateFlashcardApi,
  updatePresetApi,
} from '../../shared/api';
import { useKeyedDebouncedCallback } from '../../shared/hooks/useDebouncedCallback';
import { useGoBack } from '../../shared/hooks/useGoBack';
import { isManualDeckDoc, useDocuments } from '../../app/providers/DocumentsProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { DraftsTable } from './components/DraftsTable';
import { ExportConfigSidebar } from './components/ExportConfigSidebar';

export const ReviewPage: React.FC = () => {
  const { docId } = useParams<{ docId: string }>();
  const navigate = useNavigate();
  const goBackOrFallback = useGoBack();

  const {
    presets,
    setPresets,
    setActiveDoc,
    setActiveDocStats,
    refreshRecentDocs,
    openSaveToFolder,
  } = useDocuments();
  const { pushToast } = useToast();

  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [latestBatch, setLatestBatch] = useState<ExtractionBatch | null>(null);
  const [drafts, setDrafts] = useState<FlashcardDraft[]>([]);
  const [flaggedCount, setFlaggedCount] = useState(0);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const closeExport = useCallback(() => setIsExportOpen(false), []);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const pendingDraftPatchesRef = useRef<Map<string, Partial<FlashcardDraft>>>(new Map());
  const pendingPresetPatchRef = useRef<Partial<ExportPreset>>({});

  useEffect(() => {
    if (!docId) {
      navigate('/library', { replace: true });
      return;
    }

    let active = true;
    setIsLoading(true);
    fetchDocumentWorkspace(docId)
      .then((ws) => {
        if (!active) return;
        setDoc(ws.document);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
        setFlaggedCount(ws.annotations.filter((a) => a.is_flagged).length);
      })
      .catch((err) => {
        if (!active) return;
        pushToast(
          'error',
          `Không tải được dữ liệu Review: ${err instanceof Error ? err.message : 'Lỗi'}`,
        );
        navigate('/library', { replace: true });
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [docId, navigate, pushToast]);

  useEffect(() => {
    if (!doc) return;
    setActiveDoc(doc);
    setActiveDocStats({ flaggedCount });
  }, [doc, flaggedCount, setActiveDoc, setActiveDocStats]);

  const debouncedDraftSync = useKeyedDebouncedCallback(
    async (draftId: string) => {
      const patch = pendingDraftPatchesRef.current.get(draftId);
      if (!patch) return;
      pendingDraftPatchesRef.current.delete(draftId);
      try {
        await updateFlashcardApi(draftId, {
          term: patch.term,
          definition: patch.definition,
          is_selected: patch.is_selected,
          review_status: patch.review_status,
        });
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu chỉnh sửa thẻ');
        if (docId) {
          const ws = await fetchDocumentWorkspace(docId).catch(() => null);
          if (ws) setDrafts(ws.drafts);
        }
      }
    },
    450,
  );

  const handleChangeDraftText = useCallback(
    (id: string, patch: Partial<FlashcardDraft>) => {
      setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
      const merged = { ...(pendingDraftPatchesRef.current.get(id) || {}), ...patch };
      pendingDraftPatchesRef.current.set(id, merged);
      debouncedDraftSync.schedule(id);
    },
    [debouncedDraftSync],
  );

  const handleToggleDraftSelection = useCallback(
    async (id: string, isSelected: boolean) => {
      setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, is_selected: isSelected } : d)));
      try {
        await updateFlashcardApi(id, { is_selected: isSelected });
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái chọn');
        setDrafts((prev) =>
          prev.map((d) => (d.id === id ? { ...d, is_selected: !isSelected } : d)),
        );
      }
    },
    [pushToast],
  );

  const handleDeleteDraft = useCallback(
    async (id: string) => {
      debouncedDraftSync.cancel(id);
      pendingDraftPatchesRef.current.delete(id);
      try {
        await deleteFlashcardApi(id);
        setDrafts((prev) => prev.filter((d) => d.id !== id));
        void refreshRecentDocs();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa thẻ');
      }
    },
    [debouncedDraftSync, pushToast, refreshRecentDocs],
  );

  /** Only the deck names: the cards on screen may have edits that are not saved yet. */
  const refreshDeckNames = useCallback(async (id: string) => {
    try {
      const { drafts: saved } = await fetchDocumentWorkspace(id);
      const names = new Map(saved.map((d) => [d.id, d.deck_names]));
      setDrafts((prev) => prev.map((d) => ({ ...d, deck_names: names.get(d.id) ?? d.deck_names })));
    } catch (err) {
      console.error('Failed to refresh which decks have each word:', err);
    }
  }, []);

  const handleAddManualDraft = useCallback(
    async (term: string, definition: string, pageNumber: number | null) => {
      if (!doc) return;
      try {
        const created = await createManualFlashcardApi(doc.id, {
          term,
          definition,
          page_number: pageNumber,
        });
        setDrafts((prev) => [...prev, created]);
        void refreshDeckNames(doc.id);
        void refreshRecentDocs();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi thêm thẻ thủ công');
      }
    },
    [doc, pushToast, refreshDeckNames, refreshRecentDocs],
  );

  const handleToggleAllSelection = useCallback(
    async (selected: boolean) => {
      if (!doc) return;
      setDrafts((prev) => prev.map((d) => ({ ...d, is_selected: selected })));
      try {
        await toggleAllFlashcardsApi(doc.id, selected);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật chọn tất cả');
        const ws = await fetchDocumentWorkspace(doc.id).catch(() => null);
        if (ws) setDrafts(ws.drafts);
      }
    },
    [doc, pushToast],
  );

  const activePreset = useMemo(() => {
    if (doc?.last_export_preset_id) {
      const found = presets.find((p) => p.id === doc.last_export_preset_id);
      if (found) return found;
    }
    return presets.find((p) => p.is_default) || presets[0] || DEFAULT_PRESETS[0];
  }, [doc, presets]);

  const handleSelectPreset = useCallback(
    async (presetId: string) => {
      if (!doc) return;
      try {
        const updated = await updateDocument(doc.id, { last_export_preset_id: presetId });
        setDoc(updated);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi chọn preset');
      }
    },
    [doc, pushToast],
  );

  const debouncedPresetSync = useKeyedDebouncedCallback(
    async (presetId: string) => {
      const patch = pendingPresetPatchRef.current;
      if (Object.keys(patch).length === 0) return;
      pendingPresetPatchRef.current = {};
      try {
        const updated = await updatePresetApi(presetId, {
          name: patch.name,
          export_format: patch.export_format,
          term_def_delimiter: patch.term_def_delimiter,
          card_delimiter: patch.card_delimiter,
          include_header: patch.include_header,
          escape_strategy: patch.escape_strategy,
          is_default: patch.is_default,
        });
        setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu preset');
      }
    },
    450,
  );

  const handleUpdateActivePreset = useCallback(
    (patch: Partial<ExportPreset>, debounced = false) => {
      const presetId = activePreset.id;
      setPresets((prev) => prev.map((p) => (p.id === presetId ? { ...p, ...patch } : p)));
      pendingPresetPatchRef.current = { ...pendingPresetPatchRef.current, ...patch };
      if (debounced) {
        debouncedPresetSync.schedule(presetId);
      } else {
        debouncedPresetSync.cancel(presetId);
        const immediatePatch = pendingPresetPatchRef.current;
        pendingPresetPatchRef.current = {};
        void updatePresetApi(presetId, {
          name: immediatePatch.name,
          export_format: immediatePatch.export_format,
          term_def_delimiter: immediatePatch.term_def_delimiter,
          card_delimiter: immediatePatch.card_delimiter,
          include_header: immediatePatch.include_header,
          escape_strategy: immediatePatch.escape_strategy,
          is_default: immediatePatch.is_default,
        })
          .then((updated) => {
            setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          })
          .catch((err) => {
            pushToast('error', err instanceof Error ? err.message : 'Lỗi cập nhật preset');
          });
      }
    },
    [activePreset.id, debouncedPresetSync, pushToast, setPresets],
  );

  const handleSaveAsNewPreset = useCallback(
    async (name: string) => {
      try {
        const created = await createPresetApi({
          name,
          export_format: activePreset.export_format,
          term_def_delimiter: activePreset.term_def_delimiter,
          card_delimiter: activePreset.card_delimiter,
          include_header: activePreset.include_header,
          escape_strategy: activePreset.escape_strategy,
          is_default: false,
        });
        setPresets((prev) => [...prev, created]);
        await handleSelectPreset(created.id);
        pushToast('success', `Đã lưu preset "${name}".`);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi tạo preset mới');
      }
    },
    [activePreset, handleSelectPreset, pushToast, setPresets],
  );

  const selectedDrafts = useMemo(() => drafts.filter((d) => d.is_selected), [drafts]);

  const handleDownloadExport = useCallback(async () => {
    if (!doc || selectedDrafts.length === 0) return;
    debouncedDraftSync.flush();
    debouncedPresetSync.flush();

    setIsExporting(true);
    try {
      const { conflictsHeader } = await downloadExportFile({
        documentTitle: doc.title,
        preset: activePreset,
        cards: selectedDrafts,
      });
      if (conflictsHeader) {
        pushToast(
          'info',
          `Đã xuất ${selectedDrafts.length} thẻ (đã xử lý xung đột delimiter BR-05 ở thẻ: ${conflictsHeader}).`,
        );
      } else {
        pushToast(
          'success',
          `Đã xuất ${selectedDrafts.length} thẻ ra file .${activePreset.export_format}.`,
        );
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xuất file');
    } finally {
      setIsExporting(false);
    }
  }, [activePreset, debouncedDraftSync, debouncedPresetSync, doc, pushToast, selectedDrafts]);

  if (isLoading || !doc) {
    return (
      <div className="welcome-screen">
        <div className="empty-state-lg">Đang tải bảng Review...</div>
      </div>
    );
  }

  return (
    <div className="review-export-grid">
      <DraftsTable
        doc={doc}
        latestBatch={latestBatch}
        drafts={drafts}
        onChangeDraftText={handleChangeDraftText}
        onFlushDraft={(id) => debouncedDraftSync.flush(id)}
        onToggleDraftSelection={handleToggleDraftSelection}
        onDeleteDraft={handleDeleteDraft}
        onAddManualDraft={handleAddManualDraft}
        onToggleAllSelection={handleToggleAllSelection}
        onSaveToFolder={() => openSaveToFolder(doc, drafts.length, () => void refreshDeckNames(doc.id))}
        isExportOpen={isExportOpen}
        onOpenExport={() => setIsExportOpen(true)}
        onJumpToPdfPage={(pageNumber) => {
          if (isManualDeckDoc(doc)) {
            pushToast(
              'info',
              'Bộ thẻ tự tạo không có file PDF — hãy chọn một file PDF trong thư viện.',
            );
            navigate('/library');
            return;
          }
          navigate(`/reader/${doc.id}`, { state: { focusedPage: pageNumber } });
        }}
        onBackToPdf={() => {
          if (isManualDeckDoc(doc)) {
            goBackOrFallback('/library');
            return;
          }
          navigate(`/reader/${doc.id}`);
        }}
      />

      {isExportOpen && (
        <button
          type="button"
          className="reader-sheet-backdrop"
          aria-label="Đóng cấu hình xuất file"
          onClick={closeExport}
        />
      )}

      <ExportConfigSidebar
        selectedDrafts={selectedDrafts}
        presets={presets}
        activePreset={activePreset}
        isExporting={isExporting}
        isOpen={isExportOpen}
        onClose={closeExport}
        onSelectPreset={handleSelectPreset}
        onUpdateActivePreset={handleUpdateActivePreset}
        onFlushPresetUpdate={() => debouncedPresetSync.flush(activePreset.id)}
        onSaveAsNewPreset={handleSaveAsNewPreset}
        onDownloadExport={handleDownloadExport}
      />
    </div>
  );
};

export default ReviewPage;
