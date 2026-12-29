import React, { useEffect, useState } from 'react';
import {
  Bell,
  Cpu,
  FileText,
  Keyboard,
  KeyRound,
  RotateCcw,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router';
import type { AiProvider } from '../../types/erd';
import { useAuth } from '../../app/providers/AuthProvider';
import { usePreferences, type AppTheme } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import { fetchExplainPrompt, updateExplainPrompt, type ExplainPrompt } from '../../shared/api';
import { useGoBack } from '../../shared/hooks/useGoBack';
import { isOneSignalEnabled } from '../../shared/services/oneSignal';
import { NotificationSettingsSection } from './NotificationSettingsSection';
import {
  DEFAULT_KEYBOARD_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  SHORTCUT_GROUPS,
  eventToShortcutCombo,
  formatShortcutLabel,
  type KeyboardShortcutsMap,
  type ShortcutActionId,
} from '../../shared/constants/shortcuts';

type SettingsSectionId = 'general' | 'shortcuts' | 'ai' | 'notifications' | 'system';

const ALL_SETTINGS_NAV_ITEMS: Array<{
  id: SettingsSectionId;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'general',
    label: 'Đọc PDF & Giao diện',
    desc: 'Zoom, OCR, giao diện & thẻ',
    icon: <FileText size={16} />,
  },
  {
    id: 'shortcuts',
    label: 'Phím tắt bàn phím',
    desc: 'Tùy chỉnh phím cho laptop',
    icon: <Keyboard size={16} />,
  },
  {
    id: 'ai',
    label: 'AI',
    desc: 'Provider, API key & prompt',
    icon: <KeyRound size={16} />,
  },
  {
    id: 'notifications',
    label: 'Thông báo',
    desc: 'Nhắc học buổi sáng & tối',
    icon: <Bell size={16} />,
  },
  {
    id: 'system',
    label: 'Hệ thống',
    desc: 'Trạng thái kết nối Backend',
    icon: <SlidersHorizontal size={16} />,
  },
];

const SETTINGS_NAV_ITEMS = ALL_SETTINGS_NAV_ITEMS.filter(
  (item) => item.id !== 'notifications' || isOneSignalEnabled(),
);

