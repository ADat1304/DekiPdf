# Quét AI: chỉ lấy note mới

**Mục đích:** học một PDF qua nhiều ngày mà không quét lại note cũ và không bị trùng bộ thẻ.

## Hành vi

- Note có thẻ đang nằm trong một bộ flashcard mang nhãn **Đã tạo thẻ** và không bao giờ bị quét lại. Gỡ thẻ khỏi bộ hoặc xóa bộ thì nhãn tự mất.
- Note đã quét nhưng thẻ chưa vào bộ nào mang nhãn **Đã quét**. Sửa note, hoặc tắt rồi bật lại cờ, thì được quét lại.
- **Quét AI (n)** chỉ đếm và gửi note có cờ mà chưa quét hoặc cần quét lại. Quét xong cờ vẫn bật.
- Quét lỗi thì note vẫn được tính là chưa quét. Note sửa trong lúc AI đang chạy cũng vậy.
- Nút không bao giờ bị khóa. Hết mục mới mà PDF đã có thẻ thì nút thành **Xem thẻ (n)** và mở bảng Review, không gọi AI.
- Bảng Review có cột **Đã có trong bộ thẻ**: tên các bộ của người dùng đang có từ đó, so theo chữ (không phân biệt hoa thường), kể cả khi thẻ đến từ trang hoặc PDF khác.
- **Lưu vào thư mục:** PDF đã có bộ thẻ thì chọn sẵn bộ cập nhật gần nhất và chỉ thêm thẻ chưa có. Vẫn tạo được bộ mới.

## Các cách đã cân nhắc

- **Lọc theo bộ thẻ và lần quét gần nhất (đã chọn).** `in_deck` được tính lúc đọc, cùng `last_extracted_at` có sẵn nên không cần đổi DB.
- **Tự gỡ cờ sau khi quét.** Ít việc hơn nhưng mất dấu những từ đã cắm cờ.
- **Thêm vào bộ thẻ cũ (người dùng chọn)** thay vì mỗi lần quét một bộ mới: mỗi PDF một bộ, giữ tiến độ học.

## Giới hạn

- Muốn đổi nội dung thẻ đã nằm trong bộ thì sửa thẳng trên thẻ.
- Thẻ đã gỡ khỏi bộ sẽ được thêm lại ở lần lưu sau, vì app không ghi thẻ nào từng bị gỡ.
- Thêm thẻ không đổi ngày hẹn ôn của bộ.
