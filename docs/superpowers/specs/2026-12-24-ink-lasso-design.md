# Thiết kế: Khoanh vùng, di chuyển và đổi cỡ (phần 2/3)

Tiếp theo `2026-12-24-ipad-pen-eraser-design.md`. Người dùng yêu cầu làm luôn sau phần 1.

## Mục đích
Người dùng iPad chọn một cụm nét rồi phóng to, thu nhỏ hoặc dời đi như trong GoodNotes.

## Hành vi
- Công cụ mới **Khoanh** (phím `L`). Vẽ một vòng quanh các đối tượng để chọn; vòng tự khép kín. Chạm vào một nét cũng chọn được nét đó.
- Chọn được nét bút, highlight vẽ tay, khung chữ nhật và chữ gõ. Một đối tượng được chọn khi ít nhất một nửa của nó nằm trong vòng.
- Highlight trên chữ của PDF và Note ghim không chọn được, vì chúng gắn với chữ và flashcard.
- Cụm được chọn có khung nét đứt. Kéo bên trong để di chuyển; kéo bốn góc để đổi cỡ, giữ nguyên tỉ lệ, độ dày nét và cỡ chữ đổi theo. Có nút xóa cả cụm (hoặc phím Delete).
- Cụm không ra khỏi trang. Chưa kéo được sang trang khác.
- Mỗi lần kéo hoặc xóa là một bước hoàn tác. Hoàn tác xong cụm vẫn đang được chọn.
- Chạm ra ngoài, nhấn Esc hoặc đổi công cụ thì bỏ chọn.
- Bút và ngón tay theo đúng quy tắc của phần 1.

## Các phương án
| Phương án | Được | Mất |
|---|---|---|
| **Sửa thẳng tọa độ của nét (chọn)** | Dùng lại cách lưu, hoàn tác, tẩy và xuất PDF của phần 1; không đổi database | Đổi cỡ rất nhiều lần có thể lệch nhẹ do làm tròn |
| Lưu nhóm kèm phép biến đổi | Không lệch | Tẩy, xuất PDF, hoàn tác đều phải hiểu nhóm; phải đổi database |

## Không làm
Xoay, sao chép, nhóm cố định, kéo sang trang khác.

## Kiểm tra
Test tự động phần chọn, giới hạn trong trang và đổi cỡ. Trên trình duyệt: bút, ngón tay, chuột; hoàn tác, xóa, tải lại trang, xuất PDF.
