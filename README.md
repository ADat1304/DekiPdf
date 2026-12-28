# DekiPdf

Ứng dụng web học tiếng Anh từ file PDF: đọc và đánh dấu từ vựng ngay trên PDF, dùng AI chuyển thành flashcard, rồi ôn tập theo lộ trình lặp lại ngắt quãng (SRS) mỗi ngày, có thông báo nhắc học.

- **Web app:** https://deki-pdf.vercel.app
- **API:** https://dekipdf.onrender.com (tài liệu API: `/docs`)

## Tính năng chính

- **Thư viện PDF:** upload, nhận diện file trùng, tự OCR cho PDF scan ảnh, nhập file từ Google Drive cá nhân.
- **Trang ghi chú:** một trang lớn, zoom 10–250%, đặt tối đa 10 PDF cạnh nhau và viết ở khoảng trống xung quanh. Trên PDF: highlight, ghi chú, cắm cờ, vẽ tay, gõ chữ và xuất PDF kèm nét vẽ.
- **AI tạo flashcard:** gửi các mục đã cắm cờ sang Gemini hoặc OpenAI để chuẩn hóa thành cặp từ và nghĩa. Có bộ heuristic dự phòng khi không có API key.
- **Review và xuất thẻ:** sửa thẻ, xuất ra Quizlet, Anki, CSV, Excel.
- **Học flashcard:** đánh giá Quên / Khó / Tốt / Dễ theo SM-2, phát âm UK/US kèm IPA, thư mục từ vựng, nhập/xuất Excel.
- **Tổng quan hằng ngày:** chuỗi ngày học, lịch tháng, lộ trình ôn 1 → 3 → 7 → 14 → 30 → 60 ngày, tự dời lịch khi bỏ lỡ.
- **Thông báo nhắc học (OneSignal Web Push):** buổi sáng báo số bộ thẻ cần ôn, buổi tối nhắc lại nếu hôm nay chưa học.
- **Đa người dùng:** đăng nhập email/mật khẩu, quên mật khẩu qua email, dữ liệu tách riêng theo từng tài khoản.

Danh sách đầy đủ có trong [docs/superpowers/BANG_CHUC_NANG_DEKIPDF.md](docs/superpowers/BANG_CHUC_NANG_DEKIPDF.md).

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Frontend | React 18, Vite, TypeScript, React Router, pdfjs-dist |
| Backend | FastAPI, SQLAlchemy 2, Alembic, httpx |
| Database | MySQL 8 (TiDB Cloud khi deploy), SQLite khi chạy test |
| Xử lý PDF | OCRmyPDF, Tesseract |
| Dịch vụ ngoài | Google Drive OAuth2 và Picker, Gemini / OpenAI, OneSignal, Google Apps Script (gửi email) |

## Cấu trúc thư mục

```
backend/
  app/
    main.py            tạo app, middleware, gắn router, vòng nhắc học
    config.py          đọc biến môi trường (Settings)
    models.py          các bảng SQLAlchemy
    routers/           endpoint: auth, gdrive, documents, flashcards, study, dashboard, vocab, notifications
    services/          xử lý nghiệp vụ (AI, OCR, lưu trữ, SRS, dashboard, thông báo...)
    migrations/        Alembic, tự chạy khi app khởi động
  tests/               pytest
frontend/
  src/
    app/               router, layout, providers (auth, preferences, toast)
    features/          library, reader, review, study, dashboard, settings, auth
    shared/            API client, component dùng chung, hooks, services
  vercel.json          rewrite SPA cho Vercel
docs/superpowers/      tài liệu thiết kế và kế hoạch
docker-compose.yml     MySQL + backend + frontend (Nginx)
```

## Chạy trên máy

### Cách 1: Docker Compose (MySQL + FastAPI + React/Nginx)

1. Tạo `.env` ở thư mục gốc từ `.env.example`, điền `MYSQL_PASSWORD` và `MYSQL_ROOT_PASSWORD`.
2. Tạo `backend/.env` từ `backend/.env.example`. Tối thiểu điền `GEMINI_API_KEY` (hoặc `OPENAI_API_KEY`).
3. Tắt các tiến trình đang chiếm cổng `8000` và `5173`, rồi chạy:
   ```powershell
   docker compose up -d --build
   ```
