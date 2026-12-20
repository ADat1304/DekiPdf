import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useToast } from '../../app/providers/ToastProvider';
import {
  fetchNotificationSettings,
  sendTestNotification,
  updateNotificationSettings,
  type NotificationSettings,
} from '../../shared/api';
import { isPushSupported, requestPushPermission } from '../../shared/services/oneSignal';

const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Ho_Chi_Minh';

export const NotificationSettingsSection: React.FC = () => {
  const { pushToast } = useToast();
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([fetchNotificationSettings(), isPushSupported()])
      .then(([s, ok]) => {
        if (!active) return;
        setSettings(s);
        setSupported(ok);
      })
      .catch((err) => pushToast('error', err instanceof Error ? err.message : 'Lỗi tải cài đặt thông báo'));
    return () => {
      active = false;
    };
  }, [pushToast]);

  const save = async (next: NotificationSettings) => {
    setBusy(true);
    try {
      setSettings(await updateNotificationSettings({ ...next, timezone: browserTimezone() }));
      return true;
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Lỗi lưu cài đặt thông báo');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (enabled: boolean) => {
    if (!settings) return;
    if (enabled && !(await requestPushPermission())) {
      pushToast('error', 'Bạn chưa cho phép trình duyệt hiển thị thông báo.');
      return;
    }
    if (await save({ ...settings, enabled })) {
      pushToast('success', enabled ? 'Đã bật thông báo nhắc học.' : 'Đã tắt thông báo nhắc học.');
    }
  };

  const handleTest = async () => {
    setBusy(true);
    try {
      const { sent } = await sendTestNotification();
      pushToast(sent ? 'success' : 'error', sent ? 'Đã gửi thông báo thử.' : 'OneSignal chưa gửi được thông báo.');
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Không gửi được thông báo thử');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-section-card">
      <div className="settings-section-head">
        <Bell size={16} />
        <div>
          <h2>Thông báo nhắc học</h2>
          <p>Nhắc bạn ôn thẻ mỗi sáng và nhắc lại buổi tối nếu hôm nay chưa học.</p>
        </div>
      </div>

      {!supported ? (
        <p>
          Trình duyệt này chưa hỗ trợ thông báo. Trên iPhone, hãy dùng Safari → Chia sẻ → Thêm vào MH chính,
          rồi mở DekiPdf từ màn hình chính.
        </p>
      ) : !settings ? null : (
        <div className="settings-toggle-list">
          <label className="setting-toggle-row" htmlFor="notify-enabled">
            <div className="setting-toggle-copy">
              <strong>Bật thông báo</strong>
              <span>Múi giờ: {browserTimezone()} (tự nhận từ trình duyệt)</span>
            </div>
            <input
              id="notify-enabled"
              type="checkbox"
              checked={settings.enabled}
              disabled={busy}
              onChange={(e) => void handleToggle(e.target.checked)}
            />
          </label>

          <label className="setting-toggle-row" htmlFor="notify-morning">
            <div className="setting-toggle-copy">
              <strong>Nhắc buổi sáng</strong>
              <span>Báo số bộ thẻ cần ôn hôm nay.</span>
            </div>
            <input
              id="notify-morning"
              type="time"
              value={settings.morning_time}
              disabled={busy}
              onChange={(e) => setSettings({ ...settings, morning_time: e.target.value })}
              onBlur={() => void save(settings)}
            />
          </label>

          <label className="setting-toggle-row" htmlFor="notify-evening">
            <div className="setting-toggle-copy">
              <strong>Nhắc buổi tối</strong>
              <span>Chỉ gửi nếu hôm nay bạn chưa ôn bài.</span>
            </div>
            <input
              id="notify-evening"
              type="time"
              value={settings.evening_time}
              disabled={busy}
              onChange={(e) => setSettings({ ...settings, evening_time: e.target.value })}
              onBlur={() => void save(settings)}
            />
          </label>

          <div className="setting-toggle-row">
            <div className="setting-toggle-copy">
              <strong>Gửi thử</strong>
              <span>Gửi ngay một thông báo tới trình duyệt này.</span>
            </div>
            <button
              type="button"
              className="btn-secondary-sm"
              disabled={busy || !settings.enabled}
              onClick={() => void handleTest()}
            >
              Gửi thử
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
