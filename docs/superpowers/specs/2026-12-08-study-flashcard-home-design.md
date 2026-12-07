# Thiết kế lại Trang Học Flashcard (`/study`): Bài học gần đây & Tiến độ % SRS

**Ngày:** 2026-12-08  
**Phạm vi:** Hạng mục 1 (trước khi chuyển sang Hạng mục 2: Multi-User & FK `users`).

## 1. Mục tiêu & Lý do
Khi người dùng mở tab **Học Flashcard** (`/study`), trang ban đầu hiện mới chỉ liệt kê danh sách thư mục/file và tài liệu PDF kèm tổng số thẻ. Người học chưa biết:
1. Bài học nào gần đây mình mới mở để bấm vào ôn tiếp ngay.
2. Mỗi bài học đang thuộc được bao nhiêu `%` và còn bao nhiêu thẻ đến hạn cần ôn.

## 2. Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Hiển thị khu vực **Gần đây mới mở** (tối đa 4 bài gần nhất, gộp cả File từ vựng trong thư mục lẫn Bộ thẻ PDF) để quay lại học tiếp trong 1 click.
  - Tính và hiển thị **`%` tiến độ theo SRS** cho từng bài học (cả trong mục Gần đây, Thư mục & File, và Bộ thẻ PDF), kèm chi tiết `X/Y đã thuộc` và badge `Z cần ôn` (nếu `due > 0`).
  - Tự động cập nhật mốc `last_opened_at` trên backend khi người dùng mở học một file từ vựng (`/study/file/:fileId`) hoặc bộ thẻ PDF (`/study/doc/:docId`), hoặc vừa đánh giá thẻ trong bài đó.
  - Giữ URL routing sạch (`/study`, `/study/all`, `/study/file/:fileId`, `/study/doc/:docId`).
- **Non-Goals (chưa làm trong hạng mục này):**
  - Chưa thêm bảng `users`, đăng nhập, hay FK `user_id` (sẽ làm riêng ở Hạng mục 2).
  - Chưa thêm chế độ học mới (Quiz/Write) hay biểu đồ streak nhiều ngày.
- **Anti-Goals:**
  - Không gây N+1 HTTP request từ frontend (không gọi `/study-cards` lặp lại cho từng file để tính `%`).
  - Không làm hỏng dữ liệu MySQL đang chạy khi thêm cột `last_opened_at` vào `vocab_files`.

## 3. Các hướng tiếp cận đã cân nhắc
- **Hướng A — Lưu `last_opened_at` trên MySQL + 1 API tổng hợp `GET /api/v1/study/overview` *(Đã chọn)***
  - Thêm cột `last_opened_at` vào `vocab_files` (tự động `ALTER TABLE` nếu chưa tồn tại khi khởi động) và tận dụng `last_opened_at` sẵn có trên `pdf_documents` + `card_study_progress`.
  - Backend gom toàn bộ dữ liệu trang `/study` trong 1 endpoint duy nhất.
  - *Lý do chọn:* Đồng bộ bền vững trên DB (không mất khi đổi trình duyệt/xóa cache), dễ mở rộng thêm `WHERE user_id = ...` ở Hạng mục 2, chỉ tốn 1 HTTP request.
- **Hướng B — Lưu lịch sử mở gần đây bằng `localStorage`, chỉ lấy `%` từ Backend**
  - Không cần sửa bảng `vocab_files`, nhưng mất lịch sử khi đổi thiết bị/xóa cache và dễ lệch khi xóa/đổi tên file.

## 4. Thiết kế chi tiết

### 4.1. Database (`backend/app/models.py` & `backend/app/database.py`)
- Thêm cột vào `VocabFile`:
  - `last_opened_at = Column(DateTime, nullable=True)`
- Trong `init_db_with_retry()` (`database.py`):
  - Dùng `sqlalchemy.inspect(engine).get_columns("vocab_files")`; nếu chưa có `last_opened_at`, chạy `ALTER TABLE vocab_files ADD COLUMN last_opened_at DATETIME NULL` (tương thích cả MySQL và SQLite test).

