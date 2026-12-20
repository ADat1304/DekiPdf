# Thông báo đẩy nhắc học (OneSignal Web Push) — Thiết kế

Ngày: 2026-12-20

## Mục đích

Kéo người học quay lại ôn thẻ mỗi ngày bằng thông báo đẩy trên trình duyệt (máy tính và điện thoại), gửi qua OneSignal.

- **A. Nhắc buổi sáng:** mỗi ngày một lần, vào giờ người dùng chọn, cho biết hôm nay có bao nhiêu bộ thẻ/thẻ cần ôn.
- **B. Nhắc buổi tối:** vào giờ người dùng chọn, chỉ gửi nếu hôm nay người dùng **chưa check-in** kế hoạch ngày.

## Mục tiêu / Không làm / Phản mục tiêu

**Mục tiêu**
- Người dùng bật/tắt thông báo và chọn giờ sáng, tối trong trang Cài đặt.
- Nội dung luôn đúng số liệu thật tại thời điểm gửi.
- Mỗi loại nhắc gửi tối đa 1 lần / người / ngày (theo ngày ở múi giờ của người dùng).

**Không làm (để sau)**
- App mobile native, Firebase/FCM trực tiếp.
- Thông báo theo sự kiện (AI trích xuất xong, lưu Drive xong).
- Email, gửi thông báo hàng loạt / marketing.

**Phản mục tiêu** (chạy được nhưng vẫn là thất bại)
- Gửi trùng, gửi sai giờ do lệch múi giờ, hoặc nhắc "0 thẻ cần ôn" → người dùng tắt thông báo.
- Một lỗi ở OneSignal làm sập backend hoặc làm chậm request của người dùng.

## Ràng buộc

- Backend FastAPI chạy **một tiến trình** (Dockerfile không có `--workers`); DB MySQL (test dùng SQLite); migration bằng Alembic (`app/migrations/versions/`).
- Bảng `users` chưa có múi giờ. Hệ thống hiện tính "hôm nay" theo UTC (`dashboard_service`).
- Web push trên iPhone chỉ chạy khi người dùng đã "Thêm vào màn hình chính" (iOS ≥ 16.4). Chrome/Edge/Firefox trên máy tính và Android chạy bình thường.
- Không thêm thư viện backend mới: gọi OneSignal REST API bằng `httpx` (đã có).

## Các cách đã cân nhắc

1. **Backend tự hẹn giờ + gọi API OneSignal** — **được chọn.** Nội dung chính xác, logic nằm trong code nên test được, dùng được với gói miễn phí. Đổi lại phải viết thêm một vòng lặp và một bảng log.
2. **OneSignal tự lên lịch dựa trên tag** — bị loại: tag dễ bị cũ (qua nửa đêm có thẻ mới đến hạn), logic nằm trên bảng điều khiển của OneSignal nên không test được, có thể cần gói trả phí.
3. **Cron bên ngoài gọi một endpoint bảo mật** — bị loại lúc này vì phải dựng thêm hạ tầng. Nếu sau này cần chuyển thì giữ nguyên hàm gửi, chỉ thay phần kích hoạt.

## Thiết kế

### Dữ liệu (một migration Alembic mới)

Thêm cột vào `users`:
- `notify_enabled` Boolean, mặc định False
- `notify_morning_time` String(5) "HH:MM", mặc định "08:00"
- `notify_evening_time` String(5) "HH:MM", mặc định "21:00"
- `timezone` String(64), mặc định "Asia/Ho_Chi_Minh" (tên IANA, lấy từ trình duyệt)

Bảng mới `notification_logs`:
- `id`, `user_id` (FK users, cascade), `kind` enum("morning","evening"), `local_date` Date, `sent_at` DateTime, `status` enum("sent","skipped","failed"), `detail` String(255) nullable
- `UniqueConstraint(user_id, kind, local_date)`: chặn gửi trùng ngay ở tầng DB.

### Backend