4. Truy cập:
   - Web app: http://localhost:5173
   - API docs: http://localhost:8000/docs
   - MySQL: `localhost:3306`, thông tin đăng nhập theo `.env`

Nếu không điền các biến Google Drive, file PDF được lưu vào volume Docker (`/app/storage`).

### Cách 2: Chạy thủ công

**Backend** (cần Python 3.12+):
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```
Trên Linux/macOS thay `.\.venv\Scripts\python.exe` bằng `./.venv/bin/python`.

Không cấu hình MySQL (`DB_*` hoặc `DATABASE_URL`) thì backend tự dùng SQLite tại `backend/storage/dekipdf_local.db`.

**Frontend:**
```powershell
cd frontend
npm install
npm run dev
```
Khi chạy local, để trống `VITE_API_BASE_URL`: Vite tự chuyển các request `/api` sang `localhost:8000`.

## Biến môi trường

Danh sách đầy đủ, kèm giải thích, có trong `backend/.env.example` và `frontend/.env.example`. Những biến quan trọng:

**Backend (`backend/.env`)**

| Biến | Ý nghĩa |
|---|---|
| `APP_ENV` | `development` hoặc `production`. Ở `production`, app từ chối khởi động nếu `AUTH_SECRET_KEY` yếu hoặc `CORS_ORIGINS` chỉ có localhost |
| `DATABASE_URL` | Chuỗi kết nối MySQL đầy đủ, ưu tiên hơn bộ biến `DB_*` |
| `AUTH_SECRET_KEY` | Khóa ký JWT, tối thiểu 32 ký tự ngẫu nhiên |
| `CORS_ORIGINS` | Các domain frontend được phép gọi API, cách nhau bằng dấu phẩy, không có `/` ở cuối |
| `AI_PROVIDER`, `GEMINI_API_KEY`, `OPENAI_API_KEY` | AI dùng để tạo flashcard |
| `STORAGE_MODE` | `auto`, `r2`, `gdrive` hoặc `local`. `auto` ưu tiên R2 nếu đã điền đủ biến `R2_*` |
| `R2_ENDPOINT_URL`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Nơi lưu file PDF trên Cloudflare R2 |
| `MAX_USER_STORAGE_MB` | Tổng dung lượng PDF mỗi người dùng trên R2, mặc định 200, `0` là không giới hạn |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `GOOGLE_PICKER_API_KEY` | Kết nối Google Drive cho từng người dùng |
| `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY` | Thông báo nhắc học. Để trống thì tắt tính năng |
| `MAIL_SCRIPT_URL`, `MAIL_SCRIPT_SECRET` | Gửi email đặt lại mật khẩu từ Gmail qua Google Apps Script. Cách cài nằm ở đầu file `docs/mail-apps-script.gs`. Để trống thì tắt tính năng |
| `FRONTEND_BASE_URL` | Domain frontend, dùng làm link trong thông báo và email đặt lại mật khẩu |

**Frontend (`frontend/.env`)**

| Biến | Ý nghĩa |
|---|---|
| `VITE_API_BASE_URL` | URL backend khi deploy tách riêng, để trống khi chạy local |
| `VITE_ONESIGNAL_APP_ID` | App ID OneSignal. Để trống thì ẩn tab Thông báo |

Không commit các file `.env`. Chúng đã nằm trong `.gitignore` và `.dockerignore`.

## Test và migration

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```
Test tự dùng SQLite tạm và lưu file local, không cần MySQL hay Google Drive.

```powershell
cd frontend
npm run build
```
Lệnh build kiểm tra cả lỗi TypeScript (`tsc -b`).

App tự chạy migration mỗi lần khởi động. Khi sửa `app/models.py`, tạo revision mới rồi kiểm tra file sinh ra trong `app/migrations/versions/`:
```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic revision --autogenerate -m "mo ta thay doi"
```

## Deploy (đang dùng)

| Phần | Nơi chạy |
|---|---|
| Frontend | Vercel (Hobby) |
| Backend | Render Web Service (Docker, gói Free) |
| Database | TiDB Cloud Starter (tương thích MySQL) |
| File PDF | Cloudflare R2 (ổ đĩa của Render bị xóa sau mỗi lần deploy) |
| Giữ backend luôn chạy | UptimeRobot gọi `/api/v1/health` mỗi 5 phút |

