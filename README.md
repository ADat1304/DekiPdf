# DekiPdf

Ứng dụng web hỗ trợ học tiếng Anh từ file PDF (React + Vite + TypeScript | FastAPI + MySQL + Google Drive / Local Storage).

## Chạy trọn bộ bằng Docker Compose (MySQL + FastAPI + React/Nginx)

1. Kiểm tra file `backend/.env` (tạo từ `backend/.env.example`):
   - Điền `GEMINI_API_KEY` (hoặc `OPENAI_API_KEY`).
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
   - MySQL: `localhost:3306` (`database: dekipdf`, `user: dekipdf`, `password: dekipdf_password`)

## Chạy thủ công (Local Dev không qua Docker)

### Backend (`FastAPI`)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

Chạy test backend:
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

### Frontend (`React + Vite`)
```powershell
cd frontend
npm run dev
```
