# Thiết kế Giao diện Mobile Responsive — Hướng A (Bottom Tab Bar + Drawer Thư mục)

**Ngày:** 2026-12-08  
**Phạm vi:** Toàn bộ màn hình web app trên điện thoại (`≤ 768px`), giữ nguyên 100% bố cục desktop (`> 768px`).

## 1. Mục tiêu
Giúp DekiPdf sử dụng thoải mái trên màn hình điện thoại (`360px–430px`) như một ứng dụng di động gọn gàng: không tràn ngang, thao tác 1 tay thuận tiện, vùng học thẻ rộng rãi, hỗ trợ `100dvh` và `safe-area-inset-bottom`.

## 2. Hướng đã chọn (Hướng A)
- **Header thu gọn (`≤ 768px`):** Chỉ giữ logo `DP DekiPdf` bên trái và các nút gọn (`Mở PDF`, avatar, Đăng xuất) bên phải; ẩn text phụ và thanh tab trên header.
- **Bottom Tab Bar cố định (`≤ 768px`):** 3 tab chính (**Đọc PDF**, **Flashcard**, **Cài đặt**) ở đáy màn hình, có `env(safe-area-inset-bottom)` và touch target ≥ 44px.
- **Drawer Thư mục trong trang Học Flashcard (`≤ 768px`):** Sidebar `.vocab-explorer-sidebar` chuyển thành ngăn kéo trượt từ cạnh trái khi bấm nút **Thư mục**, tự đóng sau khi chọn bài học.
- **Tối ưu lưới & thẻ học (`≤ 768px`):**
  - 4 nút đánh giá SRS xếp lưới **2×2** (`min-height: 48px`).
  - Lưới **Gần đây mới mở**, **Thư mục/File**, **Bộ thẻ PDF**, **Tài liệu đã lưu** co về 1 cột rõ ràng.
  - Bảng Review & Danh sách thẻ cuộn ngang mượt trong khung card, không vỡ viewport.
  - Input đăng nhập/form dùng `font-size: 16px` trên mobile để tránh iOS Safari tự phóng to màn hình.
