# Bảng Chức Năng Dự Án DekiPdf & Roadmap Ưu Tiên

**Dự án:** DekiPdf — Nền tảng đọc tài liệu PDF tiếng Anh, ghi chú, trích xuất AI và ôn tập Flashcard SRS theo lộ trình hằng ngày  
**Kiến trúc:** React 18 + Vite + TypeScript + React Router | FastAPI + SQLAlchemy + MySQL 8.0 | OCRmyPDF + Tesseract | Google Drive OAuth2 & Picker | Gemini / OpenAI API  
**Ngày cập nhật:** 2026-12-16

---

## Phần 1: Bảng Chức Năng Hiện Có (Đã Triển Khai & Kiểm Chứng)

### 1.1. Tài khoản, Xác thực & Đa người dùng (Multi-User)
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **AUTH-01** | Đăng ký / Đăng nhập Email & Mật khẩu | Tạo tài khoản mới, hash mật khẩu bằng `scrypt`, cấp JWT HS256 Bearer Token, tự kiểm tra phiên khi mở lại app. | `/login`, `/register` · `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `GET /api/v1/auth/me` | Đã hoàn thành |
| **AUTH-02** | ~~Đăng ký / Đăng nhập bằng Google~~ | Đã gỡ bỏ. Tài khoản từng tạo bằng Google vẫn còn dữ liệu và tự đặt mật khẩu qua AUTH-04. Kết nối Google Drive (DRV) không bị ảnh hưởng. | – | Đã gỡ |
| **AUTH-03** | Cô lập dữ liệu đa người dùng (FK) | Mọi bảng gốc (`pdf_documents`, `vocab_folders`, `export_presets`, `study_sessions`, `daily_study_plans`, `deck_study_schedules`) đều gắn `user_id -> users.id`; ràng buộc `UNIQUE(user_id, file_hash)` cho phép nhiều người cùng tải 1 file PDF độc lập. | Toàn bộ `/api/v1/*` qua dependency `get_current_user` | Đã hoàn thành |
| **AUTH-04** | Quên mật khẩu qua email | Gửi liên kết đặt lại mật khẩu từ Gmail qua Google Apps Script (hiệu lực 30 phút, dùng một lần, không cần bảng riêng); đổi xong thì các phiên đăng nhập cũ hết hiệu lực. Trả lời giống nhau dù email có tồn tại hay không. | `/forgot-password`, `/reset-password` · `POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password` | Đã hoàn thành |

### 1.2. Thư viện Tài liệu & Kết nối Google Drive Cá Nhân
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **LIB-01** | Quản lý Thư viện PDF đã lưu | Xem danh sách PDF đã mở (số trang, dung lượng, số đánh dấu, số cờ, số thẻ, nguồn Local/Drive), mở lại đúng trạng thái cũ, xóa tài liệu. | `/library` · `GET /api/v1/documents`, `DELETE /api/v1/documents/{doc_id}` | Đã hoàn thành |
| **LIB-02** | Upload PDF & Nhận diện trùng (Hash) | Tải file PDF từ máy tính (hoặc mở PDF mẫu), băm SHA-256 tự khôi phục dữ liệu cũ nếu đã từng mở file này. | `/library` · `POST /api/v1/documents/upload` | Đã hoàn thành |
| **LIB-03** | Tự động OCR cho PDF scan ảnh | Phát hiện PDF không có lớp chữ (scan ảnh), chạy OCRmyPDF + Tesseract (`eng`) gắn text layer thật để bôi đen trực tiếp; hỗ trợ chạy OCR bổ sung cho file cũ. | `POST /api/v1/documents/upload`, `POST /api/v1/documents/{doc_id}/ocr` | Đã hoàn thành |
| **DRV-01** | Kết nối Google Drive cá nhân (OAuth2) | Mỗi user tự kết nối tài khoản Google Drive riêng (`drive.file` + `drive.readonly`), mã hóa refresh token trong DB, tự tạo thư mục gốc `DekiPdf` và ngắt kết nối an toàn. | `/settings` · `GET /api/v1/gdrive/status`, `/authorize`, `/callback`, `DELETE /disconnect` | Đã hoàn thành |
| **DRV-02** | Chọn file / folder bằng Google Picker | Mở Google Picker duyệt mọi thư mục trên Drive, chọn nhiều file PDF nhập thẳng vào Thư viện hoặc đổi thư mục gốc lưu trữ của DekiPdf. | `/library`, `/settings` · `GET /api/v1/gdrive/picker-token`, `PATCH /root-folder`, `POST /import-pdfs` | Đã hoàn thành |
| **DRV-03** | Đồng bộ thư mục Drive vào Thư viện | Quét toàn bộ file PDF trong thư mục gốc Google Drive đã chọn và tự động nhập vào `/library` (chống trùng theo `file_hash`). | `/library`, `/settings` · `POST /api/v1/gdrive/sync-root-folder` | Đã hoàn thành |

### 1.3. Đọc PDF, Đánh dấu & Ghi chú / Vẽ tay (Reader)
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **PDF-01** | Trang ghi chú khổ lớn chứa nhiều PDF | Đặt tối đa 10 PDF cạnh nhau trên một trang, mỗi PDF là một khối các trang xếp dọc, kéo thanh tên để dời. Zoom 10–250% (Ctrl + con lăn, chụm hai ngón), “Vừa màn hình”, nhảy trang nhanh. Link mở PDF cũ vẫn dùng được. | `/board/:boardId` · `/reader/:docId` (chuyển sang trang có PDF đó) · `/api/v1/boards` | Đã hoàn thành |
| **PDF-02** | Bôi đen Highlight, Ghi chú & Cắm cờ | Bôi đen chữ lấy luôn câu ngữ cảnh (`context_text`), thêm ghi chú giải nghĩa, bật/tắt cờ (`is_flagged`) để đánh dấu mục cần đưa sang AI chuẩn hóa flashcard. | `/reader/:docId` · `POST /documents/{id}/annotations`, `PATCH/DELETE /annotations/{id}` | Đã hoàn thành |
| **PDF-03** | Bộ công cụ vẽ tay & Typewriter (Ink) | Vẽ bút chì, bút highlight tự do, hình khối, gõ chữ trực tiếp (Typewriter), chọn màu tùy chỉnh, Undo/Redo, xóa nét từng trang và **xuất file PDF kèm nét vẽ**. | `/reader/:docId` · `POST /documents/{id}/ink-strokes`, `PATCH/DELETE /ink-strokes/{id}` | Đã hoàn thành |
| **PDF-04** | Viết ở khoảng trống quanh PDF | Bút, dạ quang, khung, gõ chữ, tẩy và khoanh vùng dùng được ngoài PDF, chung một lịch sử Hoàn tác. Quản lý các trang ghi chú (tạo, mở, đổi tên, xóa) trong Thư viện. | `/board/:boardId` · `/library` | Đã hoàn thành |

### 1.4. Trích xuất AI, Review & Xuất Flashcard
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **AI-01** | Quét mục cắm cờ bằng AI | Gửi danh sách Highlight/Note đã cắm cờ sang Gemini / OpenAI (hoặc bộ Heuristic dự phòng) để chuẩn hóa thành cặp Thuật ngữ – Định nghĩa, giữ nguyên các thẻ người dùng đã tự sửa (`preserve_edited`). | `/reader/:docId`, `/review/:docId` · `POST /api/v1/extractions/flagged` | Đã hoàn thành |
| **REV-01** | Bảng Review & Chỉnh sửa thẻ | Lọc thẻ (Tất cả / Đã chọn / Highlight / Note / Thủ công / Đã sửa), tìm kiếm, sửa trực tiếp Term/Definition, thêm thẻ thủ công, chọn/bỏ chọn hàng loạt, nhảy về đúng trang PDF gốc. | `/review/:docId` · `POST/PATCH/DELETE /flashcards/*` | Đã hoàn thành |
| **EXP-01** | Cấu hình Preset & Xuất Quizlet / Anki / Excel | Xuất file `.TXT`, `.CSV`, `.XLSX` hoặc copy nhanh vào Quizlet; tùy chỉnh ký tự phân tách, xử lý xung đột delimiter (BR-05) và lưu Export Preset riêng theo user. | `/review/:docId` · `GET/POST/PATCH /api/v1/presets`, `POST /api/v1/exports` | Đã hoàn thành |

### 1.5. Học Flashcard SRS, Phát âm & Quản lý Thư mục Từ vựng
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **STD-01** | Trang chủ Học Flashcard & Đồng bộ Reset `00:00` | Hiển thị khu vực **Tiếp tục học** & Thư viện bộ thẻ kèm trạng thái SRS (`Hẹn ôn DD/MM`, `Hẹn học DD/MM`, `Chưa lên lộ trình`) và tiến độ `%` theo ngày tự động reset về `0%` lúc `00:00` giờ local. | `/study`, `/study/library` · `GET /api/v1/study/overview?study_date=...` | Đã hoàn thành |
| **STD-02** | Chế độ Vào học tập trung & Đồng bộ Lộ trình | Trang ngoài (`/study/file/:id`) cho xem trước, lọc thẻ & quản lý; bấm **Vào học** mở URL riêng (`/learn`) ẩn Header/Sidebar, đánh giá **Quên / Khó / Tốt / Dễ** (SM-2), đồng bộ trực tiếp tiến độ hôm nay và tự kích hoạt lộ trình SRS khi đạt `100% Dễ`. | `/study/...`, `/study/.../learn` · `POST /api/v1/study/cards/{id}/review`, `POST /api/v1/study/sessions` | Đã hoàn thành |
| **STD-03** | Phát âm chuẩn Anh–Anh (UK) / Anh–Mỹ (US) & IPA | Tra từ điển lấy phiên âm IPA và audio MP3 phát âm người thật giọng UK/US (tự động dự phòng Web Speech TTS cho cụm từ dài). | `/study/*` · `GET /api/v1/study/pronounce` | Đã hoàn thành |
| **VOC-01** | Thư mục & File từ vựng đồng bộ Google Drive | Tạo/xóa thư mục & file từ vựng theo chủ đề, thêm thẻ bổ sung, import thẻ từ PDF, lưu bộ thẻ từ trang Review vào thư mục và đồng bộ file JSON lên Google Drive. | `/study/create`, `/study/file/:id` · `/api/v1/vocab/folders/*`, `/api/v1/vocab/files/*` | Đã hoàn thành |
| **VOC-02** | Nhập / Xuất danh sách từ vựng bằng Excel | Tải file Excel mẫu (`.xlsx`), xuất toàn bộ thẻ trong file từ vựng ra `.xlsx`, và nhập hàng loạt từ vựng từ file `.xlsx` (tự lọc dòng trống/trùng lặp). | `/study/file/:id` · `GET /vocab/excel-template`, `GET /export-excel`, `POST /import-excel` | Đã hoàn thành |

### 1.6. Tổng quan Hằng ngày, Lịch nhiều ngày & Lộ trình Bộ thẻ *(Mới cập nhật)*
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **DASH-01** | Bảng Tổng quan Hằng ngày, Streak & Check-in | Màn hình mặc định `/dashboard`: hiển thị ngọn lửa chuỗi ngày học (`StreakFlame`), thanh tuần `T2–CN`, lộ trình tuần tự từng bài đạt `100% Dễ`, bước **Tổng hợp cuối buổi** (nhắc lại nhanh 1 lượt để Check-in) và danh sách **Từ hay quên hôm nay** (tự reset `00:00`). | `/dashboard`, `/dashboard/synthesis` · `GET /api/v1/dashboard/today`, `POST/DELETE /dashboard/today/decks`, `GET/POST /dashboard/today/synthesis/*` | Đã hoàn thành |
| **DASH-02** | Bảng `deck_study_schedules` & Tự dời lịch khi bỏ lỡ | Lưu từng buổi học của từng bộ thẻ theo chu kỳ Ebbinghaus `1 → 3 → 7 → 14 → 30 → 60` ngày (`stage 0..6`). Nếu quá `00:00` chưa học xong, ngày cũ được lưu vết `rescheduled` (*Chuyển sang ngày tiếp theo*) và mốc ôn tự động dời sang hôm nay cùng toàn bộ các mốc dự kiến sau nó. | Bảng `deck_study_schedules` · `sync_user_deck_schedules` | Đã hoàn thành |
| **DASH-03** | Lịch tháng tương tác, Chi tiết từng ngày & Lên lịch trước | Bấm chọn **bất kỳ ngày nào** (quá khứ / hôm nay / tương lai) trên thanh tuần hoặc **Lịch tháng** để xem chi tiết từng bộ thẻ của ngày đó (đã xong, bị dời, dự kiến SRS) và chủ động **lên lịch trước bài mới** cho ngày tương lai. | `/dashboard` · `GET /api/v1/dashboard/calendar`, `GET /api/v1/dashboard/day`, `POST/DELETE /api/v1/dashboard/schedule` | Đã hoàn thành |
| **DASH-04** | Tab Lộ trình & Lịch sử cho từng bộ thẻ | Tab `Lộ trình & Lịch sử` ngay trong trang bộ thẻ (`/study/file/:id?tab=roadmap`): hiển thị timeline dọc từ các mốc đã hoàn thành / ngày bị dời → mốc hiện tại → các mốc dự kiến tới `Mốc 60 ngày`, kèm nút **"Bắt đầu lộ trình hôm nay"**. | `/study/file/:id?tab=roadmap` · `GET /api/v1/study/vocab-files/{file_id}/roadmap` | Đã hoàn thành |

### 1.7. Cài đặt, Phím tắt, Giao diện & Hạ tầng Deploy
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **SET-01** | Trang Cài đặt chia mục tập trung | Sidebar 5 nhóm: Đọc PDF & Giao diện (zoom, OCR, Sáng/Tối, mặt trước thẻ), Phím tắt, AI Provider/API Key/Model, Google Drive cá nhân, Trạng thái Hệ thống. | `/settings` | Đã hoàn thành |
| **SET-02** | Tùy chỉnh Phím tắt bàn phím | Tự gán lại toàn bộ phím tắt (lật thẻ, đánh giá 1–4, chuyển trang PDF, công cụ vẽ...) và khôi phục mặc định. | `/settings` | Đã hoàn thành |
| **UX-01** | Giao diện Mobile Responsive & Điều hướng Back | Bottom Tab Bar 4 mục cho điện thoại (`≤ 768px`), Drawer trượt thư mục trên `/study`, lưới nút SRS 2×2, hỗ trợ `100dvh` & `safe-area-inset-bottom`, nút Back quay đúng trang trước. | Toàn bộ ứng dụng | Đã hoàn thành |
| **OPS-01** | Bảo vệ cấu hình Production & Docker/Nginx linh hoạt | `APP_ENV=production` tự kiểm tra fail-fast `AUTH_SECRET_KEY` và `CORS_ORIGINS` lúc khởi động; Backend Dockerfile hỗ trợ `${PORT:-8000}`; Frontend Nginx sinh cấu hình động theo `PORT` & `BACKEND_UPSTREAM` (chạy được cả Docker Compose lẫn standalone). | `backend/app/config.py`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/docker-entrypoint-nginx.sh` | Đã hoàn thành |
| **OPS-02** | Rate Limit API & Giới hạn Quota (`NEW-11`) | Chống brute-force đăng nhập/đăng ký theo IP (15 lần/phút → `429 Retry-After`), giới hạn dung lượng PDF (25MB → `413`), hạn mức ngày theo user trong bảng `user_daily_usage` (Upload 20, OCR 10, AI server-key 30; miễn quota nếu dùng API key cá nhân hoặc Heuristic). | `backend/app/services/rate_limit_service.py`, `user_daily_usage` | Đã hoàn thành |

---

## Phần 2: Roadmap Đề Xuất (Đã Sắp Xếp Lại Theo Mức Độ Cần Thiết)

### Nhóm `P0` — Thực sự cần thiết ngay (Trước / ngay khi mở Public Beta)
| Mã | Tên chức năng đề xuất | Phân hệ | Lý do ưu tiên cao nhất | Độ phức tạp | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **NEW-11** | ~~**Rate Limit API & Giới hạn Quota (Upload / OCR / AI)**~~ | Bảo mật & Hạ tầng | **Đã hoàn thành (OPS-02).** Đã bật giới hạn IP Auth, giới hạn 25MB PDF (`413`) và quota ngày trong `user_daily_usage` (`429`). | Nhỏ – Trung bình | Xem mục **OPS-02** ở Phần 1.7. |
| **NEW-05** | **Tra từ điển / Dịch nhanh 1 click ngay trên trang PDF** | Đọc PDF | **Điểm ăn tiền lớn nhất của DekiPdf:** bôi đen từ/cụm trên PDF hiện ngay nghĩa tiếng Việt, từ loại, IPA, loa UK/US và nút 1 click lưu thành thẻ — giải quyết trực tiếp nỗi đau lớn nhất khi đọc tài liệu tiếng Anh. | Trung bình | Kết hợp `/api/v1/study/pronounce` + endpoint dịch nhanh (có cache) ngay trong popover bôi đen của `ReaderPage`. |
| **NEW-10** | **Import nhanh từ Quizlet (dán text `Tab / Xuống dòng`)** | Thư mục từ vựng | **Công nhỏ, hiệu quả kéo user cực lớn:** giúp người học chuyển toàn bộ bộ thẻ có sẵn từ Quizlet/Anki/Excel sang DekiPdf trong 10 giây mà không cần tạo file `.xlsx`. | Nhỏ | Tận dụng ngược logic delimiter của `exporter.py`, thêm modal "Dán nhanh từ Quizlet" ở trang Tạo bộ thẻ & `DeckPage`. |
| **NEW-03** | **Đổi mật khẩu & Chỉnh sửa hồ sơ** | Tài khoản | Phần Quên mật khẩu đã xong (AUTH-04). Còn lại: đổi mật khẩu khi đang đăng nhập và đổi tên hiển thị. | Nhỏ | Thêm mục Hồ sơ trong `/settings`. |

### Nhóm `P1` — Nên làm ở Đợt 2 (Tăng chiều sâu ghi nhớ & trải nghiệm mobile)
| Mã | Tên chức năng đề xuất | Phân hệ | Giá trị mang lại | Độ phức tạp | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **NEW-01** | **Chế độ Kiểm tra Gõ từ (Write / Dictation) & Trắc nghiệm (Quiz)** | Học Flashcard | Tránh "ảo tưởng đã nhớ" khi chỉ lật thẻ; tận dụng audio UK/US để luyện nghe – gõ chính tả. *(Nên kiểm chứng từ khảo sát người dùng để chọn làm 1 chế độ hiệu quả nhất trước).* | Trung bình | Bảng `study_sessions` đã có sẵn enum `mode = ('flip', 'quiz', 'write')`. |
| **NEW-09** | **Đóng gói PWA cơ bản (Cài ra màn hình điện thoại)** | Mobile | Mở DekiPdf full-screen trên điện thoại như app thật, không bị thanh địa chỉ chiếm diện tích khi lật thẻ. *(Chưa cần làm Web Push notification ở giai đoạn này).* | Nhỏ | Thêm `manifest.webmanifest`, bộ icon và Service Worker tối giản. |

### Nhóm `P2` — Hoãn / Chưa cần thiết lúc này (YAGNI — chỉ làm khi có nhu cầu rõ ràng)
| Mã | Tên chức năng đề xuất | Phân hệ | Lý do nên hoãn |
| :--- | :--- | :--- | :--- |
| **NEW-04** | **Tìm kiếm toàn cục (`Ctrl + K`)** | Toàn hệ thống | Mỗi màn hình (`/library`, `/study`, `/review`) đều đã có ô tìm kiếm riêng; chưa cần khi người dùng mới có ít tài liệu. |
| **NEW-06** | **AI tạo câu ví dụ, Collocation & Từ đồng nghĩa** | Học Flashcard | Tốn thêm token AI và dễ làm mặt sau thẻ quá dài. Chỉ nên làm nếu khảo sát cho thấy người học thực sự cần. |
| **NEW-07** | **Chia sẻ bộ thẻ công khai (Share Link / Clone Deck)** | Cộng đồng | Chỉ phát huy khi có cộng đồng/giáo viên dùng để phát bài; kéo theo bài toán phân quyền public và kiểm duyệt nội dung rác. |
| **NEW-08** | **Gắn Tag & Phân loại chéo nhiều tài liệu** | Review & Study | Hệ thống đã có `Thư mục → Bộ thẻ` và lộ trình SRS theo bộ thẻ; thêm Tag sớm làm rối UI và phức tạp logic lọc ôn. |
| **NEW-12** | **Trang Quản trị (Admin Dashboard) & UI Backup** | Vận hành | Chưa cần khi dưới vài trăm user; dùng cron `mysqldump` trên VPS và xem log Docker là đủ an toàn & tiết kiệm công. |

---

### Lưu ý vận hành khi đưa ra Public Beta
1. **Google Drive OAuth (`DRV-01/02/03`):** Trước khi hoàn tất quy trình xác minh ứng dụng (App Verification) của Google, chế độ Testing chỉ hỗ trợ tối đa 100 email test. Luôn giữ **Local Storage** làm mặc định mượt mà cho người dùng chưa kết nối Drive.
2. **Tác vụ nặng OCR (`LIB-03`):** `OCRmyPDF` tiêu thụ nhiều CPU/RAM — nên triển khai kèm **`NEW-11`** (giới hạn kích thước PDF & rate limit) ngay khi mở public.
