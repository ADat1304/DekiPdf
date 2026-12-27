# Thiết kế: Trang ghi chú khổ lớn thay màn đọc PDF

**Trạng thái:** người dùng đã chọn cách A và hướng chung ngày 2026-12-27. Các mục ghi "(tôi chọn)" là quyết định của người viết, chờ người dùng xem lại.

## Mục đích
Đặt nhiều PDF cạnh nhau trên một trang lớn, vừa đọc vừa viết xung quanh, thay vì mỗi lần chỉ mở được một file. Mục đích "ghi chép giữa nhiều tài liệu" là cách hiểu của người viết từ yêu cầu.

## Người dùng thấy gì

    Tiếng Anh tuần 3 ✎   [+ Thêm PDF]  [−] 80% [+]  [Vừa màn hình]   Bài 1.pdf: trang 3/30
    ┌───────────────────────────────────────────────────────────────┐
    │   ┌ Bài 1.pdf ⋯ ┐      ~~ viết tay ~~     ┌ Từ vựng.pdf ⋯ ┐   │
    │   │   trang 1   │ ───▶ gõ chữ             │    trang 1     │   │
    │   ├─────────────┤                         ├────────────────┤   │
    │   │   trang 2   │                         │    trang 2     │   │
    │   └─────────────┘                         └────────────────┘   │
    └───────────────────────── thanh công cụ ───────────────────────┘

- **Mở PDF** từ Thư viện, Review hay thẻ học đều vào trang lớn. Nếu PDF đã nằm trên một trang, app mở trang được dùng gần nhất có nó. Nếu chưa, app tạo trang mới, đặt tên theo PDF. Link kèm số trang vẫn nhảy đúng trang.
- **Thêm PDF** từ máy (chọn được nhiều file) hoặc từ Thư viện. PDF mới nằm bên phải các PDF đang có. PDF đã có trên trang thì chỉ cuộn tới nó.
- **Mỗi PDF là một khối**, các trang xếp dọc. Kéo thanh tên để dời khối.
- **Menu ⋯ của khối:** xuất PDF kèm nét vẽ, chạy OCR, lưu vào thư mục từ vựng, chèn trang, bỏ trang đang xem, xóa nét vẽ của trang, lưu lên Drive (khi đã kết nối), gỡ khỏi trang.
- **Di chuyển:** con lăn cuộn dọc, Shift + con lăn cuộn ngang, kéo nền trống bằng chuột, một hoặc hai ngón trên iPad.
- **Zoom:** Ctrl + con lăn hoặc chụm hai ngón, từ 10% đến 250%, giữ nguyên điểm dưới con trỏ. "Vừa màn hình" hiện toàn bộ nội dung.
- **Bút, highlighter, khung, gõ chữ, tẩy, lasso** dùng được trên PDF và trên khoảng trống, với một lịch sử Hoàn tác chung.
- **Thư viện** có thêm mục "Trang ghi chú": tạo, mở, đổi tên, xóa. Xóa phải xác nhận.

## Quy tắc
- Nét bắt đầu **trên PDF** thuộc về PDF: dừng ở mép trang, đi theo khi dời khối, và hiện ở mọi nơi mở PDF đó.
- Nét bắt đầu **trên khoảng trống** thuộc về trang lớn. Nét được vẽ đè lên PDF, nên mũi tên kéo từ lề vào PDF vẫn thấy, nhưng không đi theo khi dời khối.
- Tẩy và lasso tác động lên nơi bắt đầu kéo: hoặc trang PDF đó, hoặc khoảng trống.
- **Tài liệu đang dùng** là PDF vừa chạm vào, hoặc PDF chiếm nhiều màn hình nhất sau khi cuộn. Ô số trang, danh sách đánh dấu và nút quét AI làm việc với tài liệu đó.
- Highlight, Note, cờ, flashcard và nét vẽ cũ giữ nguyên, vẫn lưu theo từng PDF.
- Gỡ PDF khỏi trang không xóa file. Xóa PDF trong Thư viện thì khối biến mất khỏi mọi trang. Xóa trang lớn chỉ mất chữ viết trên khoảng trống.
- Một PDF nằm được trên nhiều trang lớn, nhưng tối đa một lần trên mỗi trang.
- Tối đa 10 PDF mỗi trang (tôi chọn), để iPad không hết bộ nhớ.
- Một file tải lỗi chỉ hiện lỗi và nút "Thử lại" trong khối của nó. Các khối khác vẫn dùng được.
- Danh sách "Trang ghi chú" ẩn các trang tự tạo chỉ có một PDF và chưa viết gì ở khoảng trống (tôi chọn), vì chúng luôn mở được qua chính PDF đó.

## Cách làm: các phương án
| Phương án | Được | Mất |
|---|---|---|
| **1. Vùng cuộn lớn, các khối đặt theo tọa độ (chọn)** | Dùng lại cách cuộn, chụm, bút iPad, lớp chữ hiện có; chữ PDF luôn nét | Chỉ mở rộng sang phải và xuống dưới |
| 2. Thư viện bảng trắng (tldraw, Excalidraw) | Có sẵn nhiều công cụ | Phải viết lại bôi chữ, flashcard, bút; hai kiểu lưu nét vẽ; thêm thư viện lớn |
| 3. Ghép mọi PDF thành một file | Không đổi database | Không đặt cạnh nhau được, giới hạn 25 MB; đây là "Ghép thành một cuốn" hiện có |

Người dùng không yêu cầu cách kỹ thuật cụ thể. Người viết chọn 1.

## Các phần chính
- **Tọa độ** tính bằng điểm PDF (pt), gốc ở góc trên trái. Vùng nhìn thấy tự nở, luôn dư 2000 pt sau nội dung xa nhất, tối thiểu 4000 × 3000 pt.
- **Nét trên khoảng trống** lưu tọa độ chia cho 1.000.000 pt, làm tròn 7 chữ số (0,1 pt). Nhờ vậy dùng chung được phần vẽ 0..1 hiện có.
- **Kích thước mọi trang** được đọc ngay khi mở PDF, để khối không đổi chiều cao và ghi chú bên cạnh không lệch.
- **Chỉ vẽ trang gần khung nhìn**, tối đa 40 trang một lúc. Trang chưa vẽ hiện khung và số trang.
- **Database:** ba bảng mới `boards`, `board_items`, `board_ink_strokes`. Bảng cũ không đổi.
- `/reader/:docId` vẫn dùng được và chuyển sang `/board/:boardId`.

## Giới hạn đã biết
- Chèn hoặc bỏ trang làm các trang sau dời lên xuống, còn chữ viết bên cạnh đứng yên.
- Mở cùng một trang ở hai máy: phải tải lại mới thấy thay đổi, vị trí khối lưu sau thắng.

## Không làm trong bản này
Xuất cả trang lớn ra PDF, đổi cỡ hay xoay khối, dời từng trang rời, ảnh trên trang lớn, chia sẻ, cộng tác trực tiếp.

## Kiểm tra
- Backend: quyền sở hữu, mở lại đúng trang, giới hạn 10, PDF trùng, xóa PDF, xóa trang không xóa PDF, migration trên SQLite và MySQL.
- Frontend: tính bố cục, trang nhìn thấy, zoom giữ điểm; hoàn tác qua nhiều PDF.
- Trình duyệt: hai PDF, viết trên PDF và khoảng trống, dời khối, tải lại, bôi chữ tạo thẻ.
- Người dùng thử trên iPad thật: bút, tì tay, chụm, 5 PDF cùng lúc.
