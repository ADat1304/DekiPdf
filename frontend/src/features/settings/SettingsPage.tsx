import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ArrowLeft,
  Cloud,
  CloudOff,
  Cpu,
  ExternalLink,
  FileText,
  KeyRound,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import type { AiProvider } from '../../types/erd';
import { useAuth } from '../../app/providers/AuthProvider';
import { usePreferences, type AppTheme } from '../../app/providers/PreferencesProvider';
import { useToast } from '../../app/providers/ToastProvider';
import {
  disconnectGdriveApi,
  fetchGdriveStatus,
  getGdriveAuthorizeUrl,
  type GdriveStatus,
} from '../../shared/api';
import { useGoBack } from '../../shared/hooks/useGoBack';

export const SettingsPage: React.FC = () => {
  const { backendDefaultProvider, backendInfo } = useAuth();
  const { theme, setTheme, aiSettings, preferences, saveSettings } = usePreferences();
  const { pushToast } = useToast();
  const goBackOrFallback = useGoBack();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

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

  const [ctrlWheelZoom, setCtrlWheelZoom] = useState(preferences.ctrlWheelZoom);
  const [autoOcrOnUpload, setAutoOcrOnUpload] = useState(preferences.autoOcrOnUpload);
  const [flashcardFront, setFlashcardFront] = useState<'en' | 'vi'>(preferences.flashcardFront);

  const [provider, setProvider] = useState<AiProvider>(aiSettings.provider);
  const [apiKey, setApiKey] = useState(aiSettings.apiKey);
  const [aiModel, setAiModel] = useState(aiSettings.aiModel);
  const [preserveEditedOnRescan, setPreserveEditedOnRescan] = useState(
    aiSettings.preserveEditedOnRescan,
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    saveSettings(
      { provider, apiKey, aiModel, preserveEditedOnRescan },
      { ctrlWheelZoom, autoOcrOnUpload, flashcardFront },
    );
    pushToast('success', 'Đã lưu cài đặt.');
    goBackOrFallback('/library');
  };

  return (
    <div className="settings-page">
      <div className="settings-container">
        <div className="settings-page-header">
          <div>
            <h1>Cài đặt ứng dụng</h1>
            <p>Quản lý thao tác đọc PDF, tự động OCR và cấu hình AI trích xuất thẻ.</p>
          </div>
          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => goBackOrFallback('/library')}
          >
            <ArrowLeft size={14} /> Quay lại
          </button>
        </div>

        <form className="settings-form" onSubmit={handleSubmit}>
          <section className="settings-section-card">
            <div className="settings-section-head">
              <FileText size={16} />
              <div>
                <h2>Đọc PDF &amp; Nhận diện chữ (OCR)</h2>
                <p>Tùy chỉnh thao tác xem tài liệu và xử lý PDF scan ảnh.</p>
              </div>
            </div>

            <div className="settings-toggle-list">
              <label className="setting-toggle-row" htmlFor="pref-ctrl-wheel-zoom">
                <div className="setting-toggle-copy">
                  <strong>Giữ Ctrl + Cuộn chuột để phóng to / thu nhỏ PDF</strong>
                  <span>
                    Khi bật, giữ phím Ctrl (hoặc pinch trackpad) trên trang PDF sẽ zoom riêng tài
                    liệu mà không làm zoom toàn bộ giao diện web.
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
                  <strong>Tự động chạy OCR (Tesseract) khi mở PDF scan ảnh</strong>
                  <span>
                    Tự động gắn lớp chữ thật cho file PDF chỉ có ảnh khi upload để bạn có thể bôi
                    đen tạo Highlight và lấy ngữ cảnh.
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
                    Chọn nền tối dịu mắt hoặc nền giấy sáng độ tương phản cao khi đọc PDF và học từ.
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
                    Các thẻ có trạng thái <code>edited</code> sẽ không bị ghi đè khi bạn chạy lại
                    lượt quét AI cho các mục cắm cờ.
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
                      Đã kết nối{gdriveStatus.drive_email ? `: ${gdriveStatus.drive_email}` : ''}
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
                      Cần điền <code>GOOGLE_CLIENT_ID</code> và <code>GOOGLE_CLIENT_SECRET</code>{' '}
                      trong <code>backend/.env</code>.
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

              <div style={{ display: 'flex', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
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
                    disabled={gdriveBusy || (gdriveStatus !== null && !gdriveStatus.oauth_configured)}
                    onClick={() => void handleConnectGdrive()}
                  >
                    <Cloud size={14} /> {gdriveBusy ? 'Đang chuyển hướng...' : 'Kết nối Google Drive'}
                  </button>
                )}
              </div>
            </div>
          </section>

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
                <strong>{backendInfo?.db ? backendInfo.db.toUpperCase() : 'Chưa kết nối'}</strong>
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
