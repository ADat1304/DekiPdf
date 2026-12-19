# DekiPdf

Ứng dụng web hỗ trợ học tiếng Anh từ file PDF (React + Vite + TypeScript | FastAPI + MySQL + Google Drive / Local Storage).

## Chạy trọn bộ bằng Docker Compose (MySQL + FastAPI + React/Nginx)

1. Tạo file `.env` ở thư mục gốc từ `.env.example` (điền `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`) và file `backend/.env` từ `backend/.env.example`:
   - Điền `GEMINI_API_KEY` (hoặc `OPENAI_API_KEY`) vào `backend/.env`.
   - Nếu muốn đẩy file PDF lên Google Drive (Cách 2), điền thêm:
     - `GOOGLE_CLIENT_ID`
     - `GOOGLE_CLIENT_SECRET`
     - `GOOGLE_REFRESH_TOKEN`
     - `GOOGLE_DRIVE_FOLDER_ID`
   - Nếu chưa điền 4 biến Google Drive, hệ thống tự fallback lưu file PDF vào volume Docker (`/app/storage/pdfs`).
2. Tắt các tiến trình dev đang chiếm cổng `8000` / `5173` (nếu có), rồi chạy:

```powershell
docker compose up -d --build
```

3. Truy cập:
   - Web App: `http://localhost:5173`
   - FastAPI Docs: `http://localhost:8000/docs`
   - MySQL: `localhost:3306` (theo thông số `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` trong `.env`)

## Chạy thủ công (Local Dev không qua Docker)

### Backend (`FastAPI`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```\
### run Becken n Linux
cd /home/kis/DekiPdf/backend && ./.venv/bin/python -m uvicorn app.main:app --reload --port 8000

Chạy test backend (tự dùng SQLite tạm + lưu file local, không cần MySQL, không đụng Google Drive):
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Thay đổi schema database (Alembic)
App tự chạy migration khi khởi động. Khi sửa `app/models.py`, tạo revision mới rồi kiểm tra file sinh ra trong `app/migrations/versions/`:
```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic revision --autogenerate -m "mo ta thay doi"
```

### Cấu trúc backend
- `app/main.py`: tạo app, middleware, gắn router
- `app/deps.py`: settings, xác thực, helper kiểm tra quyền sở hữu
- `app/routers/`: endpoint theo nhóm (auth, gdrive, documents, flashcards, study, dashboard, vocab)

### Frontend (`React + Vite`)
```powershell
cd frontend
npm run dev
```
