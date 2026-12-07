# Thiết kế tính năng "Công cụ" Vẽ, Khoanh vùng & Typewriter trên PDF (Phương án A)

## 1. Mục đích & Bối cảnh
Người dùng muốn có tab **Công cụ** ngay trong **Sidebar phải** của trình đọc PDF (song song với tab **Mục đánh dấu**), cho phép vẽ tự do (`pencil`, `highlighter`), tẩy (`eraser`), vẽ khung chữ nhật (`rectangle`), gõ chữ trực tiếp lên trang (`typewriter`), và **lưu toàn bộ vào file PDF** để tải về xem ở mọi thiết bị.

## 2. Mục tiêu, Phi mục tiêu & Điều cần tránh

### Mục tiêu (Goals)
- **Tab `Công cụ` trong Sidebar phải (`PdfWorkspace.tsx`):**
  - Thanh chuyển 2 tab ở đầu sidebar: **`Mục đánh dấu`** | **`Công cụ`**.
  - Chế độ công cụ:
    - **Chọn chữ (`select`)** — mặc định, giữ nguyên luồng bôi đen Highlight / Note.
    - **Draw**:
      - **Pencil (`pencil`)** — vẽ nét tự do mượt mà.
      - **Highlighter (`highlighter`)** — bút dạ quang bán trong suốt.
      - **Eraser (`eraser`)** — bấm/kéo qua nét vẽ, khung chữ nhật hoặc chữ Typewriter để xóa.
    - **Rectangle (`rectangle`)** — kéo thả vẽ khung chữ nhật khoanh vùng trên trang PDF.
    - **Typewriter (`typewriter`)** — bấm vào vị trí bất kỳ trên trang PDF để nhập chữ trực tiếp lên trang.
  - Tùy chỉnh: Bảng màu (Đen, Đỏ, Xanh dương, Xanh lá, Vàng/Cam), Độ dày nét (Mảnh / Vừa / Dày) hoặc Cỡ chữ (cho Typewriter), **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`), **Xóa nét trang hiện tại**, và nút **Tải PDF đã vẽ**.
  - Hiển thị nhãn nhỏ trên PDF toolbar khi đang bật công cụ vẽ (kèm nút quay nhanh về `Chọn chữ` / `Esc`).
- **Lưu trữ bền vững (`pdf_ink_strokes`):** Lưu tọa độ chuẩn hóa `0..1` theo từng tài liệu & trang trong DB, không làm rối danh sách Highlight/Note/Flashcard.
- **Xuất PDF có sẵn nét vẽ & chữ (`pdf-lib`):** Nhúng vector nét vẽ, khung chữ nhật và chữ Typewriter (hỗ trợ đầy đủ tiếng Việt có dấu) vào file PDF và tải xuống `<tên-file>-annotated.pdf`.

### Phi mục tiêu (Non-goals)
- Chưa làm Handwriting OCR để tạo Flashcard từ chữ viết tay.
- Không tự động ghi đè file PDF gốc trên ổ đĩa/Google Drive sau mỗi thao tác vẽ.

## 3. Phương án đã chọn
- **Phương án A (GoodNotes + Xuất PDF bằng `pdf-lib`):** Lưu toàn bộ nét vẽ/hình/chữ dưới dạng vector JSON chuẩn hóa trong bảng `pdf_ink_strokes` của backend (tương thích SQLite & MySQL); khi người dùng bấm **Tải PDF đã vẽ**, dùng `pdf-lib` nhúng trực tiếp vào file PDF gốc mà không làm đổi `file_hash`.

## 4. Kiến trúc & Chi tiết kỹ thuật

### 4.1. Cơ sở dữ liệu (`backend/app/models.py`)
Bảng `pdf_ink_strokes`:
- `id`: `String(36)` (UUID, PK)
- `document_id`: `String(36)` (FK -> `pdf_documents.id`, `ON DELETE CASCADE`)
- `page_number`: `Integer` (1-based)
- `tool`: `String(20)` — `"pencil"` | `"highlighter"` | `"rectangle"` | `"typewriter"`
- `color`: `String(20)` (hex, VD `#1c1917`, `#dc2626`, `#0f5c52`, `#2563eb`, `#d97706`)
- `stroke_width`: `Float` (độ dày nét cho pencil/highlighter/rectangle, hoặc cỡ chữ pt cho typewriter)
- `opacity`: `Float` (`1.0` mặc định, `0.35` cho highlighter)
- `points_json`: `JSON` —
  - Với `pencil`/`highlighter`: `[{"x": 0.12, "y": 0.34}, ...]`
  - Với `rectangle`: `[{"x": x1, "y": y1}, {"x": x2, "y": y2}]` (góc trên-trái và dưới-phải chuẩn hóa `0..1`)
  - Với `typewriter`: `[{"x": x, "y": y}]` (điểm neo chuẩn hóa `0..1`)
- `text_content`: `Text` (nullable — chỉ dùng cho `typewriter`)
- `created_at`: `DateTime`

### 4.2. Backend API (`backend/app/main.py` & `backend/app/schemas.py`)
- `GET /api/v1/documents/{doc_id}` trả thêm `ink_strokes: list[InkStrokeOut]` trong `DocumentWorkspaceOut`.
- `POST /api/v1/documents/{doc_id}/ink-strokes`: tạo mới 1 đối tượng (`pencil`, `highlighter`, `rectangle`, `typewriter`).
- `PATCH /api/v1/ink-strokes/{stroke_id}`: cập nhật nội dung chữ/màu/cỡ chữ (phục vụ sửa lại chữ Typewriter).
- `DELETE /api/v1/ink-strokes/{stroke_id}`: xóa 1 đối tượng (Tẩy / Undo).
- `DELETE /api/v1/documents/{doc_id}/pages/{page_number}/ink-strokes`: xóa toàn bộ đối tượng vẽ trên 1 trang.

### 4.3. Frontend & Nhúng PDF (`pdf-lib`)
- Lớp `<svg className="pdf-ink-layer">` + lớp overlay nhập chữ Typewriter ngay trên `PdfPageCanvas`.
- Khi xuất PDF bằng `pdf-lib`:
  - `pencil` / `highlighter`: vẽ các đoạn vector mượt (xử lý góc xoay trang `page.getRotation()`).
  - `rectangle`: vẽ `page.drawRectangle(...)` với viền chuẩn màu/độ dày.
  - `typewriter`: render text bằng offscreen `<canvas>` ở độ phân giải cao (3x DPR) rồi nhúng bằng `pdfDoc.embedPng(...)` để hỗ trợ **100% tiếng Việt có dấu** sắc nét không phụ thuộc font chuẩn Latin của PDF.