### Backend trên Render

1. New → **Web Service** → chọn repo, branch `main`.
2. Language **Docker**, Root Directory `backend`, Health Check Path `/api/v1/health`.
3. Đặt biến môi trường: `APP_ENV=production`, `DATABASE_URL`, `AUTH_SECRET_KEY`, `CORS_ORIGINS`, `FRONTEND_BASE_URL`, `STORAGE_MODE=r2`, các biến `R2_*`, Google, AI, OneSignal, `MAIL_SCRIPT_URL` và `MAIL_SCRIPT_SECRET` (gói Free của Render chặn cổng SMTP nên email đi qua Google Apps Script).
4. `DATABASE_URL` cho TiDB phải bật SSL:
   ```
   mysql+pymysql://USER:PASSWORD@HOST:4000/dekipdf?charset=utf8mb4&ssl_ca=/etc/ssl/certs/ca-certificates.crt&ssl_verify_cert=true&ssl_verify_identity=true
   ```
   Thiếu `DATABASE_URL`, app sẽ dùng SQLite trong container, và dữ liệu mất sau mỗi lần deploy.

### Chuyển PDF cũ từ Google Drive sang R2

1. Cloudflare → R2: tạo bucket (để private) và API token quyền **Object Read & Write** cho bucket đó.
2. Sao lưu database, đặt các biến `R2_*` và `STORAGE_MODE=r2` trên Render rồi deploy. PDF mới vào R2, PDF cũ vẫn đọc từ Drive.
3. Trên máy của bạn, đặt trong `backend/.env` cùng `DATABASE_URL`, `AUTH_SECRET_KEY`, các biến `R2_*` và Google như trên Render, rồi chạy:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m app.migrate_to_r2
   ```
   Lệnh này chỉ đọc file trên Drive, không xóa. Chạy lại được nhiều lần; file nào lỗi sẽ được in ra.

### Frontend trên Vercel

1. Import repo, Root Directory `frontend`, preset Vite, Build Command `npm run build`, Output `dist`.
2. Biến môi trường: `VITE_API_BASE_URL=https://<backend>.onrender.com`, `VITE_ONESIGNAL_APP_ID`.
3. `frontend/vercel.json` chuyển mọi đường dẫn về `index.html`, để mở thẳng hoặc tải lại `/dashboard`, `/settings` không bị 404.

### Sau khi có domain frontend

- Render: thêm domain Vercel vào đầu `CORS_ORIGINS`, đặt `FRONTEND_BASE_URL` là domain Vercel.
- Google Cloud Console → Credentials → OAuth Client:
  - Authorized JavaScript origins: `https://<frontend>.vercel.app`
  - Authorized redirect URIs: `https://<backend>.onrender.com/api/v1/gdrive/callback`
- OneSignal: Site URL là domain Vercel. Web push chỉ chạy trên HTTPS.

### Giới hạn của gói miễn phí

- Render Free có 512 MB RAM. OCR file PDF scan lớn có thể làm app khởi động lại.
- Nếu UptimeRobot ngừng gọi, backend sẽ ngủ sau 15 phút: request đầu tiên chờ khoảng 30 đến 60 giây, và thông báo nhắc học không được gửi trong lúc đó.
- Vercel Hobby chỉ dành cho dự án phi thương mại.

## Thông báo nhắc học

- Người dùng bật thông báo trong **Cài đặt → Thông báo**, chọn giờ nhắc sáng và tối. Múi giờ lấy tự động từ trình duyệt.
- Backend kiểm tra mỗi 5 phút. Mỗi loại nhắc gửi tối đa một lần mỗi ngày, bỏ qua khi không có thẻ cần ôn hoặc khi giờ nhắc đã qua hơn 2 giờ.
- Trên iPhone, web push chỉ chạy khi người dùng đã thêm trang vào màn hình chính (iOS 16.4 trở lên).
- Thiết kế chi tiết: [docs/superpowers/specs/2026-12-20-push-notifications-design.md](docs/superpowers/specs/2026-12-20-push-notifications-design.md).
