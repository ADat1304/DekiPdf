# Bảng Chức Năng Dự Án DekiPdf & Đề Xuất Mở Rộng

**Dự án:** DekiPdf — Nền tảng đọc tài liệu PDF tiếng Anh, ghi chú, trích xuất AI và ôn tập Flashcard SRS  
**Kiến trúc:** React 18 + Vite + TypeScript + React Router | FastAPI + SQLAlchemy + MySQL 8.0 | OCRmyPDF + Tesseract | Google Drive OAuth2 & Picker | Gemini / OpenAI API  
**Ngày tổng hợp:** 2026-12-10

---

## Phần 1: Bảng Chức Năng Hiện Có (Đã Triển Khai & Kiểm Chứng)

### 1.1. Tài khoản, Xác thực & Đa người dùng (Multi-User)
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **AUTH-01** | Đăng ký / Đăng nhập Email & Mật khẩu | Tạo tài khoản mới, hash mật khẩu bằng `scrypt`, cấp JWT HS256 Bearer Token, tự kiểm tra phiên khi mở lại app. | `/login`, `/register` · `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `GET /api/v1/auth/me` | Đã hoàn thành |
| **AUTH-02** | Đăng ký / Đăng nhập bằng Google | Tích hợp Google Identity Services (ID Token), tự tạo tài khoản mới hoặc tự liên kết nếu trùng email đã đăng ký (`auth_provider = both`). | `/login`, `/register` · `GET /api/v1/auth/config`, `POST /api/v1/auth/google` | Đã hoàn thành |
| **AUTH-03** | Cô lập dữ liệu đa người dùng (FK) | Mọi bảng gốc (`pdf_documents`, `vocab_folders`, `export_presets`, `study_sessions`) đều gắn khóa ngoại `user_id -> users.id`; ràng buộc `UNIQUE(user_id, file_hash)` cho phép nhiều người cùng tải 1 file PDF độc lập. | Toàn bộ `/api/v1/*` qua dependency `get_current_user` | Đã hoàn thành |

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
| **PDF-01** | Trình đọc PDF nhiều trang mượt mà | Render PDF bằng `pdfjs-dist` (worker local), phóng to/thu nhỏ, Ctrl + Cuộn chuột, nhảy trang nhanh. | `/reader/:docId` · `GET /api/v1/documents/{doc_id}/file` | Đã hoàn thành |
| **PDF-02** | Bôi đen Highlight, Ghi chú & Cắm cờ | Bôi đen chữ lấy luôn câu ngữ cảnh (`context_text`), thêm ghi chú giải nghĩa, bật/tắt cờ (`is_flagged`) để đánh dấu mục cần đưa sang AI chuẩn hóa flashcard. | `/reader/:docId` · `POST /documents/{id}/annotations`, `PATCH/DELETE /annotations/{id}` | Đã hoàn thành |
| **PDF-03** | Bộ công cụ vẽ tay & Typewriter (Ink) | Vẽ bút chì, bút highlight tự do, hình khối, gõ chữ trực tiếp (Typewriter), chọn màu tùy chỉnh, Undo/Redo, xóa nét từng trang và **xuất file PDF kèm nét vẽ**. | `/reader/:docId` · `POST /documents/{id}/ink-strokes`, `PATCH/DELETE /ink-strokes/{id}` | Đã hoàn thành |

### 1.4. Trích xuất AI, Review & Xuất Flashcard
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **AI-01** | Quét mục cắm cờ bằng AI | Gửi danh sách Highlight/Note đã cắm cờ sang Gemini / OpenAI (hoặc bộ Heuristic dự phòng) để chuẩn hóa thành cặp Thuật ngữ – Định nghĩa, giữ nguyên các thẻ người dùng đã tự sửa (`preserve_edited`). | `/reader/:docId`, `/review/:docId` · `POST /api/v1/extractions/flagged` | Đã hoàn thành |
| **REV-01** | Bảng Review & Chỉnh sửa thẻ | Lọc thẻ (Tất cả / Đã chọn / Highlight / Note / Thủ công / Đã sửa), tìm kiếm, sửa trực tiếp Term/Definition, thêm thẻ thủ công, chọn/bỏ chọn hàng loạt, nhảy về đúng trang PDF gốc. | `/review/:docId` · `POST/PATCH/DELETE /flashcards/*` | Đã hoàn thành |
| **EXP-01** | Cấu hình Preset & Xuất Quizlet / Anki / Excel | Xuất file `.TXT`, `.CSV`, `.XLSX` hoặc copy nhanh vào Quizlet; tùy chỉnh ký tự phân tách, xử lý xung đột delimiter (BR-05) và lưu Export Preset riêng theo user. | `/review/:docId` · `GET/POST/PATCH /api/v1/presets`, `POST /api/v1/exports` | Đã hoàn thành |

### 1.5. Học Flashcard SRS, Phát âm & Quản lý Thư mục Từ vựng
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **STD-01** | Trang chủ Học Flashcard & Tiến độ % SRS | Hiển thị khu vực **Gần đây mới mở** (tối đa 4 bài gần nhất), danh sách thư mục/file & bộ thẻ PDF kèm thanh tiến độ `%` theo SRS (`mastered + 0.5 * learning`) và badge số thẻ cần ôn hôm nay. | `/study`, `/study/library` · `GET /api/v1/study/overview` | Đã hoàn thành |
| **STD-02** | Tách trang Xem trước & Chế độ Vào học tập trung | Trang ngoài (`/study/file/:id`, `/study/doc/:id`, `/study/all`) hiển thị thẻ gọn để lướt xem & quản lý; bấm **Vào học** mở URL riêng (`/learn`) ẩn toàn bộ Header/Sidebar, tập trung lật thẻ với 4 mức đánh giá **Quên / Khó / Tốt / Dễ** (thuật toán SM-2) và màn hình tổng kết vòng học. | `/study/...`, `/study/.../learn` · `POST /api/v1/study/cards/{id}/review`, `POST /api/v1/study/sessions` | Đã hoàn thành |
| **STD-03** | Phát âm chuẩn Anh–Anh (UK) / Anh–Mỹ (US) & IPA | Tra từ điển lấy phiên âm IPA và audio MP3 phát âm người thật giọng UK/US (tự động dự phòng Web Speech TTS cho cụm từ dài). | `/study/*` · `GET /api/v1/study/pronounce` | Đã hoàn thành |
| **VOC-01** | Thư mục & File từ vựng đồng bộ Google Drive | Tạo/xóa thư mục & file từ vựng theo chủ đề, thêm thẻ bổ sung, import thẻ từ PDF, lưu bộ thẻ từ trang Review vào thư mục và đồng bộ file JSON lên Google Drive. | `/study/create`, `/study/file/:id` · `/api/v1/vocab/folders/*`, `/api/v1/vocab/files/*` | Đã hoàn thành |
| **VOC-02** | Nhập / Xuất danh sách từ vựng bằng Excel | Tải file Excel mẫu (`.xlsx`), xuất toàn bộ thẻ trong file từ vựng ra `.xlsx`, và nhập hàng loạt từ vựng từ file `.xlsx` (tự lọc dòng trống/trùng lặp). | `/study/file/:id` · `GET /vocab/excel-template`, `GET /export-excel`, `POST /import-excel` | Đã hoàn thành |

### 1.6. Cài đặt, Phím tắt & Giao diện Đa thiết bị
| Mã | Chức năng | Mô tả chi tiết | Route UI / API chính | Trạng thái |
| :--- | :--- | :--- | :--- | :--- |
| **SET-01** | Trang Cài đặt tập trung | Bật/tắt `Ctrl + Cuộn chuột` zoom PDF, tự động OCR khi upload, chọn giao diện **Sáng / Tối**, chọn mặt trước thẻ (Anh → Việt / Việt → Anh), cấu hình AI Provider/API Key/Model. | `/settings` | Đã hoàn thành |
| **SET-02** | Tùy chỉnh Phím tắt bàn phím | Cho phép người dùng tự gán lại toàn bộ phím tắt (lật thẻ, đánh giá 1–4, chuyển trang PDF, công cụ vẽ...) và khôi phục mặc định. | `/settings` | Đã hoàn thành |
| **UX-01** | Giao diện Mobile Responsive & Điều hướng Back | Bottom Tab Bar cố định cho điện thoại (`≤ 768px`), Drawer trượt thư mục trên trang Học Flashcard, lưới nút SRS 2×2, hỗ trợ `100dvh` & `safe-area-inset-bottom`, nút Back quay đúng trang trước. | Toàn bộ ứng dụng | Đã hoàn thành |

---

## Phần 2: Bảng Đề Xuất Chức Năng Có Thể Bổ Sung Thêm (Roadmap)

### Nhóm Ưu tiên Cao (`P0` — Nên bổ sung sớm khi đưa cho người khác dùng)
| Mã | Tên chức năng đề xuất | Phân hệ | Giá trị mang lại cho người dùng | Độ phức tạp | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **NEW-01** | **Chế độ Kiểm tra Trắc nghiệm (Quiz) & Gõ từ (Write / Dictation)** | Học Flashcard | Ghi nhớ chủ động sâu hơn nhiều so với chỉ lật thẻ (giống Quizlet Learn / Test / Spell); tận dụng luôn audio UK/US để luyện nghe – chép chính tả. | Trung bình | Bảng `study_sessions` đã có sẵn enum `mode = ('flip', 'quiz', 'write')` chỉ cần xây UI & logic sinh 3 đáp án nhiễu từ cùng bộ thẻ. |
| **NEW-02** | **Biểu đồ Chuỗi ngày học (Streak) & Thống kê học tập** | Học Flashcard | Tạo động lực học mỗi ngày (số thẻ đã ôn hôm nay, chuỗi ngày liên tiếp, tỷ lệ nhớ 7 ngày gần nhất, heatmap giống Anki/GitHub). | Nhỏ – Trung bình | Dữ liệu đã có sẵn trong `study_sessions` và `card_study_progress.last_reviewed_at`. |
| **NEW-03** | **Quên mật khẩu, Đổi mật khẩu & Chỉnh sửa hồ sơ cá nhân** | Tài khoản | Thiết yếu khi deploy public cho người dùng thật (đổi tên hiển thị, đổi mật khẩu, reset mật khẩu qua email SMTP / Resend). | Trung bình | Thêm bảng `password_reset_tokens` và trang Profile trong `/settings`. |
| **NEW-04** | **Tìm kiếm toàn cục (Global Search)** | Toàn hệ thống | Tìm nhanh 1 từ vựng hoặc tài liệu xuyên suốt mọi PDF, ghi chú và thư mục từ vựng bằng `Ctrl + K`. | Nhỏ | Thêm 1 endpoint `GET /api/v1/search?q=...` lọc theo `current_user.id`. |

### Nhóm Tăng Trải Nghiệm Học Tiếng Anh (`P1` — Tạo điểm khác biệt vượt trội)
| Mã | Tên chức năng đề xuất | Phân hệ | Giá trị mang lại cho người dùng | Độ phức tạp | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **NEW-05** | **Tra từ điển / Dịch nhanh 1 click ngay trên trang PDF** | Đọc PDF | Khi bôi đen 1 từ hoặc câu trên PDF, hiện ngay nghĩa tiếng Việt, từ loại, IPA và nút nghe phát âm UK/US trong popover trước khi lưu thẻ. | Trung bình | Gọi kết hợp `/api/v1/study/pronounce` + endpoint dịch nhanh (Gemini/OpenAI hoặc dictionary API) có cache. |
| **NEW-06** | **AI tạo câu ví dụ, Collocation & Từ đồng nghĩa cho thẻ** | Học Flashcard | Bấm 1 nút trên thẻ để AI bổ sung 2 câu ví dụ thực tế, cụm từ đi kèm (collocations) và từ đồng nghĩa/trái nghĩa — cực hữu ích cho IELTS/TOEIC. | Nhỏ – Trung bình | Thêm cột JSON `extra_notes` vào `flashcard_drafts` và 1 endpoint `POST /api/v1/study/cards/{id}/enrich`. |
| **NEW-07** | **Chia sẻ bộ thẻ công khai (Share Link / Clone Deck)** | Thư mục & Cộng đồng | Người dùng tạo link chỉ đọc để chia sẻ bộ từ vựng cho bạn bè/học viên, người nhận bấm "Lưu về thư viện của tôi" để clone bộ thẻ về học. | Trung bình | Thêm `share_token`, `is_public` vào `vocab_files` + route `/shared/:token`. |
| **NEW-08** | **Gắn Tag & Phân loại độ khó / Chủ đề cho thẻ** | Review & Study | Gắn nhãn (`#ielts`, `#phrasal-verb`, `#grammar`) để lọc ôn tập chéo nhiều tài liệu theo chủ đề thay vì chỉ theo từng file. | Trung bình | Thêm bảng `tags` & `card_tags` hoặc cột JSON tags. |
| **NEW-09** | **Nhắc nhở ôn tập thẻ đến hạn (Daily Reminder / PWA)** | Mobile & Study | Đóng gói thành **PWA** (cài ra màn hình chính điện thoại như app thật), hỗ trợ thông báo nhắc ôn khi có thẻ SRS đến hạn. | Trung bình | Thêm `manifest.webmanifest`, Service Worker cơ bản + Web Push hoặc nhắc lịch qua email. |

### Nhóm Vận Hành & Mở Rộng Khi Deploy (`P2` — Sản phẩm thương mại / Đội nhóm)
| Mã | Tên chức năng đề xuất | Phân hệ | Giá trị mang lại cho người dùng | Độ phức tạp | Ghi chú kỹ thuật |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **NEW-10** | **Import thẻ từ Quizlet / Anki (`.apkg` / text dán nhanh)** | Thư mục từ vựng | Giúp người dùng chuyển toàn bộ bộ thẻ cũ từ Quizlet/Anki sang DekiPdf trong 10 giây bằng cách dán text (`Tab / Xuống dòng`) hoặc tải file. | Nhỏ | Tận dụng ngược lại logic delimiter của `exporter.py`, thêm modal "Dán nhanh từ Quizlet" ở trang Tạo bộ thẻ. |
| **NEW-11** | **Giới hạn dung lượng & Rate Limit API (Quota)** | Bảo mật & Hạ tầng | Bảo vệ server và chi phí AI Key khi mở public (giới hạn số lượt gọi AI/ngày, dung lượng upload PDF mỗi user, chống spam đăng nhập). | Nhỏ – Trung bình | Middleware rate-limit (SlowAPI / Redis) + cột quota trên `users`. |
| **NEW-12** | **Trang Quản trị (Admin Dashboard) & Backup tự động** | Vận hành | Theo dõi số user, dung lượng lưu trữ, lỗi OCR/AI và lịch backup tự động database MySQL. | Trung bình | Thêm cột `role` (`user`/`admin`) vào `users` + màn hình `/admin`. |
