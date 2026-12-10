/**
 * Google Apps Script: Tự động tạo Google Form khảo sát người dùng cho DekiPdf.
 *
 * Cách chạy (mất ~30 giây):
 * 1. Mở https://script.google.com -> bấm "Dự án mới" (New project).
 * 2. Xóa toàn bộ code mặc định, dán toàn bộ file này vào.
 * 3. Bấm Lưu (Ctrl+S), chọn hàm `createDekiPdfSurveyForm` rồi bấm "Chạy" (Run).
 * 4. Cấp quyền truy cập Google Forms cho tài khoản của bạn (nếu hiện cảnh báo
 *    "Ứng dụng chưa được xác minh", bấm Nâng cao -> Đi tới Dự án chưa có tiêu đề).
 * 5. Xem tab "Nhật ký thực thi" (Execution log) bên dưới để lấy:
 *    - Link chỉnh sửa Form (lưu sẵn trong Google Drive của bạn)
 *    - Link gửi cho mọi người làm khảo sát
 */
function createDekiPdfSurveyForm() {
  const form = FormApp.create(
    'Khảo sát trải nghiệm học tiếng Anh qua ứng dụng & tài liệu PDF (DekiPdf)'
  );

  form
    .setDescription(
      'Chào bạn! Mình đang xây dựng và cải tiến một website hỗ trợ học tiếng Anh hiệu quả hơn ' +
        '(đặc biệt là học từ vựng từ tài liệu thật như PDF, đề thi, sách báo và ôn tập theo phương pháp lặp lại ngắt quãng).\n\n' +
        'Khảo sát này chỉ mất khoảng 3–5 phút. Mọi ý kiến thẳng thắn về ưu/nhược điểm của các ứng dụng bạn từng dùng ' +
        'sẽ giúp tụi mình tạo ra một công cụ thực sự hữu ích. Cảm ơn bạn rất nhiều!'
    )
    .setProgressBar(true)
    .setCollectEmail(false)
    .setConfirmationMessage(
      'Cảm ơn bạn đã dành thời gian chia sẻ! Ý kiến của bạn là dữ liệu cực kỳ quý giá để tụi mình cải tiến sản phẩm tốt hơn.'
    );

  // Validators dùng chung
  const max2Validation = FormApp.createCheckboxValidation()
    .requireSelectAtMost(2)
    .setHelpText('Vui lòng chọn tối đa 2 đáp án.')
    .build();

  const max3Validation = FormApp.createCheckboxValidation()
    .requireSelectAtMost(3)
    .setHelpText('Vui lòng chọn tối đa 3 đáp án.')
    .build();

  // =========================================================================
  // PHẦN 1: CHÂN DUNG & THÓI QUEN HỌC TIẾNG ANH HIỆN TẠI
  // =========================================================================
  form
    .addSectionHeaderItem()
    .setTitle('Phần 1: Thói quen học tiếng Anh hiện tại')
    .setHelpText('Giúp tụi mình hiểu mục tiêu và cách bạn đang học mỗi ngày.');

  // Câu 1
  form
    .addCheckboxItem()
    .setTitle('1. Mục tiêu học tiếng Anh chính của bạn hiện nay là gì?')
    .setChoiceValues([
      'Luyện thi chứng chỉ (IELTS, TOEIC, VSTEP, THPT...)',
      'Đọc hiểu tài liệu học tập / tài liệu chuyên ngành / sách báo tiếng Anh',
      'Giao tiếp trong công việc / đời sống',
      'Cải thiện vốn từ vựng tổng quát',
    ])
    .showOtherOption(true)
    .setRequired(true);

  // Câu 2
  form
    .addMultipleChoiceItem()
    .setTitle('2. Bạn thường dành bao nhiêu thời gian để học tiếng Anh mỗi ngày?')
    .setChoiceValues([
      'Dưới 15 phút',
      '15 – 30 phút',
      '30 – 60 phút',
      'Trên 60 phút',
      'Không đều, lúc rảnh mới học',
    ])
    .setRequired(true);

  // Câu 3
  form
    .addMultipleChoiceItem()
    .setTitle('3. Bạn thường học tiếng Anh trên thiết bị nào nhiều nhất?')
    .setChoiceValues([
      'Chủ yếu trên điện thoại',
      'Chủ yếu trên máy tính / laptop',
      'Máy tính bảng (iPad / Tablet)',
      'Kết hợp cả máy tính (khi đọc/học sâu) và điện thoại (khi ôn nhanh lúc rảnh)',
    ])
    .setRequired(true);

  // Câu 4
  form
    .addCheckboxItem()
    .setTitle('4. Trong quá trình tự học tiếng Anh, điều gì làm bạn nản nhất?')
    .setHelpText('Chọn tối đa 2 đáp án đúng với bạn nhất.')
    .setChoiceValues([
      'Học từ mới xong rất nhanh quên',
      'Không biết hôm nay cần ôn bài nào, học lan man không có lộ trình',
      'Mất thời gian tổng hợp, chép từ vựng từ tài liệu vào app học',
      'Khó duy trì thói quen học đều đặn mỗi ngày',
      'Tài liệu/bài học trong app không sát với thứ mình đang cần',
    ])
    .setValidation(max2Validation)
    .setRequired(true);

  // =========================================================================
  // PHẦN 2: TRẢI NGHIỆM VỚI CÁC ỨNG DỤNG HỌC TIẾNG ANH HIỆN NAY
  // =========================================================================
  form
    .addPageBreakItem()
    .setTitle('Phần 2: Trải nghiệm với các ứng dụng học tiếng Anh hiện nay')
    .setHelpText('Chia sẻ về ưu điểm, nhược điểm của các app/web bạn từng sử dụng.');

  // Câu 5
  form
    .addCheckboxItem()
    .setTitle('5. Bạn đang hoặc từng sử dụng ứng dụng/website nào để học tiếng Anh & từ vựng?')
    .setChoiceValues([
      'Duolingo',
      'Quizlet',
      'Anki',
      'MochiMochi',
      'eJOY English',
      'ELSA Speak',
      'Memrise / Drops',
      'Tự ghi chép bằng Notion / Excel / Google Docs / sổ tay',
      'Chỉ dùng Google Dịch / từ điển (Cambridge, Oxford, TFlat...)',
    ])
    .showOtherOption(true)
    .setRequired(true);

  // Câu 6
  form
    .addCheckboxItem()
    .setTitle('6. [Ưu điểm] Điều gì khiến bạn thích và muốn quay lại dùng ứng dụng đó nhất?')
    .setHelpText('Chọn tối đa 3 đáp án.')
    .setChoiceValues([
      'Giao diện gọn gàng, đẹp, dễ dùng ngay không cần cài đặt phức tạp',
      'Có lộ trình rõ ràng mỗi ngày (mở app lên biết làm gì ngay)',
      'Có cơ chế tạo động lực (chuỗi ngày học Streak, nhắc nhở, thống kê tiến độ)',
      'Thuật toán ôn tập thông minh giúp nhớ lâu (lặp lại ngắt quãng SRS)',
      'Có phát âm chuẩn (Anh-Anh / Anh-Mỹ), ví dụ ngữ cảnh rõ ràng',
      'Tiện ôn nhanh trên điện thoại bất cứ lúc nào',
      'Có kho học liệu / bộ từ vựng sẵn phong phú',
      'Miễn phí hoặc chi phí hợp lý',
    ])
    .showOtherOption(true)
    .setValidation(max3Validation)
    .setRequired(true);

  // Câu 7
  form
    .addCheckboxItem()
    .setTitle('7. [Nhược điểm] Điều gì khiến bạn khó chịu nhất hoặc từng khiến bạn bỏ app?')
    .setHelpText('Chọn tối đa 3 đáp án.')
    .setChoiceValues([
      'Từ vựng có sẵn quá chung chung, không khớp với đề thi/tài liệu mình đang học',
      'Tự tạo flashcard quá tốn công (phải gõ tay từng từ, nghĩa, ví dụ)',
      'Nghỉ 1–2 ngày là bị dồn hàng trăm từ cần ôn, nhìn thấy quá tải nên bỏ luôn',
      'Học kiểu "chơi game / bấm chọn đáp án" cho vui nhưng ra thực tế không nhớ nghĩa',
      'Giao diện rối, quá nhiều nút hoặc khó tùy chỉnh (ví dụ: Anki)',
      'Bắt trả phí quá sớm, giới hạn tính năng cơ bản hoặc quá nhiều quảng cáo',
      'Mất động lực khi bị reset chuỗi (Streak) quá khắt khe',
      'Không đồng bộ mượt giữa máy tính và điện thoại',
    ])
    .showOtherOption(true)
    .setValidation(max3Validation)
    .setRequired(true);

  // Câu 8
  form
    .addParagraphTextItem()
    .setTitle('8. Hãy nêu tên 1 ứng dụng bạn từng thích nhất và 1 điểm bạn ước nó làm tốt hơn:')
    .setHelpText('Ví dụ: "Thích Anki vì nhớ lâu, nhưng ước nó dễ dùng hơn và tự tạo thẻ từ PDF được."')
    .setRequired(false);

  // Câu 9
  form
    .addMultipleChoiceItem()
    .setTitle('9. Nếu có một công cụ giải quyết tốt việc học tiếng Anh cho bạn, bạn ưu tiên mô hình chi phí nào?')
    .setChoiceValues([
      'Miễn phí hoàn toàn (chấp nhận giới hạn một số tính năng AI)',
      'Miễn phí các tính năng cốt lõi, trả phí nhỏ (< 50.000đ/tháng) cho tính năng nâng cao',
      'Trả phí theo tháng (50.000đ – 100.000đ/tháng) nếu thực sự hiệu quả',
      'Mua 1 lần dùng lâu dài (Lifetime) thay vì gia hạn hằng tháng',
    ])
    .setRequired(true);

  // =========================================================================
  // PHẦN 3: THÓI QUEN HỌC TỪ TÀI LIỆU THẬT (PDF, ĐỀ THI, SÁCH BÁO)
  // =========================================================================
  form
    .addPageBreakItem()
    .setTitle('Phần 3: Học tiếng Anh từ tài liệu thật (PDF, đề thi, sách báo)')
    .setHelpText('Khám phá cách bạn xử lý từ mới khi đọc tài liệu của chính mình.');

  // Câu 10
  form
    .addMultipleChoiceItem()
    .setTitle('10. Bạn có thường xuyên học tiếng Anh trực tiếp từ file PDF (đề TOEIC/IELTS, giáo trình, sách, bài báo) không?')
    .setChoiceValues([
      'Rất thường xuyên (hằng tuần)',
      'Thỉnh thoảng (vài lần/tháng)',
      'Hiếm khi (chủ yếu đọc web / xem video)',
      'Không bao giờ',
    ])
    .setRequired(true);

  // Câu 11
  form
    .addCheckboxItem()
    .setTitle('11. Khi đang đọc file PDF tiếng Anh và gặp từ/cụm từ mới, bạn thường làm gì?')
    .setChoiceValues([
      'Bôi đen tra từ điển cho hiểu câu đó rồi thôi (thường sau đó quên luôn)',
      'Highlight hoặc ghi chú thẳng lên file PDF, nhưng hiếm khi mở lại để ôn',
      'Ghi tay ra vở / sổ từ vựng',
      'Copy/gõ thủ công sang Quizlet, Anki hoặc Excel để ôn sau',
    ])
    .showOtherOption(true)
    .setRequired(true);

  // Câu 12
  form
    .addParagraphTextItem()
    .setTitle('12. Theo bạn, rào cản lớn nhất khi muốn biến từ mới trong tài liệu PDF thành kiến thức nhớ lâu là gì?')
    .setRequired(false);

  // Câu 13
  form
    .addScaleItem()
    .setTitle(
      '13. Mức độ hữu ích nếu một website cho phép bạn: tải file PDF lên → highlight/ghi chú trực tiếp → AI tự động gom thành bộ Flashcard có nghĩa, phát âm và ngữ cảnh gốc trong PDF?'
    )
    .setBounds(1, 5)
    .setLabels('Không cần thiết', 'Rất cần thiết')
    .setRequired(true);

  // =========================================================================
  // PHẦN 4: CƠ CHẾ ÔN TẬP, GIỮ KỶ LUẬT & ƯU TIÊN TÍNH NĂNG
  // =========================================================================
  form
    .addPageBreakItem()
    .setTitle('Phần 4: Cơ chế ôn tập & ưu tiên tính năng cải tiến')
    .setHelpText('Ý kiến của bạn sẽ quyết định trực tiếp những tính năng tụi mình xây dựng tiếp theo.');

  // Câu 14
  form
    .addMultipleChoiceItem()
    .setTitle('14. Bạn thích phong cách ôn tập hằng ngày nào hơn?')
    .setChoiceValues([
      'Kỷ luật chặt: Phải ôn thuộc kỹ (100% đạt mức "Dễ") hết các bài đến hạn trong ngày mới được Check-in & giữ chuỗi',
      'Linh hoạt, nhẹ nhàng: Tự chọn số từ muốn ôn tùy hôm rảnh hay bận, không bị áp lực mất chuỗi',
      'Cân bằng: Có lộ trình nhắc ôn khoa học theo mốc (1–3–7–14–30 ngày), nhưng có chế độ "nghỉ phép / bảo vệ chuỗi" khi bận đột xuất',
    ])
    .setRequired(true);

  // Câu 15
  form
    .addMultipleChoiceItem()
    .setTitle('15. Khi một ngày bận bịu và bị dồn nhiều bài ôn quá hạn, bạn muốn ứng dụng xử lý thế nào?')
    .setChoiceValues([
      'Vẫn yêu cầu làm hết để đảm bảo chất lượng ghi nhớ',
      'Cho phép chia nhỏ hoặc dời bớt sang ngày hôm sau',
      'Tự động ưu tiên những từ mình hay quên nhất trước',
    ])
    .showOtherOption(true)
    .setRequired(true);

  // Câu 16
  form
    .addGridItem()
    .setTitle('16. Đánh giá mức độ cần thiết của từng tính năng dưới đây trên website học tiếng Anh')
    .setRows([
      'Đọc PDF, highlight/vẽ bút trực tiếp & AI tự tạo Flashcard',
      'Bảng "Lộ trình hôm nay" tự lên lịch ôn theo đường cong lãng quên (1–3–7–14–30 ngày)',
      'Mục riêng hiển thị "Từ hay quên nhất hôm nay" để ôn xoáy vào điểm yếu',
      'Bước tổng hợp nhanh cuối buổi để chốt lại toàn bộ từ đã học trong ngày',
      'Giao diện học tập trung tối giản (không quảng cáo, không xao nhãng)',
      'Đa dạng chế độ kiểm tra ngoài lật thẻ (gõ chính tả, trắc nghiệm, điền từ, nghe-chép)',
      'Tiện ích trình duyệt (Chrome Extension) lưu từ mới khi đọc báo web/YouTube ngoài PDF',
      'Đồng bộ mượt giữa máy tính và điện thoại (hoặc có app mobile/PWA)',
      'Luyện đặt câu / hội thoại ngắn với AI bằng chính các từ vựng vừa học',
    ])
    .setColumns(['1 - Không cần', '2', '3 - Bình thường', '4', '5 - Rất cần'])
    .setRequired(true);

  // Câu 17
  form
    .addCheckboxItem()
    .setTitle('17. Ngoài lật thẻ Flashcard truyền thống, dạng bài tập nào giúp bạn nhớ từ vựng lâu nhất?')
    .setHelpText('Chọn tối đa 2 đáp án.')
    .setChoiceValues([
      'Lật thẻ tự đánh giá (Quên / Khó / Tốt / Dễ) như Anki',
      'Gõ lại từ tiếng Anh theo nghĩa tiếng Việt hoặc theo phát âm',
      'Điền từ còn thiếu vào câu ví dụ (ngữ cảnh gốc)',
      'Trắc nghiệm nhanh 4 đáp án',
      'Tự đặt câu với từ đó và nhờ AI chấm/sửa lỗi',
    ])
    .setValidation(max2Validation)
    .setRequired(true);

  // =========================================================================
  // PHẦN 5: GÓP Ý MỞ & ĐĂNG KÝ TRẢI NGHIỆM THỬ
  // =========================================================================
  form
    .addPageBreakItem()
    .setTitle('Phần 5: Góp ý mở & Đăng ký dùng thử')
    .setHelpText('Chỉ còn 2 câu ngắn nữa là hoàn tất!');

  // Câu 18
  form
    .addParagraphTextItem()
    .setTitle(
      '18. Nếu mô tả "website học tiếng Anh trong mơ" của bạn trong 1–2 câu, nó sẽ có điểm gì khiến bạn muốn dùng mỗi ngày?'
    )
    .setRequired(false);

  // Câu 19
  form
    .addTextItem()
    .setTitle(
      '19. Bạn có muốn nhận link dùng thử miễn phí bản cải tiến của website (và góp ý trực tiếp cho tụi mình) không?'
    )
    .setHelpText('Không bắt buộc — bạn có thể để lại Email, Zalo hoặc Facebook.')
    .setRequired(false);

  const editUrl = form.getEditUrl();
  const publishedUrl = form.getPublishedUrl();

  Logger.log('======================================================');
  Logger.log('ĐÃ TẠO GOOGLE FORM THÀNH CÔNG!');
  Logger.log('Link chỉnh sửa Form (của bạn): ' + editUrl);
  Logger.log('Link gửi khảo sát cho mọi người: ' + publishedUrl);
  Logger.log('======================================================');
}
