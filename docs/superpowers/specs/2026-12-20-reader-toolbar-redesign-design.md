# Thiết kế lại thanh công cụ trang đọc PDF

## Mục đích
Người học đọc PDF, đánh dấu từ và vẽ ghi chú mà không phải đi tìm nút, trên mọi thiết bị (máy tính, tablet, điện thoại). Hiện công cụ nằm rải rác ở 3 chỗ (menu tròn `GooeyToolPicker`, tab "Công cụ" của `DrawingToolsSidebar`, nút "Ghim Note" trên `PdfToolbar`), menu tròn giấu công cụ, hoàn tác nằm xa chỗ vẽ, tên công cụ lẫn Anh/Việt.

## Mục tiêu / Không làm
- Mục tiêu: một chỗ duy nhất chứa công cụ vẽ, luôn thấy công cụ đang dùng, hoàn tác/làm lại ngay cạnh chỗ vẽ, một bố cục cho mọi thiết bị, tên tiếng Việt thống nhất.
- Không làm: thêm công cụ hay chức năng mới; đổi backend, dữ liệu, phím tắt; đổi `SelectionPopover` (popover khi bôi đen chữ).
- Thất bại nếu: mất bất kỳ chức năng nào đang có (màu tùy chỉnh, độ dày, cỡ chữ, xóa nét trang, tải PDF đã vẽ, lưu Drive, quét AI, ghim Note, OCR), hoặc nút quá nhỏ để chạm trên điện thoại (< 40px).

## Các cách đã cân nhắc
- **A. Một thanh công cụ nổi ở cạnh dưới cho mọi thiết bị** — đã chọn. Một cách thao tác cho mọi màn hình, vùng ngón cái dễ chạm, gộp 3 chỗ thành 1 (giảm code).
- B. Cột dọc bên trái cho máy tính + thanh dưới cho điện thoại — hai giao diện phải duy trì, tablet lưng chừng.
- C. Giữ menu tròn, chỉ bỏ trùng lặp — không giải quyết việc công cụ bị giấu.

## Thiết kế (A)
**Thanh công cụ nổi** (component mới `ReaderToolDock`, thay `GooeyToolPicker`), căn giữa cạnh dưới vùng PDF:
`[Chọn chữ][Bút][Dạ quang][Tẩy][Khung][Gõ chữ][Ghim Note] │ [màu ●] [độ dày ━] │ [↶][↷]`
- Công cụ đang dùng được tô sáng (`aria-pressed`). Phần màu/độ dày chỉ hiện khi công cụ cần (bút, dạ quang, khung: màu + độ dày; tẩy: độ dày; gõ chữ: màu + cỡ chữ).
- Bấm ô màu hoặc độ dày mở **bảng nhỏ phía trên thanh**: các màu có sẵn + `CustomColorPicker` + nút chọn nhanh và thanh trượt độ dày/cỡ chữ (tái dùng logic đang có trong `DrawingToolsSidebar`).
- Dòng hướng dẫn ngắn hiện phía trên thanh khi chọn Ghim Note / Gõ chữ / Tẩy (nội dung lấy từ `tools-hint` hiện tại).
- Thanh mờ đi (opacity) khi đang vẽ hoặc cuộn, rõ lại khi dừng.
- Máy tính/tablet: icon + chữ. Điện thoại (≤ 768px): chỉ icon (tooltip/aria-label giữ tên), hàng cuộn ngang nếu thiếu chỗ, nút ≥ 40px.

**Thanh trên cùng** (`PdfToolbar`): `[−] 100% [+] [↔]   ‹ Trang [12] / 80 ›   [Lưu bộ thẻ] [⋯]`
- Bỏ nút "Đi tới" (Enter/blur đã chuyển trang), bỏ "Ghim Note", bỏ nhãn "Đang dùng: …" và nút hoàn tác mobile (đã có ở thanh dưới).
- Menu `⋯`: Tải PDF đã vẽ, Lưu PDF lên Drive, Xóa nét vẽ trang hiện tại (kèm số nét).

**Thanh bên**: chỉ còn danh sách mục đánh dấu (`AnnotationsSidebar`) + quét AI; bỏ tab "Công cụ" và `SlidingPillTabs`. Trên điện thoại vẫn là bảng trượt, mở bằng một nút "Mục đánh dấu (n)" trên thanh dưới (thay nút mở panel của menu tròn).

**Tên công cụ**: Chọn chữ, Bút, Dạ quang, Tẩy, Khung, Gõ chữ, Ghim Note — dùng chung một bảng tên cho thanh dưới, phím tắt và thông báo.

## Ràng buộc
- React + CSS hiện có, icon `lucide-react`; không thêm thư viện.
- Giữ mốc responsive hiện có (1024px, 768px) và `prefers-reduced-motion`.
- Giữ toàn bộ phím tắt và hành vi hiện tại của `handleGooeySelectTool` (tự đổi màu cam khi chọn dạ quang từ màu đen).

## Để người làm quyết định
Kích thước, khoảng cách, màu sắc cụ thể theo token sẵn có trong `styles/`; xoá `GooeyToolPicker.tsx`, `lucian-460.css` và phần CSS không còn dùng của `DrawingToolsSidebar` sau khi thay.
