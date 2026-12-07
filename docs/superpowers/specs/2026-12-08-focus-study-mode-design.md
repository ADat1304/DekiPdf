# Thiết kế tách Trang Xem trước Bộ thẻ & Trang Vào học tập trung (`/learn`)

**Ngày:** 2026-12-08

## 1. Mục tiêu
1. **Trang ngoài (`/study/file/:id`, `/study/doc/:id`, `/study/all`):** Thu gọn kích thước thẻ ghi nhớ cho vừa mắt, bỏ 4 nút trạng thái `Quên / Khó / Tốt / Dễ`, thêm nút **`Vào học`** nổi bật.
2. **Trang Vào học tập trung (`/study/file/:id/learn`, `/study/doc/:id/learn`, `/study/all/learn`):** Ẩn hoàn toàn Header chính, thanh Back chung, Bottom Nav (mobile) và Sidebar thư mục; chỉ giữ thanh tiêu đề tối giản (`← Thoát`, tên bộ thẻ, tiến độ `X/Y`, Xáo trộn) + thẻ ghi nhớ + 4 nút trạng thái **`Quên · Khó · Tốt · Dễ`** và màn hình tổng kết vòng học.
