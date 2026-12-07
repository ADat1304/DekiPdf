# Thiết kế Hệ thống Multi-User, FK giữa các bảng & Đăng ký/Đăng nhập (Email + Google)

**Ngày:** 2026-12-08  
**Phạm vi:** Hạng mục 2 — Chuyển DekiPdf từ single-user sang multi-user sẵn sàng deploy cho nhiều người dùng.

## 1. Mục tiêu & Lý do
Hiện tại toàn bộ dữ liệu trong DekiPdf (PDF, highlight, nét vẽ ink, flashcard, tiến độ SRS, thư mục từ vựng, preset xuất file) đang dùng chung trong 1 không gian duy nhất và chưa có xác thực. Để deploy lên server cho nhiều người dùng cùng lúc, hệ thống cần:
1. Bảng `users` và khóa ngoại (`FK`) cô lập hoàn toàn dữ liệu giữa các tài khoản.
2. Cho phép người dùng **Đăng ký / Đăng nhập bằng Email + Mật khẩu** và **Đăng ký / Đăng nhập bằng Google**.
3. Di chuyển an toàn toàn bộ dữ liệu cũ trong DB hiện tại vào 1 tài khoản mặc định, không làm mất PDF hay flashcard đang có.

## 2. Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Bảng `users` hỗ trợ cả tài khoản mật khẩu (`password_hash`) lẫn tài khoản Google (`google_sub`), cho phép liên kết theo `email` nếu trùng.
  - Gắn `user_id` (`FK -> users.id ON DELETE CASCADE`) cho 4 bảng gốc: `pdf_documents`, `vocab_folders`, `export_presets` (`nullable=True`), `study_sessions`.
  - Đổi ràng buộc `pdf_documents.file_hash` từ unique toàn cục sang **unique theo `(user_id, file_hash)`** để nhiều user cùng upload 1 file PDF hoặc cùng có `Bộ thẻ tự tạo` (`manual-deck-default`) mà không xung đột.
  - Cô lập toàn bộ API bằng dependency `get_current_user`: user A không thể đọc, sửa, xóa, hay tải PDF/thẻ/thư mục của user B (trả `404` khi truy cập tài nguyên không thuộc sở hữu).
  - Giao diện `/login` và `/register` đẹp, gọn theo phong cách **Paper & Ink**, tích hợp nút **"Tiếp tục với Google"** (Google Identity Services) và menu tài khoản + Đăng xuất trên header.
- **Non-Goals (chưa làm ở giai đoạn này):**
  - Quên mật khẩu / gửi email xác minh SMTP.
  - Chia sẻ bộ thẻ công khai giữa các user hoặc phân quyền Admin dashboard.
  - Kết nối Google Drive cá nhân riêng cho từng user (hiện vẫn dùng storage chung của server, cô lập thư mục/file theo `user_id`).
- **Anti-Goals:**
  - Không làm hỏng hoặc xóa dữ liệu hiện có trong MySQL khi khởi động sau nâng cấp.
  - Không bắt buộc phải cấu hình `GOOGLE_AUTH_CLIENT_ID` mới chạy được Email/Mật khẩu (nếu chưa cấu hình, chỉ ẩn hoặc báo nhẹ nút Google chưa kích hoạt).
  - Không dùng thư viện hash mật khẩu biên dịch C dễ lỗi trên Python 3.15 (dùng `hashlib.scrypt` + `hmac` chuẩn của Python).

## 3. Các hướng tiếp cận đã cân nhắc
- **Hướng A — JWT Bearer Token (HMAC-SHA256) + Google Identity Services ID Token *(Đã chọn)***
  - Không cần bảng `sessions` trên DB, hoạt động ổn định cả ở local (`5173` ↔ `8000`) lẫn deploy tách domain frontend/backend.
  - Dùng `hashlib.scrypt` cho mật khẩu, JWT tự ký chuẩn HS256 (không phụ thuộc thêm package ngoài), xác thực Google `id_token` qua `https://oauth2.googleapis.com/tokeninfo` (dùng `httpx` sẵn có) và khớp `aud == GOOGLE_AUTH_CLIENT_ID`.
- **Hướng B — Session Cookie (`HttpOnly`) lưu MySQL + OAuth2 Redirect**
  - Thu hồi session tức thì trên DB, nhưng cấu hình CORS/SameSite/HTTPS/Redirect URI phức tạp hơn nhiều khi dev local và deploy tách domain.

## 4. Thiết kế chi tiết

### 4.1. Cấu trúc bảng `users` & Khóa ngoại (ERD)

