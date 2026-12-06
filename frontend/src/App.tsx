import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  BookOpen,
  Cloud,
  Database,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Home,
  Settings,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { DEFAULT_PRESETS } from './db/dekidb';
import {
  checkBackendHealth,
  createAnnotationApi,
  createManualFlashcardApi,
  createPresetApi,
  deleteAnnotationApi,
  deleteDocument,
  deleteFlashcardApi,
  downloadExportFile,
  fetchDocumentPdfBuffer,
  fetchDocumentWorkspace,
  listDocuments,
  listPresetsApi,
  runFlaggedExtraction,
  toggleAllFlashcardsApi,
  updateAnnotationApi,
  updateDocument,
  updateFlashcardApi,
  updatePresetApi,
  uploadDocument,
} from './services/api';
import { loadPdfFromBuffer } from './services/pdfService';
import type {
  AiRuntimeSettings,
  AnnotationItem,
  DocumentSummary,
  ExportPreset,
  ExtractionBatch,
  FlashcardDraft,
  ItemType,
  NormalizedRect,
  PdfDocument,
} from './types/erd';
import { PdfWorkspace } from './components/PdfWorkspace';
import { ReviewExportView } from './components/ReviewExportView';
import { AiSettingsModal } from './components/AiSettingsModal';

type AppTab = 'reader' | 'review';

interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export const App: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('reader');
  const [recentDocs, setRecentDocs] = useState<DocumentSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<PdfDocument | null>(null);
  const [pdfProxy, setPdfProxy] = useState<PDFDocumentProxy | null>(null);
  const [pageTextCache, setPageTextCache] = useState<Map<number, string>>(() => new Map());

  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [drafts, setDrafts] = useState<FlashcardDraft[]>([]);
  const [latestBatch, setLatestBatch] = useState<ExtractionBatch | null>(null);
  const [presets, setPresets] = useState<ExportPreset[]>(DEFAULT_PRESETS);

  const [focusedPage, setFocusedPage] = useState<number | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const [backendDefaultProvider, setBackendDefaultProvider] = useState('heuristic');
  const [backendInfo, setBackendInfo] = useState<{ db: string; storage: string } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiRuntimeSettings>(() => {
    try {
      const saved = sessionStorage.getItem('dekipdf_ai_settings');
      if (saved) return JSON.parse(saved) as AiRuntimeSettings;
    } catch {
      // ignore
    }
    return {
      provider: 'auto',
      apiKey: '',
      aiModel: '',
      preserveEditedOnRescan: true,
    };
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((kind: ToastMessage['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshRecentDocs = useCallback(async () => {
    try {
      const docs = await listDocuments();
      setRecentDocs(docs);
    } catch {
      // ignore on transient boot
    }
  }, []);

  const refreshWorkspace = useCallback(async (documentId: string) => {
    const ws = await fetchDocumentWorkspace(documentId);
    setCurrentDoc(ws.document);
    setAnnotations(ws.annotations);
    setDrafts(ws.drafts);
    setLatestBatch(ws.latest_batch);
  }, []);

  useEffect(() => {
    async function init() {
      const [health, loadedPresets, docs] = await Promise.all([
        checkBackendHealth(),
        listPresetsApi().catch(() => DEFAULT_PRESETS),
        listDocuments().catch(() => [] as DocumentSummary[]),
      ]);
      setPresets(loadedPresets.length > 0 ? loadedPresets : DEFAULT_PRESETS);
      setRecentDocs(docs);
      if (health) {
        setBackendDefaultProvider(health.default_provider);
        setBackendInfo({
          db: health.db_dialect || 'mysql',
          storage: health.storage_mode || 'local',
        });
      }
    }
    init();
  }, []);

  const openPdfBuffer = useCallback(
    async (buffer: ArrayBuffer, fileName: string) => {
      setIsLoadingPdf(true);
      try {
        const loaded = await loadPdfFromBuffer(buffer);
        const { document: savedDoc, is_restored } = await uploadDocument({
          buffer,
          fileName,
          totalPages: loaded.totalPages,
          hasTextLayer: loaded.hasTextLayer,
        });

        setPdfProxy(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setActiveTab('reader');
        setFocusedPage(1);

        await refreshWorkspace(savedDoc.id);
        await refreshRecentDocs();

        const storageLabel = savedDoc.storage_type === 'gdrive' ? 'Google Drive' : 'Server Disk';
        if (is_restored) {
          pushToast('info', `Đã nhận diện & khôi phục dữ liệu đã lưu cho "${savedDoc.title}".`);
        } else {
          pushToast(
            'success',
            `Đã lưu "${savedDoc.title}" (${savedDoc.total_pages} trang) lên ${storageLabel}.`,
          );
        }
      } catch (err) {
        console.error(err);
        pushToast(
          'error',
          `Không thể mở/lưu file PDF: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
        );
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [pushToast, refreshRecentDocs, refreshWorkspace],
  );

  const handleOpenSavedDocument = async (docSummary: DocumentSummary, targetTab: AppTab = 'reader') => {
    setIsLoadingPdf(true);
    try {
      if (targetTab === 'reader') {
        const [buffer, ws] = await Promise.all([
          fetchDocumentPdfBuffer(docSummary.id),
          fetchDocumentWorkspace(docSummary.id),
        ]);
        const loaded = await loadPdfFromBuffer(buffer);
        setPdfProxy(loaded.pdfDoc);
        setPageTextCache(loaded.pageTextCache);
        setCurrentDoc(ws.document);
        setAnnotations(ws.annotations);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
        setActiveTab('reader');
        setFocusedPage(1);
      } else {
        const ws = await fetchDocumentWorkspace(docSummary.id);
        setPdfProxy(null);
        setPageTextCache(new Map());
        setCurrentDoc(ws.document);
        setAnnotations(ws.annotations);
        setDrafts(ws.drafts);
        setLatestBatch(ws.latest_batch);
        setActiveTab('review');
      }
      await refreshRecentDocs();
    } catch (err) {
      pushToast(
        'error',
        `Không mở được tài liệu: ${err instanceof Error ? err.message : 'Lỗi không xác định'}`,
      );
    } finally {
      setIsLoadingPdf(false);
    }
  };

  const handleDeleteSavedDocument = async (docSummary: DocumentSummary) => {
    try {
      await deleteDocument(docSummary.id);
      if (currentDoc?.id === docSummary.id) {
        setCurrentDoc(null);
        setPdfProxy(null);
      }
      await refreshRecentDocs();
      pushToast('info', `Đã xóa tài liệu "${docSummary.title}".`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xóa tài liệu');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await openPdfBuffer(buffer, file.name);
    e.target.value = '';
  };

  const handleLoadSamplePdf = async () => {
    try {
      const res = await fetch('/sample-english-reading.pdf');
      if (!res.ok) throw new Error('Không tìm thấy file PDF mẫu.');
      const buffer = await res.arrayBuffer();
      await openPdfBuffer(buffer, 'sample-english-reading.pdf');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi tải PDF mẫu');
    }
  };

  const handleGoHome = async () => {
    setCurrentDoc(null);
    setPdfProxy(null);
    setPageTextCache(new Map());
    await refreshRecentDocs();
  };

  const handleCreateAnnotation = async (payload: {
    pageNumber: number;
    itemType: ItemType;
    selectedText: string | null;
    userInput: string | null;
    contextText: string | null;
    rects: NormalizedRect[];
    color: string;
    isFlagged: boolean;
  }) => {
    if (!currentDoc) return;
    await createAnnotationApi(currentDoc.id, {
      page_number: payload.pageNumber,
      item_type: payload.itemType,
      selected_text: payload.selectedText,
      user_input: payload.userInput,
      context_text: payload.contextText,
      anchor_json: {
        rects: payload.rects,
        notePosition: payload.rects[0]
          ? { x: payload.rects[0].x, y: payload.rects[0].y }
          : { x: 0.9, y: 0.08 },
      },
      color: payload.color,
      is_flagged: payload.isFlagged,
    });
    await refreshWorkspace(currentDoc.id);
    pushToast(
      'success',
      payload.itemType === 'highlight' ? 'Đã lưu Highlight.' : 'Đã lưu Note cấu trúc.',
    );
  };

  const handleUpdateAnnotation = async (id: string, patch: Partial<AnnotationItem>) => {
    if (!currentDoc) return;
    await updateAnnotationApi(id, {
      user_input: patch.user_input,
      color: patch.color,
      is_flagged: patch.is_flagged,
    });
    await refreshWorkspace(currentDoc.id);
  };

  const handleDeleteAnnotation = async (id: string) => {
    if (!currentDoc) return;
    await deleteAnnotationApi(id);
    await refreshWorkspace(currentDoc.id);
  };

  const handleScanFlagged = async () => {
    if (!currentDoc) return;
    const flaggedItems = annotations.filter((a) => a.is_flagged);
    if (flaggedItems.length === 0) {
      pushToast('info', 'Hãy cắm cờ ít nhất 1 Highlight hoặc Note trước khi quét AI.');
      return;
    }

    setIsScanning(true);
    try {
      const response = await runFlaggedExtraction({
        documentId: currentDoc.id,
        documentTitle: currentDoc.title,
        items: flaggedItems,
        provider: aiSettings.provider,
        apiKey: aiSettings.apiKey,
        aiModel: aiSettings.aiModel,
        preserveEdited: aiSettings.preserveEditedOnRescan,
      });

      await refreshWorkspace(currentDoc.id);

      if (response.status === 'failed') {
        pushToast('error', response.error_message || 'Quét AI thất bại.');
      } else {
        const extra =
          response.skipped_edited_count > 0
            ? ` (giữ nguyên ${response.skipped_edited_count} thẻ đã tự sửa)`
            : '';
        pushToast('success', `AI (${response.ai_model}) đã tạo ${response.added_count} thẻ nháp${extra}.`);
        setActiveTab('review');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi kết nối FastAPI');
    } finally {
      setIsScanning(false);
    }
  };

  const handleUpdateDraft = async (id: string, patch: Partial<FlashcardDraft>) => {
    if (!currentDoc) return;
    // Optimistic update for smooth textarea typing, then sync
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    await updateFlashcardApi(id, {
      term: patch.term,
      definition: patch.definition,
      is_selected: patch.is_selected,
      review_status: patch.review_status,
    });
  };

  const handleDeleteDraft = async (id: string) => {
    if (!currentDoc) return;
    await deleteFlashcardApi(id);
    await refreshWorkspace(currentDoc.id);
  };

  const handleAddManualDraft = async (
    term: string,
    definition: string,
    pageNumber: number | null,
  ) => {
    if (!currentDoc) return;
    await createManualFlashcardApi(currentDoc.id, {
      term,
      definition,
      page_number: pageNumber,
    });
    await refreshWorkspace(currentDoc.id);
  };

  const handleToggleAllSelection = async (selected: boolean) => {
    if (!currentDoc) return;
    await toggleAllFlashcardsApi(currentDoc.id, selected);
    await refreshWorkspace(currentDoc.id);
  };

  const activePreset = useMemo(() => {
    if (currentDoc?.last_export_preset_id) {
      const found = presets.find((p) => p.id === currentDoc.last_export_preset_id);
      if (found) return found;
    }
    return presets.find((p) => p.is_default) || presets[0] || DEFAULT_PRESETS[0];
  }, [currentDoc, presets]);

  const handleSelectPreset = async (presetId: string) => {
    if (!currentDoc) return;
    const updated = await updateDocument(currentDoc.id, { last_export_preset_id: presetId });
    setCurrentDoc(updated);
  };

  const handleUpdateActivePreset = async (patch: Partial<ExportPreset>) => {
    const updated = await updatePresetApi(activePreset.id, {
      name: patch.name,
      export_format: patch.export_format,
      term_def_delimiter: patch.term_def_delimiter,
      card_delimiter: patch.card_delimiter,
      include_header: patch.include_header,
      escape_strategy: patch.escape_strategy,
      is_default: patch.is_default,
    });
    setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleSaveAsNewPreset = async (name: string) => {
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
  };

  const handleDownloadExport = async () => {
    if (!currentDoc) return;
    const selected = drafts.filter((d) => d.is_selected);
    if (selected.length === 0) return;

    setIsExporting(true);
    try {
      const { conflictsHeader } = await downloadExportFile({
        documentTitle: currentDoc.title,
        preset: activePreset,
        cards: selected,
      });
      if (conflictsHeader) {
        pushToast(
          'info',
          `Đã xuất ${selected.length} thẻ (đã xử lý xung đột delimiter BR-05 ở thẻ: ${conflictsHeader}).`,
        );
      } else {
        pushToast('success', `Đã xuất ${selected.length} thẻ ra file .${activePreset.export_format}.`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi xuất file');
    } finally {
      setIsExporting(false);
    }
  };

  const flaggedCount = annotations.filter((a) => a.is_flagged).length;

  return (
    <div className="app-shell">
      <header className="top-navbar">
        <div className="brand-block">
          <div className="brand-logo">DP</div>
          <div>
            <div className="brand-title">DekiPdf</div>
            <div className="brand-sub">
              {backendInfo
                ? `DB: ${backendInfo.db.toUpperCase()} · Storage: ${backendInfo.storage === 'gdrive' ? 'Google Drive' : 'Local'}`
                : 'PDF English Flashcard Studio'}
            </div>
          </div>
        </div>

        {currentDoc && (
          <nav className="main-tabs">
            <button
              type="button"
              className={`main-tab-btn ${activeTab === 'reader' ? 'active' : ''}`}
              onClick={async () => {
                if (!pdfProxy) {
                  await handleOpenSavedDocument(
                    { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                    'reader',
                  );
                } else {
                  setActiveTab('reader');
                }
              }}
            >
              <BookOpen size={15} />
              Đọc PDF & Đánh dấu
              <span className="tab-badge">{flaggedCount} cờ</span>
            </button>
            <button
              type="button"
              className={`main-tab-btn ${activeTab === 'review' ? 'active' : ''}`}
              onClick={() => setActiveTab('review')}
            >
              <FileSpreadsheet size={15} />
              Review & Xuất thẻ
              <span className="tab-badge">{drafts.length}</span>
            </button>
          </nav>
        )}

        <div className="header-actions">
          {currentDoc && (
            <>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={handleGoHome}
                title="Quay về danh sách tài liệu đã lưu"
              >
                <Home size={14} /> Tài liệu
              </button>
              <span className="active-doc-pill" title={currentDoc.file_name}>
                <FileText size={14} /> {currentDoc.title}
              </span>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={isLoadingPdf}
          >
            <Upload size={14} /> {isLoadingPdf ? 'Đang xử lý...' : 'Mở PDF'}
          </button>
          <button
            type="button"
            className="btn-icon"
            title="Cấu hình AI"
            onClick={() => setIsSettingsOpen(true)}
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      <main className="app-main">
        {!currentDoc || (activeTab === 'reader' && !pdfProxy) ? (
          <div className="welcome-screen">
            <div className="welcome-hero">
              <div className="hero-badge">
                <Database size={14} /> MySQL +{' '}
                {backendInfo?.storage === 'gdrive' ? 'Google Drive' : 'Server Storage'} + FastAPI AI
              </div>
              <h1>Học tiếng Anh từ tài liệu PDF & Xuất Flashcard tức thì</h1>
              <p>
                Tải file PDF có text layer để lưu lên hệ thống, bôi đen từ vựng để{' '}
                <strong>Highlight</strong> kèm nghĩa hoặc tạo <strong>Note</strong> cấu trúc câu,
                cắm cờ và dùng AI xuất ra <code>.xlsx</code>, <code>.txt</code> hoặc{' '}
                <code>.csv</code> cho Quizlet / Anki.
              </p>

              <div className="hero-cta-row">
                <button
                  type="button"
                  className="btn-primary-lg"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoadingPdf}
                >
                  <FolderOpen size={18} /> Chọn file PDF từ máy tính
                </button>
                <button
                  type="button"
                  className="btn-secondary-lg"
                  onClick={handleLoadSamplePdf}
                  disabled={isLoadingPdf}
                >
                  <BookOpen size={18} /> Dùng thử PDF tiếng Anh mẫu
                </button>
              </div>
            </div>

            <div className="recent-docs-card">
              <h3>Tài liệu đã lưu ({recentDocs.length})</h3>
              <p className="recent-hint">
                Bấm <strong>Mở lại PDF</strong> để tiếp tục đọc và đánh dấu tại đúng trạng thái đã
                lưu, hoặc <strong>Mở Review</strong> để xem/xuất nhanh các thẻ flashcard.
              </p>
              {recentDocs.length === 0 ? (
                <div className="empty-state-sm">
                  Chưa có tài liệu nào được lưu trong database. Hãy chọn một file PDF để bắt đầu.
                </div>
              ) : (
                <div className="recent-docs-list">
                  {recentDocs.map((d) => (
                    <div key={d.id} className="recent-doc-item">
                      <div className="recent-doc-info">
                        <div className="recent-doc-title-row">
                          <strong>{d.title}</strong>
                          <span className={`storage-badge ${d.storage_type || 'local'}`}>
                            {d.storage_type === 'gdrive' ? (
                              <>
                                <Cloud size={11} /> Google Drive
                              </>
                            ) : (
                              <>
                                <HardDrive size={11} /> Local
                              </>
                            )}
                          </span>
                        </div>
                        <div className="recent-doc-meta">
                          {d.total_pages} trang · {(d.file_size_bytes / 1024).toFixed(0)} KB ·{' '}
                          {d.annotation_count} đánh dấu ({d.flagged_count} cờ) · {d.draft_count}{' '}
                          thẻ · Mở: {new Date(d.last_opened_at).toLocaleString('vi-VN')}
                        </div>
                      </div>
                      <div className="recent-doc-actions">
                        <button
                          type="button"
                          className="btn-primary-sm"
                          disabled={isLoadingPdf}
                          onClick={() => handleOpenSavedDocument(d, 'reader')}
                        >
                          <BookOpen size={13} /> Mở lại PDF
                        </button>
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          disabled={isLoadingPdf}
                          onClick={() => handleOpenSavedDocument(d, 'review')}
                        >
                          <Sparkles size={13} /> Mở Review
                        </button>
                        <button
                          type="button"
                          className="icon-danger-btn"
                          title="Xóa tài liệu này"
                          onClick={() => handleDeleteSavedDocument(d)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : activeTab === 'reader' && pdfProxy ? (
          <PdfWorkspace
            doc={currentDoc}
            pdfDoc={pdfProxy}
            pageTextCache={pageTextCache}
            annotations={annotations}
            focusedPage={focusedPage}
            isScanning={isScanning}
            onCreateAnnotation={handleCreateAnnotation}
            onUpdateAnnotation={handleUpdateAnnotation}
            onDeleteAnnotation={handleDeleteAnnotation}
            onScanFlagged={handleScanFlagged}
          />
        ) : (
          <ReviewExportView
            doc={currentDoc}
            latestBatch={latestBatch}
            drafts={drafts}
            presets={presets}
            activePreset={activePreset}
            isExporting={isExporting}
            onUpdateDraft={handleUpdateDraft}
            onDeleteDraft={handleDeleteDraft}
            onAddManualDraft={handleAddManualDraft}
            onToggleAllSelection={handleToggleAllSelection}
            onSelectPreset={handleSelectPreset}
            onUpdateActivePreset={handleUpdateActivePreset}
            onSaveAsNewPreset={handleSaveAsNewPreset}
            onDownloadExport={handleDownloadExport}
            onJumpToPdfPage={async (p) => {
              if (!pdfProxy) {
                await handleOpenSavedDocument(
                  { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                  'reader',
                );
              }
              setFocusedPage(p);
              setActiveTab('reader');
            }}
            onBackToPdf={async () => {
              if (!pdfProxy) {
                await handleOpenSavedDocument(
                  { ...currentDoc, annotation_count: 0, flagged_count: 0, draft_count: 0 },
                  'reader',
                );
              } else {
                setActiveTab('reader');
              }
            }}
          />
        )}
      </main>

      <AiSettingsModal
        isOpen={isSettingsOpen}
        settings={aiSettings}
        backendDefaultProvider={backendDefaultProvider}
        onClose={() => setIsSettingsOpen(false)}
        onSave={(next) => {
          setAiSettings(next);
          try {
            sessionStorage.setItem('dekipdf_ai_settings', JSON.stringify(next));
          } catch {
            // ignore
          }
          pushToast('success', 'Đã cập nhật cấu hình AI cho phiên làm việc.');
        }}
      />

      <div className="toast-container">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