### 4.2. Công thức tính `%` tiến độ (Cách 1 — SRS)
Cho mỗi bài học có tập thẻ hoạt động (`review_status != "superseded"`):
- `total`: tổng số thẻ trong bài.
- `mastered`: số thẻ có `mastery_level == "mastered"`.
- `learning`: số thẻ có `mastery_level == "learning"`.
- `new_count`: số thẻ chưa có `CardStudyProgress` hoặc `mastery_level == "new"`.
- `due`: số thẻ có `next_review_at is None` hoặc `next_review_at <= now` (chỉ tính với thẻ trong bài; bài chưa học thẻ nào sẽ có `due = total`).
- **`progress_pct`:**
  - Nếu `total == 0` → `0`.
  - Ngược lại → `round(((mastered * 1.0 + learning * 0.5) / total) * 100)` (giới hạn `0..100`).
  - *(Ghi chú: công thức này phản ánh mức độ thuộc SRS nhưng vẫn cho thấy tiến triển sau lượt học đầu; trên UI luôn ghi kèm `mastered/total đã thuộc`.)*

### 4.3. Backend API (`backend/app/main.py`, `backend/app/schemas.py`, `backend/app/services/study_service.py`)
1. **Cập nhật mốc mở bài (`last_opened_at`):**
   - Trong `GET /api/v1/vocab/files/{file_id}/study-cards`: cập nhật `vf.last_opened_at = utcnow()` và commit.
   - Trong `GET /api/v1/documents/{doc_id}/study-cards` (khi `doc_id != "all"`): cập nhật `doc.last_opened_at = utcnow()` và commit.
2. **Endpoint mới `GET /api/v1/study/overview`:**
   - Trả về `StudyOverviewOut`:
     - `recent_decks: list[StudyDeckProgressOut]` — tối đa 4 bài (gộp cả `vocab_file` có `last_opened_at != None` và `pdf_doc` có `draft_count > 0` và `last_opened_at != None`), sắp xếp giảm dần theo mốc hoạt động gần nhất (`max(last_opened_at, last_reviewed_at)`).
     - `folders: list[VocabFolderWithProgressOut]` — danh sách thư mục và các `VocabFile` bên trong, mỗi file kèm `progress_pct`, `mastered_count`, `learning_count`, `new_count`, `due_count`, `last_opened_at`.
     - `pdf_decks: list[StudyDeckProgressOut]` — danh sách bộ thẻ theo tài liệu PDF (kèm các chỉ số tiến độ tương tự).
     - `total_cards`, `total_mastered`, `total_due` — số liệu tổng hợp nhanh cho nút "Ôn tất cả thẻ".

### 4.4. Giao diện trang `/study` (`frontend/src/components/StudyFlashcardsView.tsx` & `styles.css`)
- Khi ở `/study` (`selection.kind === 'home'`):
  - Gọi `GET /api/v1/study/overview` (và refresh lại mỗi khi quay về `/study` sau khi học hoặc tạo/xóa file).
  - **Khu vực 1 — Gần đây mới mở:** hiển thị tối đa 4 card ngang (nếu có dữ liệu), mỗi card gồm:
    - Tên bài học + nguồn (`Thư mục: <tên>` hoặc `Tài liệu PDF`) + thời gian tương đối (`Vừa xong`, `5 phút trước`, `Hôm qua`, ...).
    - Thanh tiến độ `%` + số `%` rõ ràng.
    - Dòng phụ: `X/Y đã thuộc` và badge `Z cần ôn` (nếu `due > 0`).
  - **Khu vực 2 — Thư mục & File từ vựng:** giữ cấu trúc nhóm theo thư mục như hiện tại, nâng cấp mỗi card file có thêm thanh tiến độ `%`, `X/Y đã thuộc`, badge `Drive` và `Z cần ôn`.
  - **Khu vực 3 — Bộ thẻ theo tài liệu PDF:** mỗi card PDF có thêm thanh tiến độ `%`, `X/Y đã thuộc`, badge `Đang mở` (nếu khớp `doc.id`) và `Z cần ôn`.
- Thiết kế tuân theo hệ giao diện **Paper & Ink Study Notebook** đang dùng (`--bg-surface`, `--primary`, `--border`, gọn nhẹ, không hiệu ứng rối mắt).

## 5. Phần để cho bước triển khai (Builder)
- Tách hàm helper thuần tính `progress_pct` và aggregate progress trong `backend/app/services/study_service.py` để dễ viết unit test.
- Viết test API cho `GET /api/v1/study/overview`, xác nhận `last_opened_at` cập nhật đúng khi mở file/PDF và `progress_pct` thay đổi đúng sau khi đánh giá thẻ (`good`/`easy`/`again`).
- Chạy `pytest` ở backend và `npx tsc -b` ở frontend để kiểm chứng trước khi hoàn tất.