export const SettingsPage: React.FC = () => {
  const { backendDefaultProvider, backendInfo } = useAuth();
  const { theme, setTheme, aiSettings, preferences, saveSettings } = usePreferences();
  const { pushToast } = useToast();
  const goBackOrFallback = useGoBack();

  const [searchParams] = useSearchParams();
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(
    () => SETTINGS_NAV_ITEMS.find((item) => item.id === searchParams.get('section'))?.id ?? 'general',
  );
  const [ctrlWheelZoom, setCtrlWheelZoom] = useState(preferences.ctrlWheelZoom);
  const [autoOcrOnUpload, setAutoOcrOnUpload] = useState(preferences.autoOcrOnUpload);
  const [flashcardFront, setFlashcardFront] = useState<'en' | 'vi'>(preferences.flashcardFront);
  const [shortcuts, setShortcuts] = useState<KeyboardShortcutsMap>(() => ({
    ...preferences.shortcuts,
  }));
  const [recordingActionId, setRecordingActionId] = useState<ShortcutActionId | null>(null);

  const [provider, setProvider] = useState<AiProvider>(aiSettings.provider);
  const [apiKey, setApiKey] = useState(aiSettings.apiKey);
  const [aiModel, setAiModel] = useState(aiSettings.aiModel);
  const [preserveEditedOnRescan, setPreserveEditedOnRescan] = useState(
    aiSettings.preserveEditedOnRescan,
  );

  /** As saved on the server; null until loaded. */
  const [savedPrompt, setSavedPrompt] = useState<ExplainPrompt | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [explainPrompt, setExplainPrompt] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const needsPrompt = activeSection === 'ai' && savedPrompt === null && promptError === null;
  useEffect(() => {
    if (!needsPrompt) return;
    let cancelled = false;
    fetchExplainPrompt()
      .then((loaded) => {
        if (cancelled) return;
        setSavedPrompt(loaded);
        setExplainPrompt(loaded.prompt);
      })
      .catch((err) => {
        if (!cancelled) setPromptError(err instanceof Error ? err.message : 'Lỗi tải prompt');
      });
    return () => {
      cancelled = true;
    };
  }, [needsPrompt]);

  // Stop shortcut recording if switching away from shortcuts tab
  useEffect(() => {
    if (activeSection !== 'shortcuts' && recordingActionId) {
      setRecordingActionId(null);
    }
  }, [activeSection, recordingActionId]);

  // Capture key combination while user is rebinding a shortcut
  useEffect(() => {
    if (!recordingActionId) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingActionId(null);
        return;
      }

      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setShortcuts((prev) => ({ ...prev, [recordingActionId]: '' }));
        setRecordingActionId(null);
        return;
      }

      const combo = eventToShortcutCombo(e);
      if (!combo) return;

      setShortcuts((prev) => {
        const next = { ...prev };
        const conflictEntry = SHORTCUT_DEFINITIONS.find(
          (def) => def.id !== recordingActionId && next[def.id] === combo,
        );
        if (conflictEntry) {
          next[conflictEntry.id] = '';
          const currentDef = SHORTCUT_DEFINITIONS.find((def) => def.id === recordingActionId);
          pushToast(
            'info',
            `Đã chuyển phím "${formatShortcutLabel(combo)}" từ "${conflictEntry.label}" sang "${currentDef?.label || recordingActionId}".`,
          );
        }
        next[recordingActionId] = combo;
        return next;
      });
      setRecordingActionId(null);
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-shortcut-recorder]')) return;
      setRecordingActionId(null);
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [pushToast, recordingActionId]);

  const handleResetShortcuts = () => {
    setShortcuts({ ...DEFAULT_KEYBOARD_SHORTCUTS });
    setRecordingActionId(null);
    pushToast('info', 'Đã đặt lại toàn bộ phím tắt về mặc định (bấm Lưu cài đặt để áp dụng).');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (savedPrompt && explainPrompt !== savedPrompt.prompt) {
      setIsSaving(true);
      try {
        await updateExplainPrompt(explainPrompt);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu prompt');
        return; // stay here, so the text is not lost
      } finally {
        setIsSaving(false);
      }
    }
    saveSettings(
      { provider, apiKey, aiModel, preserveEditedOnRescan },
      { ctrlWheelZoom, autoOcrOnUpload, flashcardFront, shortcuts },
    );
    pushToast('success', 'Đã lưu cài đặt.');
    goBackOrFallback('/library');
  };

  const handleNavKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = SETTINGS_NAV_ITEMS.findIndex((item) => item.id === activeSection);
    if (idx < 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveSection(SETTINGS_NAV_ITEMS[(idx + 1) % SETTINGS_NAV_ITEMS.length].id);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveSection(
        SETTINGS_NAV_ITEMS[(idx - 1 + SETTINGS_NAV_ITEMS.length) % SETTINGS_NAV_ITEMS.length].id,
      );
    }
  };

  return (
    <div className="settings-shell">
      <aside className="settings-sidebar" aria-label="Danh mục cài đặt">
        <div
          className="settings-nav-list"
          role="tablist"
          aria-label="Mục cài đặt"
          onKeyDown={handleNavKeyDown}
        >
          {SETTINGS_NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`settings-nav-item ${isActive ? 'active' : ''}`}
                onClick={() => setActiveSection(item.id)}
              >
                <span className="settings-nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="settings-nav-copy">
                  <strong>{item.label}</strong>
                  <span>{item.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <div className="settings-main">
        <form className="settings-main-inner" onSubmit={(e) => void handleSubmit(e)}>
          <div className="settings-pane-body" role="tabpanel">
            {activeSection === 'general' && (
              <section className="settings-section-card">
                <div className="settings-section-head">
                  <FileText size={16} />
                  <div>
                    <h2>Đọc PDF &amp; Nhận diện chữ (OCR)</h2>
                    <p>Tùy chỉnh thao tác xem tài liệu, giao diện và xử lý PDF scan ảnh.</p>
                  </div>
                </div>

                <div className="settings-toggle-list">
                  <label className="setting-toggle-row" htmlFor="pref-ctrl-wheel-zoom">
                    <div className="setting-toggle-copy">
                      <strong>Giữ Ctrl + Cuộn chuột để phóng to / thu nhỏ PDF</strong>
                      <span>
                        Khi bật, giữ phím Ctrl (hoặc pinch trackpad) trên trang PDF sẽ zoom riêng
                        tài liệu mà không làm zoom toàn bộ giao diện web.
                      </span>
                    </div>
                    <input
                      id="pref-ctrl-wheel-zoom"
                      type="checkbox"
                      checked={ctrlWheelZoom}
                      onChange={(e) => setCtrlWheelZoom(e.target.checked)}
                    />
                  </label>

                  <label className="setting-toggle-row" htmlFor="pref-auto-ocr">
                    <div className="setting-toggle-copy">
                      <strong>Tự động đọc chữ (OCR) trên trang scan ảnh</strong>
                      <span>
                        Trình duyệt đọc chữ tiếng Anh trên từng trang bạn mở, để bạn bôi đen và tạo
                        Highlight được. Lần đầu cần có mạng.
                      </span>
                    </div>
                    <input
                      id="pref-auto-ocr"
                      type="checkbox"
                      checked={autoOcrOnUpload}
                      onChange={(e) => setAutoOcrOnUpload(e.target.checked)}
                    />
                  </label>

                  <div className="setting-toggle-row">
                    <div className="setting-toggle-copy">
                      <strong>Giao diện hiển thị (Sáng / Tối)</strong>
                      <span>
                        Chọn nền tối dịu mắt hoặc nền giấy sáng độ tương phản cao khi đọc PDF và học
                        từ.
                      </span>
                    </div>
                    <select
                      id="pref-app-theme"
                      aria-label="Giao diện hiển thị"
                      value={theme}
                      onChange={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setTheme(e.target.value as AppTheme, {
                          x: Math.round(rect.left + rect.width / 2),
                          y: Math.round(rect.top + rect.height / 2),
                        });
                      }}
                    >
                      <option value="dark">Giao diện tối (Dark)</option>
                      <option value="light">Giao diện sáng (Light)</option>
                    </select>
                  </div>

                  <div className="setting-toggle-row">
                    <div className="setting-toggle-copy">
                      <strong>Mặt trước của thẻ Flashcard</strong>
                      <span>
                        Chọn hiển thị Tiếng Anh hay Tiếng Việt ở mặt trước khi lật thẻ học.
                      </span>
                    </div>
                    <select
                      id="pref-flashcard-front"
                      aria-label="Mặt trước của thẻ Flashcard"
                      value={flashcardFront}
                      onChange={(e) => setFlashcardFront(e.target.value as 'en' | 'vi')}
                    >
                      <option value="en">Tiếng Anh (Anh → Việt)</option>
                      <option value="vi">Tiếng Việt (Việt → Anh)</option>
                    </select>
                  </div>
                </div>
              </section>
            )}

            {activeSection === 'shortcuts' && (
              <section className="settings-section-card">
                <div className="settings-section-head-row">
                  <div className="settings-section-head">
                    <Keyboard size={16} />
                    <div>
                      <h2>Phím tắt bàn phím (Laptop / Desktop)</h2>
                      <p>
                        Nhấn vào ô phím để đổi phím tắt mới (hỗ trợ phím đơn hoặc tổ hợp
                        Ctrl/Alt/Shift). Nhấn <code>Esc</code> để hủy, <code>Backspace</code> để bỏ
                        gán. Phím tắt tự tạm tắt khi bạn đang gõ chữ.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={handleResetShortcuts}
                    title="Khôi phục tất cả phím tắt về mặc định"
                  >
                    <RotateCcw size={13} /> Mặc định
                  </button>
                </div>

                <div className="shortcuts-groups">
                  {SHORTCUT_GROUPS.map((group) => {
                    const items = SHORTCUT_DEFINITIONS.filter((def) => def.group === group.id);
                    return (
                      <div key={group.id} className="shortcuts-group">
                        <div className="shortcuts-group-title">{group.title}</div>
                        <div className="shortcuts-grid">
                          {items.map((def) => {
                            const isRecording = recordingActionId === def.id;
                            const currentBinding = shortcuts[def.id];
                            return (
                              <div key={def.id} className="shortcut-row" data-shortcut-recorder>
                                <span className="shortcut-action-label">{def.label}</span>
                                <div className="shortcut-key-controls">
                                  <button
                                    type="button"
                                    className={`shortcut-key-btn ${isRecording ? 'is-recording' : ''} ${!currentBinding ? 'is-empty' : ''}`}
                                    aria-label={`Đổi phím tắt cho ${def.label}`}
                                    onClick={() =>
                                      setRecordingActionId((prev) =>
                                        prev === def.id ? null : def.id,
                                      )
                                    }
                                  >
                                    {isRecording
                                      ? 'Nhấn phím...'
                                      : formatShortcutLabel(currentBinding)}
                                  </button>
                                  {currentBinding && !isRecording && (
                                    <button
                                      type="button"
                                      className="shortcut-clear-btn"
                                      title={`Bỏ gán phím tắt cho ${def.label}`}
                                      aria-label={`Bỏ gán phím tắt cho ${def.label}`}
                                      onClick={() =>
                                        setShortcuts((prev) => ({ ...prev, [def.id]: '' }))
                                      }
                                    >
                                      <X size={12} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {activeSection === 'ai' && (
              <section className="settings-section-card">
                <div className="settings-section-head">
                  <KeyRound size={16} />
                  <div>
                    <h2>AI tạo flashcard &amp; giải thích câu hỏi</h2>
                    <p>
                      Mặc định Backend đang cấu hình provider:{' '}
                      <strong>{backendDefaultProvider}</strong>.
                    </p>
                  </div>
                </div>

                <div className="settings-fields-grid">
                  <div className="form-field">
                    <label htmlFor="settings-ai-provider">AI Provider</label>
                    <select
                      id="settings-ai-provider"
                      value={provider}
                      onChange={(e) => setProvider(e.target.value as AiProvider)}
                    >
                      <option value="auto">Tự động (Auto detect từ key / .env)</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="openai">OpenAI / OpenAI-Compatible</option>
                      <option value="heuristic">Offline Local (Heuristic — không tốn token)</option>
                    </select>
                  </div>

                  <div className="form-field">
                    <label htmlFor="settings-ai-model">Tên Model (tùy chọn)</label>
                    <input
                      id="settings-ai-model"
                      type="text"
                      aria-label="Tên Model AI"
                      placeholder="VD: gemini-3.5-flash-lite hoặc gpt-4o-mini"
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                    />
                  </div>

                  <div className="form-field settings-field-full">
                    <label htmlFor="settings-ai-key">
                      API Key tạm thời cho phiên trình duyệt (tùy chọn)
                    </label>
                    <input
                      id="settings-ai-key"
                      type="password"
                      aria-label="API Key tạm thời"
                      placeholder="Để trống để dùng key trong backend/.env"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                    />
                  </div>

                  <div className="form-field settings-field-full">
                    <label htmlFor="settings-explain-prompt">Prompt cho Hỏi AI (chỉ áp dụng cho bạn)</label>
                    {promptError ? (
                      <p className="settings-prompt-error" role="alert">
                        {promptError}{' '}
                        <button type="button" className="btn-ghost-sm" onClick={() => setPromptError(null)}>
                          Thử lại
                        </button>
                      </p>
                    ) : (
                      <>
                        <textarea
                          id="settings-explain-prompt"
                          className="settings-prompt-input"
                          rows={10}
                          maxLength={4000}
                          disabled={!savedPrompt}
                          placeholder={savedPrompt ? 'Để trống để dùng prompt mặc định' : 'Đang tải...'}
                          aria-describedby="settings-explain-prompt-help"
                          value={explainPrompt}
                          onChange={(e) => setExplainPrompt(e.target.value)}
                        />
                        <div className="settings-prompt-foot">
                          <span id="settings-explain-prompt-help">
                            Viết cách bạn muốn AI giải thích khi khoanh một câu hỏi trên trang PDF.
                          </span>
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            disabled={!savedPrompt || explainPrompt === savedPrompt.default_prompt}
                            onClick={() => savedPrompt && setExplainPrompt(savedPrompt.default_prompt)}
                          >
                            <RotateCcw size={13} /> Mặc định
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                <div className="settings-toggle-list">
                  <label className="setting-toggle-row" htmlFor="pref-preserve-edited">
                    <div className="setting-toggle-copy">
                      <strong>Giữ nguyên các thẻ đã tự chỉnh sửa khi quét AI lại</strong>
                      <span>
                        Các thẻ có trạng thái <code>edited</code> sẽ không bị ghi đè khi bạn chạy
                        lại lượt quét AI cho các mục cắm cờ.
                      </span>
                    </div>
                    <input
                      id="pref-preserve-edited"
                      type="checkbox"
                      checked={preserveEditedOnRescan}
                      onChange={(e) => setPreserveEditedOnRescan(e.target.checked)}
                    />
                  </label>
                </div>
              </section>
            )}

            {activeSection === 'notifications' && <NotificationSettingsSection />}

            {activeSection === 'system' && (
              <section className="settings-section-card subtle">
                <div className="settings-section-head">
                  <SlidersHorizontal size={16} />
                  <div>
                    <h2>Trạng thái kết nối hệ thống</h2>
                    <p>Thông số hiện tại từ Backend FastAPI.</p>
                  </div>
                </div>
                <div className="system-status-grid">
                  <div className="system-stat-item">
                    <span>Cơ sở dữ liệu</span>
                    <strong>
                      {backendInfo?.db ? backendInfo.db.toUpperCase() : 'Chưa kết nối'}
                    </strong>
                  </div>
                  <div className="system-stat-item">
                    <span>Lưu trữ PDF</span>
                    <strong>
                      {backendInfo?.storage === 'r2' ? 'Cloudflare R2' : 'Local Server'}
                    </strong>
                  </div>
                  <div className="system-stat-item">
                    <span>AI mặc định (.env)</span>
                    <strong>
                      <Cpu size={12} className="inline-icon" /> {backendDefaultProvider}
                    </strong>
                  </div>
                </div>
              </section>
            )}
          </div>

          <div className="settings-save-bar">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => goBackOrFallback('/library')}
            >
              Hủy
            </button>
            <button type="submit" className="btn-primary-sm" disabled={isSaving}>
              <Save size={14} /> {isSaving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
