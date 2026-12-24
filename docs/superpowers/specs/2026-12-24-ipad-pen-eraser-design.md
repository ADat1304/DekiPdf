# Thiết kế: Bút, ngón tay và cục tẩy trên iPad (phần 1/3)

Trạng thái: chờ duyệt.

## 1. Mục đích
Người dùng iPad muốn ghi chép trực tiếp lên tài liệu như trong GoodNotes: viết, vẽ, highlight, tẩy đúng chỗ cần tẩy, phóng to một cụm nét, và gom nhiều PDF/ảnh vào một ghi chú.

Việc được chia thành ba phần, làm lần lượt, mỗi phần có thiết kế riêng:
1. **Bút, ngón tay, cục tẩy** (tài liệu này), dùng được ngay với PDF hiện có.
2. Khoanh vùng nhiều nét để di chuyển, đổi cỡ.
3. Ghi chú nhiều file: PDF và ảnh nối thành một cuốn, cuộn liền mạch.

## 2. Phạm vi
**Làm:** tẩy từng phần của nét; phân biệt bút với ngón tay; chụm hai ngón để zoom.

**Không làm:** nét đậm nhạt theo lực nhấn; đọc chữ viết tay để tạo flashcard; phần 2 và phần 3.

**Phải tránh:**
- Mất nét vẽ khi mạng lỗi giữa lúc tẩy.
- Lòng bàn tay tạo nét thừa khi đang viết bằng bút.
- Làm hỏng cách vẽ hiện tại bằng chuột, hoặc bằng ngón tay trên máy không có bút.

## 3. Các phương án cho cục tẩy
| Phương án | Được | Mất |
|---|---|---|
| **1. Cắt nét thành các đoạn (người dùng chọn)** | Khoanh vùng, đổi cỡ, xuất PDF dùng ngay nét còn lại; tẩy được nét cũ | Đầu cắt hơi tròn; một nét thành nhiều nét |
| 2. Lưu vùng che lên nét gốc | Mép tẩy đúng hình cục tẩy | Vùng che phải đi theo khi di chuyển, đổi cỡ, xuất PDF; dữ liệu phình dần |
| 3. Lưu cả trang thành ảnh | Đơn giản | Vỡ nét khi phóng to; không khoanh vùng được |

Chọn phương án 1 vì nét đã được lưu dưới dạng chuỗi điểm, và phần 2 cần thao tác trên từng nét.

## 4. Hành vi

### 4.1. Cục tẩy
- Tẩy tới đâu mất tới đó, áp dụng cho bút chì và highlight, cả nét đã vẽ từ trước. Màn hình cập nhật ngay trong lúc kéo.
- Cục tẩy hình tròn, cỡ theo thanh "Độ dày tẩy" hiện có. Vòng tròn hiện dưới đầu bút hoặc con trỏ để thấy vùng sắp tẩy.
- Nét chỉ mất phần nằm trong vòng tròn, tính cả độ dày nét. Chỗ cắt nằm đúng mép vòng tròn, kể cả khi hai điểm đã lưu cách xa nhau.
- Các đoạn còn lại giữ màu, độ dày, độ trong và thứ tự chồng lớp của nét gốc. Mẩu vụn quá ngắn, gần như một chấm, thì bỏ luôn. Dấu chấm người dùng tự chấm vẫn giữ nếu không bị tẩy trúng.
- Khung chữ nhật và chữ gõ: chạm vào là xóa cả khối, như hiện nay.
- Một lần kéo tẩy là **một bước hoàn tác**. Hoàn tác trả lại đúng nét gốc, làm lại thì tẩy lại đúng như trước.

### 4.2. Lưu trữ
- Kết thúc một lần kéo, app gửi một yêu cầu duy nhất: xóa các nét bị chạm và thêm các đoạn còn lại. Máy chủ làm trọn vẹn hoặc không làm gì.
- Nếu lưu lỗi, màn hình trở lại các nét trước khi tẩy và báo lỗi.
- Hoàn tác dùng cùng yêu cầu này theo chiều ngược lại và khôi phục nét với mã cũ. Nhờ vậy các bước hoàn tác trước đó vẫn trỏ đúng nét. Hiện nay nét khôi phục nhận mã mới, nên hoàn tác tiếp có thể báo lỗi.
- Không đổi cấu trúc cơ sở dữ liệu. Chỉ chủ tài liệu mới sửa được nét của mình.

### 4.3. Bút và ngón tay
Cập nhật theo yêu cầu của người dùng: bỏ công tắc "Vẽ bằng ngón tay", bút và tay dùng được cùng lúc.

| Khi đang chọn công cụ vẽ | Tác dụng |
|---|---|
| Bút | Chỉ viết, vẽ, tẩy; không bao giờ cuộn trang |
| Một ngón | Viết, vẽ, tẩy |
| Hai ngón kéo cùng chiều | Cuộn trang |
| Hai ngón tách ra hoặc chụm lại | Phóng to, thu nhỏ |

- Mỗi lần đặt hai ngón chỉ làm một việc, cuộn hoặc zoom, cho tới khi nhấc tay.
- Sau khi nhấc bút 0,8 giây, chạm bằng tay chưa vẽ, để lòng bàn tay không để lại nét giữa các chữ.
- Khi bút đang chạm màn hình, mọi chạm bằng tay đều bị bỏ qua, kể cả lòng bàn tay.
- Nếu tay chạm trước rồi bút mới chạm, nét dở do tay tạo ra bị hủy. Khi đang vẽ bằng một ngón mà ngón thứ hai chạm vào, nét dở cũng bị hủy và chuyển sang zoom.
- Zoom giữ nguyên điểm nằm giữa hai ngón, trong giới hạn zoom hiện có.
- Chuột hoạt động như cũ. Chế độ chọn chữ không đổi, trừ việc có thêm chụm để zoom.

## 5. Kiểm tra
- **Tự động, phần cắt nét:** tẩy giữa, tẩy đầu, tẩy hết, không chạm, nét một điểm, hai điểm cách xa nhau, nhiều lần cắt trên một nét.
- **Tự động, phần lưu:** thành công, lỗi giữa chừng không mất nét, khôi phục đúng mã cũ, không sửa được nét của người khác.
- **Trên trình duyệt:** giả lập bút, ngón tay và chuột để thử từng dòng trong bảng 4.3; tẩy, hoàn tác, làm lại; xuất PDF sau khi tẩy.
- **Trên iPad thật (người dùng làm):** cảm giác viết, tì tay lên màn hình, chụm zoom, cuộn bằng ngón tay. Phần này chỉ coi là xong sau bước này.

## 6. Người làm tự quyết
Tên và vị trí file, cách bắt sự kiện chạm trên Safari, ngưỡng bỏ mẩu vụn. Frontend chưa có công cụ test, nên ưu tiên cách không thêm thư viện.
