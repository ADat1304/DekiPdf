# Thiết kế: Ghép nhiều PDF và ảnh thành một cuốn (phần 3/3)

Tiếp theo `2026-12-24-ipad-pen-eraser-design.md` và `2026-12-24-ink-lasso-design.md`. **Trạng thái: đã duyệt và đã làm.**

## Mục đích
Người dùng iPad gom nhiều PDF và ảnh vào một cuốn, viết liền mạch từ đầu đến cuối, rồi xuất ra một file PDF. Người dùng đã chọn "nối thành một cuốn", chèn được vào giữa.

## Người dùng thấy gì

**Tạo cuốn mới.** Nút "Mở PDF" cho chọn nhiều file, gồm PDF, JPG và PNG. Chọn đúng một PDF thì mở như hiện nay. Chọn từ hai file, hoặc có ảnh, thì hiện hộp thoại:

    Ghép thành một cuốn
    Tên: [ Chương 1                  ]
     1. Chương 1.pdf     12 trang   ↑ ↓ ✕
     2. bảng-trắng.jpg    1 trang   ↑ ↓ ✕
     3. Bài tập.pdf       4 trang   ↑ ↓ ✕
    17 trang · 8,2 / 25 MB   [Hủy] [Ghép]

**Chèn vào cuốn đang mở.** Trong màn đọc, nút "Chèn trang" mở cùng hộp thoại, thay ô tên bằng vị trí: đầu cuốn, sau trang đang xem (mặc định), cuối cuốn. Chèn xong thì nhảy tới trang đầu tiên vừa chèn.

**Bỏ trang.** "Bỏ trang này" dùng để gỡ trang chèn nhầm. Trước khi bỏ, app báo số ghi chú và nét vẽ sẽ mất. Không bỏ được trang cuối cùng còn lại.

## Quy tắc
- Nét vẽ, highlight, Note và số trang của flashcard đi theo đúng trang của chúng khi trang bị dời.
- Bỏ một trang thì nét vẽ, highlight và Note trên trang đó bị xóa. Flashcard và tiến độ học được giữ, chỉ mất liên kết tới trang.
- Ảnh thành một trang A4, dọc hoặc ngang theo ảnh, ảnh thu vừa trang, phần trống viết được. Ảnh được xoay đúng chiều và thu còn tối đa 2000 px cạnh dài.
- Cả cuốn tối đa 25 MB, theo giới hạn hiện có. Vượt quá thì báo ngay trong hộp thoại, trước khi tải lên.
- File hỏng hoặc có mật khẩu: báo tên file đó, không ghép gì cả.
- Chèn hoặc bỏ trang không hoàn tác bằng Undo, và lịch sử Undo của nét vẽ bắt đầu lại từ đó, vì các bước cũ trỏ theo số trang cũ.
- Mỗi lần tạo hoặc chèn tính một lượt tải lên trong ngày (hiện là 20). Bỏ trang không tính.
- Chèn trang không tự chạy OCR, vì OCR có thể xoay thẳng trang scan và làm lệch nét đã viết.
- Mở lại file PDF gốc sau khi đã chèn trang vào nó sẽ tạo tài liệu mới, không mở cuốn đã ghép.

## Các phương án
| Phương án | Được | Mất |
|---|---|---|
| **1. Ghép thật thành một PDF, đánh lại số trang (đề xuất)** | Màn đọc, xuất PDF, AI và flashcard vẫn làm việc với một file như cũ; không đổi cấu trúc database; không thêm thư viện | Mỗi lần chèn phải tải lên lại cả cuốn |
| 2. Giữ từng file riêng, thêm bảng trang | Chèn nhanh, đổi thứ tự dễ | Phải đổi database và sửa màn đọc, xuất PDF, OCR, xóa tài liệu |
| 3. Ghép ở máy chủ | iPad chỉ gửi file mới | Thêm thư viện PDF cho backend; máy chủ nhỏ dễ thiếu RAM với file lớn |

Chọn 1 vì cuốn tối đa 25 MB nên việc tải lại chấp nhận được. Nếu sau này cần cuốn hàng trăm MB thì chuyển sang 2.

## Cách làm
**Trình duyệt** dùng `pdf-lib` có sẵn, luôn dựng một file mới từ các trang cần giữ. Đã thử: gỡ trang trực tiếp thì dung lượng không giảm, tức nội dung trang bị bỏ vẫn nằm trong file. Đổi lại, mục lục và ô biểu mẫu của PDF gốc không được giữ; app hiện không dùng tới chúng.

**Máy chủ** có một endpoint mới, dùng chung cho chèn và bỏ trang:

    POST /api/v1/documents/{doc_id}/pages
    file: PDF mới    base_hash: file_hash mà trình duyệt đang có
    page_map: [1, 2, null, null, 3]   (trang cũ ở từng vị trí mới; null là trang mới)

- `page_map` là danh sách số trang cũ hợp lệ, không trùng, không rỗng; sai thì trả 422.
- `base_hash` khác bản đang lưu (cuốn đã đổi ở tab hoặc máy khác) thì trả 409, không đổi gì.
- Thứ tự: lưu file mới, rồi trong một transaction đánh lại số trang của `annotation_items`, `pdf_ink_strokes`, `flashcard_drafts` và đổi `file_hash`, `storage_ref`, `total_pages`, dung lượng; sau cùng mới xóa file cũ. Lỗi giữa chừng thì cuốn cũ còn nguyên và file mới được dọn.
- `file_hash` đổi theo nội dung mới. Bộ nhớ đệm file đặt tên theo mã này, giữ mã cũ thì có thể đọc ra bản cũ.

Trước khi gửi, trình duyệt chờ các nét đang lưu ghi xong, và khóa việc vẽ cho đến khi cuốn mới mở xong. Tạo cuốn mới dùng lại endpoint upload hiện có.

## Giới hạn đã biết
Một cuốn đang mở ở hai máy: máy còn lại giữ số trang cũ cho đến khi tải lại, nên nét viết ở đó trong lúc này có thể rơi vào sai trang.

## Không làm
Kéo đổi thứ tự trang của cuốn đã tạo, thêm trang trắng, tách cuốn, xoay trang, ảnh HEIC chưa được Safari đổi sang JPG.

## Kiểm tra
- Backend: chèn đầu, giữa, cuối; bỏ trang; 409, 422, tài liệu của người khác; lỗi lưu file và lỗi database không làm mất cuốn cũ; flashcard và tiến độ học còn nguyên.
- Frontend: tính `page_map`; ghép PDF và ảnh; file có mật khẩu bị từ chối; trang đã bỏ không còn trong file.
- Trình duyệt: ghép ba file, viết, chèn vào giữa, nét vẫn đúng trang, tải lại, bỏ trang, xuất một PDF.
- Người dùng thử trên iPad thật: chọn nhiều file, ảnh chụp dọc và ngang, cuốn gần 25 MB.
