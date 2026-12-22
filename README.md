# HICA - Tra cứu hoá đơn

Tra cứu hoá đơn điện tử MobiFone Invoice từ file XML, PDF hoặc ảnh, xuất kết quả ra Word, mỗi kết quả một trang A4 để in.

## Bản máy tính (tự tra hàng loạt)

Tiện ích cho Edge, Chrome, Cốc Cốc.

1. Tải `HICA_v1.0.1.zip`, giải nén vào chỗ cố định, ví dụ `D:\HICA`.
2. Mở `edge://extensions` hoặc `chrome://extensions`, bật Chế độ nhà phát triển.
3. Bấm "Tải tiện ích đã giải nén", chọn thư mục HICA.

Mã nguồn nằm trong thư mục `may-tinh`. Bản này mới được thử trên trang mô phỏng, chưa thử trên trang tra cứu thật.

## Bản điện thoại (bán tự động)

Là trang web `index.html`, chạy được qua GitHub Pages. HICA đọc mã từ hoá đơn, người dùng dán mã vào trang tra cứu và chụp màn hình, HICA ghép ảnh và tạo Word.

## Dữ liệu

File hoá đơn được đọc ngay trên thiết bị, không gửi lên máy chủ của HICA. Bản máy tính chỉ gửi mã số thuế và số bảo mật tới trang tra cứu của MobiFone.

## Thư viện nguồn mở

pdf.js (Apache-2.0), Tesseract.js (Apache-2.0), docx (MIT).