```text
users (id PK, email UNIQUE, password_hash NULL, google_sub UNIQUE NULL,
       display_name, avatar_url NULL, auth_provider ENUM('local','google','both'),
       is_active, created_at, last_login_at)
  │
  ├──< pdf_documents    (user_id FK -> users.id ON DELETE CASCADE, UNIQUE(user_id, file_hash))
  │      ├──< annotation_items   (document_id FK -> pdf_documents.id CASCADE)
  │      ├──< pdf_ink_strokes    (document_id FK -> pdf_documents.id CASCADE)
  │      ├──< extraction_batches (document_id FK -> pdf_documents.id CASCADE)
  │      └──< flashcard_drafts   (document_id FK -> pdf_documents.id CASCADE)
  │             └── card_study_progress (card_id PK/FK -> flashcard_drafts.id CASCADE)
  │
  ├──< vocab_folders    (user_id FK -> users.id ON DELETE CASCADE)
  │      └──< vocab_files        (folder_id FK -> vocab_folders.id CASCADE)
  │             └──< vocab_file_cards (vocab_file_id, card_id CASCADE)
  │
  ├──< export_presets   (user_id FK -> users.id ON DELETE CASCADE, NULLABLE: NULL = preset hệ thống)
  └──< study_sessions   (user_id FK -> users.id ON DELETE CASCADE)
```

### 4.2. Migration an toàn cho DB hiện có (`backend/app/database.py`)
Trong `init_db_with_retry()`:
1. `Base.metadata.create_all(bind=engine)` tạo bảng `users` nếu chưa có.
2. Kiểm tra nếu chưa có user nào trong bảng `users` và DB đã có dữ liệu cũ (hoặc luôn đảm bảo có 1 default owner nếu tồn tại row chưa có `user_id`): tạo tài khoản mặc định từ biến môi trường `DEFAULT_OWNER_EMAIL` (mặc định `owner@dekipdf.local`) và `DEFAULT_OWNER_PASSWORD` (mặc định `dekipdf123`).
3. Kiểm tra từng bảng (`pdf_documents`, `vocab_folders`, `export_presets`, `study_sessions`):
   - Nếu thiếu cột `user_id`: `ALTER TABLE ... ADD COLUMN user_id VARCHAR(36) NULL`.
   - Với `pdf_documents`, `vocab_folders`, `study_sessions`: backfill `UPDATE ... SET user_id = :default_user_id WHERE user_id IS NULL`.
   - Với `pdf_documents`: nếu index unique cũ `ix_pdf_documents_file_hash` (hoặc `file_hash`) chỉ unique 1 cột trên MySQL, drop index unique cũ và tạo unique index mới `uq_pdf_user_file_hash (user_id, file_hash)`.
   - Thêm FK constraint trên MySQL nếu chưa tồn tại (idempotent qua `inspector.get_foreign_keys(...)`).

### 4.3. Cấu hình môi trường (`backend/app/config.py`)
Thêm các biến mới (có default an toàn cho dev):
- `AUTH_SECRET_KEY`: khóa ký JWT HS256 (mặc định chuỗi dev, khuyến cáo đổi khi deploy production).
- `AUTH_TOKEN_EXPIRE_HOURS`: mặc định `168` (7 ngày).
- `GOOGLE_AUTH_CLIENT_ID`: Google OAuth Web Client ID để bật nút "Tiếp tục với Google" (mặc định rỗng `""`).
- `DEFAULT_OWNER_EMAIL` / `DEFAULT_OWNER_PASSWORD`: tài khoản mặc định nhận dữ liệu cũ khi migrate.

### 4.4. Backend Auth Service & Endpoints (`backend/app/services/auth_service.py`, `backend/app/main.py`)
- **`auth_service.py`:**
  - `hash_password(password: str) -> str` & `verify_password(password: str, stored: str) -> bool` (dùng `hashlib.scrypt` + salt ngẫu nhiên 16 bytes + `hmac.compare_digest`).
  - `create_access_token(user_id: str, email: str) -> str` & `decode_access_token(token: str) -> dict` (JWT HS256 chuẩn base64url + `exp`).
  - `verify_google_id_token(id_token: str, expected_client_id: str) -> dict` (gọi `https://oauth2.googleapis.com/tokeninfo?id_token=...`, kiểm tra `aud == expected_client_id`, `email_verified == "true"`, trả về `sub`, `email`, `name`, `picture`).
