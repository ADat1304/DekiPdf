# Hỏi AI: khoanh vùng câu hỏi trong PDF

**Mục đích:** đang làm bài trong PDF thì hiểu ngay vì sao đáp án đúng/sai, không phải chuyển app.

## Hành vi

- Thanh công cụ có thêm **Hỏi AI**. Kéo khung quanh câu hỏi, thả tay là gửi. Sau đó công cụ về **Chọn chữ** để không gửi nhầm lần nữa.
- Kết quả hiện ở cột bên phải (≤1024px: bảng trượt từ dưới lên): ảnh đã chụp, lời giải, **Hỏi lại**, **Đóng**, dòng nhắc AI có thể sai.
- Mỗi người có prompt riêng, sửa trong Cài đặt > AI, lưu ở DB theo tài khoản. Để trống hoặc giống mặc định thì dùng prompt mặc định trong code.
- Server luôn nối thêm luật cố định: trả lời bằng văn bản thuần (không Markdown), ảnh không đọc được thì nói rõ.
- Key hệ thống: 30 lượt/ngày mỗi người (`DAILY_AI_EXPLAIN_LIMIT`), tính riêng với quét flashcard. Key cá nhân không bị giới hạn.
- Chế độ Offline hoặc chưa có key: báo lỗi rõ ràng, không gọi AI, không trừ lượt.

## Không làm ở bản này

Chat hỏi tiếp, lưu lời giải, ghép nhiều khung/nhiều trang, chụp ngoài trang PDF, kèm nét vẽ tay trong ảnh.

## Các cách đã cân nhắc

- **Chỉ chụp trong trang PDF (đã chọn).** Chụp cả màn hình phải xin quyền mỗi lần và không chạy trên iPad.
- **Prompt riêng từng người (người dùng chọn).** Prompt chung sửa bằng SQL thì ít việc hơn nhưng không tùy biến được.
- **Vẽ lại vùng chọn từ PDF ở độ phân giải cố định (đã chọn).** Cắt từ canvas đang hiển thị thì bị mờ khi thu nhỏ trang.

## Các phần

- Backend: cột `users.explain_prompt`, migration `0007`; `services/ai_explainer.py`; `routers/ai.py` có `POST /api/v1/ai/explain`, `GET` và `PUT /api/v1/ai/explain-prompt`.
- Frontend: công cụ `ask`; `captureRegion` trong `pdfService`; `useAskAi`; `AskAiPanel`; ô prompt trong trang Cài đặt.
