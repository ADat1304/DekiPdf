/**
 * Gửi email cho DekiPdf từ chính Gmail của bạn (backend gọi qua HTTPS vì Render Free chặn SMTP).
 *
 * 1. script.google.com > Dự án mới > dán toàn bộ file này, thay SECRET bên dưới.
 * 2. Triển khai > Tùy chọn triển khai mới > Ứng dụng web:
 *    Thực thi bằng tên: Tôi. Người có quyền truy cập: Bất kỳ ai.
 * 3. Đặt trên backend: MAIL_SCRIPT_URL = URL kết thúc bằng /exec, MAIL_SCRIPT_SECRET = đúng SECRET này.
 *
 * Không commit SECRET thật vào repo.
 */
const SECRET = 'THAY_BANG_MA_BI_MAT';

function doPost(e) {
  const mail = JSON.parse(e.postData.contents);
  if (SECRET.length < 32 || mail.secret !== SECRET) return ContentService.createTextOutput('wrong secret');
  MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.text, htmlBody: mail.html, name: 'DekiPdf' });
  return ContentService.createTextOutput('ok');
}