- **Config** (`config.py` + `.env.example`): `onesignal_app_id`, `onesignal_rest_api_key`. Thiếu một trong hai thì tắt cả vòng hẹn giờ lẫn việc gửi (log cảnh báo một lần), app vẫn chạy bình thường.
- **`services/notification_service.py`**
  - `send_push(user_id, title, body, url)`: POST `https://api.onesignal.com/notifications` với `include_aliases: {"external_id": [user_id]}`, `target_channel: "push"`, timeout ngắn. Lỗi thì trả về False, không ném exception lên trên.
  - `run_due_reminders(db, now_utc)`: duyệt các user có `notify_enabled`; đổi `now_utc` sang giờ địa phương của từng user; với mỗi loại (sáng, tối) mà giờ địa phương ≥ giờ hẹn và chưa có log của `(user, kind, local_date)`:
    - **Sáng:** lấy kế hoạch hôm nay bằng `get_or_sync_daily_plan(db, user_id, local_date)` rồi đếm số bộ thẻ trong `deck_ids_json`. Bằng 0 thì ghi log `skipped`, không gửi. Ví dụ nội dung: "Hôm nay bạn có 3 bộ thẻ cần ôn", bấm vào mở trang học chính.
    - **Tối:** nếu kế hoạch hôm nay đã có `checked_in_at` hoặc không có bộ thẻ nào thì ghi `skipped`. Ngược lại gửi "Bạn chưa ôn bài hôm nay — còn N bộ thẻ đang chờ".
    - Ghi log **trước khi** gọi OneSignal, sau đó cập nhật `status`. Nếu insert vi phạm unique (đã có tiến trình khác gửi) thì bỏ qua.
  - Chỉ nhắc khi giờ hẹn rơi vào khoảng **2 giờ gần nhất**: server ngừng chạy cả buổi rồi khởi động lại thì không bắn lại nhắc sáng vào buổi chiều.
- **Vòng hẹn giờ**: trong `lifespan` của `main.py`, tạo một `asyncio` task lặp mỗi 300 giây, gọi `run_due_reminders` qua `asyncio.to_thread` với session DB riêng, bắt mọi exception rồi log. Task bị huỷ khi app tắt. Không bật khi chạy test.
- **Endpoint** (router mới `notifications.py`, cần đăng nhập):
  - `GET /api/v1/notifications/settings` → `{enabled, morning_time, evening_time, timezone}`
  - `PUT /api/v1/notifications/settings`: kiểm tra định dạng "HH:MM" và tên múi giờ hợp lệ (`zoneinfo`).
  - `POST /api/v1/notifications/test`: gửi ngay một thông báo thử cho chính người dùng.

### Frontend

- Nạp OneSignal Web SDK v16 bằng thẻ `<script>` trong `index.html`, init với `VITE_ONESIGNAL_APP_ID`. Không có biến này thì ẩn toàn bộ mục thông báo.
- Đặt service worker `OneSignalSDKWorker.js` trong `frontend/public/`.
- Khi đã đăng nhập: `OneSignal.login(user.id)`; khi đăng xuất: `OneSignal.logout()` (trong `AuthProvider`).
- Thêm mục **"Thông báo nhắc học"** vào `SettingsPage`:

```
Thông báo nhắc học
[ Bật thông báo ]  (công tắc → xin quyền trình duyệt)
Nhắc buổi sáng   [08:00]
Nhắc buổi tối    [21:00]  (chỉ gửi nếu hôm nay chưa học)
Múi giờ: Asia/Ho_Chi_Minh (tự nhận từ trình duyệt)
[ Gửi thử ]
```

  - Bật thông báo: gọi `OneSignal.Notifications.requestPermission()`. Người dùng từ chối thì báo lỗi bằng toast và không lưu `enabled=true`. Nếu được cấp quyền thì lưu cài đặt kèm `Intl.DateTimeFormat().resolvedOptions().timeZone`.
  - Nếu trình duyệt không hỗ trợ push (ví dụ iPhone chưa thêm vào màn hình chính) thì hiện dòng hướng dẫn ngắn thay vì công tắc.

### Kiểm thử

Test pytest cho `run_due_reminders`, mock `send_push`:
- trước giờ hẹn thì không gửi; sau giờ hẹn thì gửi đúng 1 lần, gọi lần thứ hai không gửi lại
- múi giờ khác nhau cho ra `local_date` đúng
- 0 bộ thẻ thì ghi `skipped`; đã check-in thì không gửi nhắc tối
- giờ hẹn đã qua hơn 2 giờ thì không gửi

Thêm test cho validate của endpoint settings.

## Các lựa chọn do Claude quyết (bạn có thể sửa)

- Giờ mặc định 08:00 / 21:00; múi giờ mặc định Asia/Ho_Chi_Minh.
- Không gửi khi không có gì để ôn.
- Thông báo mặc định **tắt**, người dùng tự bật (trình duyệt bắt buộc phải xin quyền).
- Vòng lặp 5 phút, nên thông báo có thể đến trễ tối đa khoảng 5 phút so với giờ hẹn.
- Cửa sổ bỏ qua: 2 giờ.

## Phần để người xây dựng tự quyết

Câu chữ thông báo, cách bố trí giao diện trong `SettingsPage`, cách tổ chức session DB cho vòng lặp, tên file test.

## Việc bạn cần làm bên ngoài code

Tạo app trên onesignal.com (Web, kiểu "Typical Site", điền domain của site, thêm `localhost` cho lúc dev), rồi lấy App ID và REST API Key điền vào `.env`.