- **Endpoints mới:**
  - `GET /api/v1/auth/config` → `{ google_client_id: str | null, google_enabled: bool }` (public, để frontend biết có render nút Google Sign-In hay không).
  - `POST /api/v1/auth/register` (`{ email, password, display_name }`) → tạo user mới, trả `{ access_token, user }`. Kiểm tra email trùng (`409`), mật khẩu tối thiểu 6 ký tự (`422`).
  - `POST /api/v1/auth/login` (`{ email, password }`) → xác thực mật khẩu, cập nhật `last_login_at`, trả `{ access_token, user }`.
  - `POST /api/v1/auth/google` (`{ id_token }`) → xác thực Google ID Token:
    - Nếu đã có user khớp `google_sub` → đăng nhập.
    - Else nếu có user khớp `email` → gắn `google_sub`, cập nhật `auth_provider = 'both'`, đăng nhập.
    - Else → tạo user mới (`auth_provider = 'google'`, `password_hash = None`), đăng nhập.
    - Trả `{ access_token, user }`.
  - `GET /api/v1/auth/me` (yêu cầu Bearer token) → trả thông tin user hiện tại.

### 4.5. Cô lập dữ liệu & Ownership trên toàn bộ API
- Dependency `get_current_user(authorization: str | None = Header(None), db: Session = Depends(get_db)) -> User`:
  - Đọc `Authorization: Bearer <token>`, decode JWT, truy vấn `User` theo `sub`. Thiếu/sai/hết hạn → `401 Unauthorized`.
- Mọi endpoint nghiệp vụ đều nhận `current_user: User = Depends(get_current_user)` và lọc theo `current_user.id`:
  - `documents`: chỉ list/get/update/delete/upload/ocr/file thuộc `PdfDocument.user_id == current_user.id`. Khi lưu file local, đặt tên theo `{user_id}_{file_hash}.pdf` để 2 user upload cùng file không xóa nhầm file của nhau!
  - `annotations`, `ink-strokes`, `extract-flagged`, `flashcards`: kiểm tra `doc.user_id == current_user.id` trước mọi thao tác.
  - `study/*`: chỉ query `FlashcardDraft` join `PdfDocument` có `PdfDocument.user_id == current_user.id`; `VocabFolder.user_id == current_user.id`; `StudySession.user_id == current_user.id`.
  - `presets`: list cả preset hệ thống (`user_id IS NULL`) lẫn preset riêng (`user_id == current_user.id`); chỉ cho sửa/xóa preset riêng của user (preset hệ thống chỉ đọc, hoặc khi user sửa sẽ lưu thành bản riêng).
  - Public endpoints không cần token: `/api/v1/health`, `/api/v1/auth/*`, `/api/v1/pronunciation/{term}`.

### 4.6. Giao diện Frontend (`frontend/src/components/AuthView.tsx`, `api.ts`, `App.tsx`)
- **`api.ts`:**
  - Lưu/đọc/xóa `dekipdf_access_token` trong `localStorage`.
  - Tạo helper `authFetch(input, init)` tự gắn header `Authorization: Bearer <token>` cho mọi API request; nếu gặp `401` thì phát sự kiện `dekipdf:unauthorized` để `App.tsx` tự xóa session và điều hướng về `/login`.
- **`AuthView.tsx` (Routes `/login` & `/register`):**
  - Form chuyển đổi gọn giữa **Đăng nhập** và **Đăng ký** (Email, Mật khẩu, Tên hiển thị khi đăng ký).
  - Nút **"Tiếp tục với Google"** tải script `https://accounts.google.com/gsi/client` khi `google_enabled === true`, gửi `credential` (`id_token`) lên `POST /api/v1/auth/google`. Nếu chưa cấu hình `GOOGLE_AUTH_CLIENT_ID` ở backend, hiển thị nút Google ở trạng thái gợi ý cấu hình rõ ràng (không báo lỗi vỡ UI).
- **`App.tsx`:**
  - Khi khởi động: nếu có token → gọi `GET /api/v1/auth/me` xác thực; nếu chưa đăng nhập → render `AuthView` ở `/login` hoặc `/register` (mọi route khác redirect về `/login`).
  - Trên Top Navbar: hiển thị tên/avatar ngắn của user + nút **Đăng xuất** (xóa token, reset state PDF/drafts/folders về sạch, chuyển về `/login`).

## 5. Phần để cho bước triển khai (Builder)
- Tách sạch `auth_service.py` (thuần logic crypto/JWT/Google verify) để viết unit test không cần mạng (mock `verify_google_id_token` trong test API).
- Cập nhật toàn bộ 9 test hiện có trong `backend/tests/test_api.py` dùng auth header (fixture user test), cộng thêm test mới cho: đăng ký, đăng nhập sai mật khẩu, Google login (tạo mới + liên kết email trùng), và **cross-user isolation test** (User B không thể xem/sửa/xóa document, flashcard, vocab folder của User A).
- Chạy full `pytest` và `npx tsc -b && npm run build` trước khi hoàn tất.
