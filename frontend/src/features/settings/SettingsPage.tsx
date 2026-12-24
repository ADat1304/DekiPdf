import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Bell,
  Cloud,
  CloudOff,
  Cpu,
  ExternalLink,
  FileText,
  FolderOpen,
  Keyboard,
  KeyRound,
  RotateCcw,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { AiProvider } from '../../types/erd';
import { useAuth } from '../../app/providers/AuthProvider';
import { usePreferences, type AppTheme } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import {
  disconnectGdriveApi,
  fetchGdrivePickerToken,
  fetchGdriveStatus,
  getGdriveAuthorizeUrl,
  syncGdriveRootFolderApi,
  updateGdriveRootFolderApi,
  type GdriveStatus,
} from '../../shared/api';
import { openDriveFolderPicker } from '../../shared/services/googlePicker';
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

type SettingsSectionId = 'general' | 'shortcuts' | 'ai' | 'storage' | 'notifications' | 'system';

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
    label: 'AI Trích xuất thẻ',
    desc: 'Provider, model & API key',
    icon: <KeyRound size={16} />,
  },
  {
    id: 'storage',
    label: 'Google Drive',
    desc: 'Lưu trữ PDF & bộ thẻ',
    icon: <Cloud size={16} />,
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
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [activeSection, setActiveSection] = useState<SettingsSectionId>('general');
  const [gdriveStatus, setGdriveStatus] = useState<GdriveStatus | null>(null);
  const [gdriveBusy, setGdriveBusy] = useState(false);

  const loadGdriveStatus = useCallback(async () => {
    try {
      setGdriveStatus(await fetchGdriveStatus());
    } catch {
      setGdriveStatus(null);
    }
  }, []);

  useEffect(() => {
    void loadGdriveStatus();
  }, [loadGdriveStatus]);

  useEffect(() => {
    const gdriveResult = searchParams.get('gdrive');
    if (!gdriveResult) return;
    setActiveSection('storage');
    if (gdriveResult === 'connected') {
      pushToast('success', 'Đã kết nối Google Drive cá nhân (tự tạo thư mục DekiPdf).');
      void loadGdriveStatus();
    } else if (gdriveResult === 'cancelled') {
      pushToast('info', 'Bạn đã hủy kết nối Google Drive.');
    } else if (gdriveResult === 'error') {
      pushToast('error', `Kết nối Google Drive thất bại (${searchParams.get('reason') || 'unknown'}).`);
    }
    navigate('/settings', { replace: true });
  }, [loadGdriveStatus, navigate, pushToast, searchParams]);

  const handleConnectGdrive = async () => {
    setGdriveBusy(true);
    try {
      const authUrl = await getGdriveAuthorizeUrl();
      window.location.href = authUrl;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi kết nối Google Drive');
      setGdriveBusy(false);
    }
  };

  const handleDisconnectGdrive = async () => {
    setGdriveBusy(true);
    try {
      await disconnectGdriveApi();
      await loadGdriveStatus();
      pushToast('info', 'Đã ngắt kết nối Google Drive cá nhân.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi ngắt kết nối Google Drive');
    } finally {
      setGdriveBusy(false);
    }
  };

  const handleChooseGdriveFolder = async () => {
    setGdriveBusy(true);
    try {
      const tokenCfg = await fetchGdrivePickerToken();
      const picked = await openDriveFolderPicker(tokenCfg);
      if (!picked) return;
      const updated = await updateGdriveRootFolderApi(picked.id);
      setGdriveStatus(updated);
      pushToast('info', `Đã đổi thư mục sang "${picked.name}". Đang đồng bộ file PDF bên trong...`);
      try {
        const synced = await syncGdriveRootFolderApi(preferences.autoOcrOnUpload);
        const totalFound = synced.imported_count + synced.restored_count;
        const vocabFiles = synced.imported_vocab_files || 0;
        if (totalFound > 0 || vocabFiles > 0) {
          pushToast(
            'success',
            `Đã đồng bộ từ "${picked.name}": ${synced.imported_count} PDF mới, ${vocabFiles} bộ thẻ Flashcard (${synced.imported_vocab_cards || 0} thẻ mới).`,
          );
        } else {
          pushToast('success', `Đã lưu thư mục "${picked.name}" làm thư mục gốc Google Drive.`);
        }
      } catch {
        pushToast('success', `Đã lưu thư mục "${picked.name}" làm thư mục gốc Google Drive.`);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không thể chọn thư mục Google Drive');
    } finally {
      setGdriveBusy(false);
    }
  };

  const [ctrlWheelZoom, setCtrlWheelZoom] = useState(preferences.ctrlWheelZoom);
  const [drawWithFinger, setDrawWithFinger] = useState(preferences.drawWithFinger);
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    saveSettings(
      { provider, apiKey, aiModel, preserveEditedOnRescan },
      { ctrlWheelZoom, drawWithFinger, autoOcrOnUpload, flashcardFront, shortcuts },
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
                {item.id === 'storage' && gdriveStatus?.connected && (
                  <span className="settings-nav-dot" title="Đã kết nối Google Drive" />
                )}
              </button>
            );
          })}
        </div>
      </aside>

      <div className="settings-main">
        <form className="settings-main-inner" onSubmit={handleSubmit}>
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

                  <label className="setting-toggle-row" htmlFor="pref-draw-with-finger">
                    <div className="setting-toggle-copy">
                      <strong>Vẽ bằng ngón tay</strong>
                      <span>
                        Tắt thì ngón tay dùng để cuộn trang, chỉ bút hoặc chuột mới vẽ được. Tự tắt khi
                        app nhận ra bút (như Apple Pencil) lần đầu.
                      </span>
                    </div>
                    <input
                      id="pref-draw-with-finger"
                      type="checkbox"
                      checked={drawWithFinger}
                      onChange={(e) => setDrawWithFinger(e.target.checked)}
                    />
                  </label>

                  <label className="setting-toggle-row" htmlFor="pref-auto-ocr">
                    <div className="setting-toggle-copy">
                      <strong>Tự động chạy OCR (Tesseract) khi mở PDF scan ảnh</strong>
                      <span>
                        Tự động gắn lớp chữ thật cho file PDF chỉ có ảnh khi upload để bạn có thể
                        bôi đen tạo Highlight và lấy ngữ cảnh.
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
                    <h2>AI Trích xuất &amp; Chuẩn hóa Flashcard</h2>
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

            {activeSection === 'storage' && (
              <section className="settings-section-card">
                <div className="settings-section-head">
                  <Cloud size={16} />
                  <div>
                    <h2>Google Drive cá nhân (Lưu PDF &amp; Bộ thẻ)</h2>
                    <p>
                      Kết nối tài khoản Google để tự động lưu PDF và bộ thẻ từ vựng vào thư mục{' '}
                      <strong>DekiPdf</strong> trên chính Google Drive của bạn (chỉ xin quyền{' '}
                      <code>drive.file</code>).
                    </p>
                  </div>
                </div>

                <div className="setting-toggle-row">
                  <div className="setting-toggle-copy">
                    {gdriveStatus?.connected ? (
                      <>
                        <strong>
                          Đã kết nối
                          {gdriveStatus.drive_email ? `: ${gdriveStatus.drive_email}` : ''}
                        </strong>
                        <span>
                          Mọi file PDF tải lên và thư mục từ vựng mới của bạn sẽ lưu vào thư mục{' '}
                          <strong>DekiPdf</strong> trên Drive cá nhân.
                        </span>
                      </>
                    ) : gdriveStatus && !gdriveStatus.oauth_configured ? (
                      <>
                        <strong>Chưa cấu hình Google OAuth trên Backend</strong>
                        <span>
                          Cần điền <code>GOOGLE_CLIENT_ID</code> và{' '}
                          <code>GOOGLE_CLIENT_SECRET</code> trong <code>backend/.env</code>.
                        </span>
                      </>
                    ) : (
                      <>
                        <strong>Chưa kết nối Google Drive cá nhân</strong>
                        <span>
                          Bấm nút bên phải để cấp quyền 1 lần — không cần tự tạo thư mục hay chia sẻ
                          link thủ công.
                        </span>
                      </>
                    )}
                  </div>

                  <div className="settings-drive-actions">
                    {gdriveStatus?.connected ? (
                      <>
                        {gdriveStatus.root_folder_url && (
                          <a
                            href={gdriveStatus.root_folder_url}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary-sm"
                          >
                            <ExternalLink size={14} /> Mở thư mục
                          </a>
                        )}
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          disabled={gdriveBusy}
                          onClick={() => void handleChooseGdriveFolder()}
                          title="Mở Google Picker để chọn thư mục lưu trữ khác trên Drive"
                        >
                          <FolderOpen size={14} /> Chọn thư mục khác
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          disabled={gdriveBusy}
                          onClick={() => void handleDisconnectGdrive()}
                        >
                          <CloudOff size={14} /> {gdriveBusy ? 'Đang xử lý...' : 'Ngắt kết nối'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary-sm"
                        disabled={
                          gdriveBusy || (gdriveStatus !== null && !gdriveStatus.oauth_configured)
                        }
                        onClick={() => void handleConnectGdrive()}
                      >
                        <Cloud size={14} />{' '}
                        {gdriveBusy ? 'Đang chuyển hướng...' : 'Kết nối Google Drive'}
                      </button>
                    )}
                  </div>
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
                    <span>Lưu trữ PDF &amp; Thư mục</span>
                    <strong>
                      {gdriveStatus?.connected
                        ? 'Google Drive cá nhân'
                        : backendInfo?.storage === 'gdrive'
                          ? 'Google Drive (Server)'
                          : 'Local Server'}
                    </strong>
                  </div>
                  <div className="system-stat-item">
                    <span>Bộ máy OCR</span>
                    <strong>{backendInfo?.ocr ? 'OCRmyPDF + Tesseract' : 'Chưa bật'}</strong>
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
            <button type="submit" className="btn-primary-sm">
              <Save size={14} /> Lưu cài đặt
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
