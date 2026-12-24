# Ma Sói Online — Huyết Nguyệt

Bản phát triển từ hai tệp HTML và Server.js ban đầu. Giao diện và gameplay được giữ cấu trúc hiện có; backend được bổ sung lưu hồ sơ, kinh tế và bảng xếp hạng.

## Chạy trên máy tính

Yêu cầu Node.js 18 trở lên.

```bash
npm install
npm start
```

Mở `http://localhost:3000`. Dữ liệu tài khoản được lưu tại `data/store.json` (tự tạo khi chạy lần đầu).

## Chạy trên Android bằng Termux

1. Cài Termux từ F-Droid/GitHub chính thức.
2. Giải nén ZIP vào thư mục dễ truy cập.
3. Trong Termux chạy:

```bash
pkg update -y
pkg install nodejs-lts unzip -y
cd ~/storage/downloads/MaSoiOnline
npm install
npm start
```

Nếu thư mục giải nén nằm chỗ khác, thay đường dẫn `cd` bằng đường dẫn thật.
Mở `http://127.0.0.1:3000` trên Chrome Android.

## Cài như ứng dụng Android (PWA)

Project đã có `manifest.webmanifest`, service worker và icon 192/512. Để Chrome hiện tùy chọn cài đặt, website cần được triển khai qua HTTPS (localhost được xem là môi trường an toàn để thử nghiệm). Sau khi deploy HTTPS, mở website bằng Chrome Android → menu ⋮ → **Cài đặt ứng dụng** hoặc **Thêm vào màn hình chính**. Chrome sẽ cài dạng ứng dụng; một số thiết bị tạo WebAPK tự động.

## Deploy

Có thể deploy Node.js trên dịch vụ hỗ trợ ứng dụng web Node. Đặt lệnh build trống và lệnh start `npm start`; đảm bảo thư mục `data` có quyền ghi và được lưu bền vững. Không dùng ổ đĩa tạm nếu muốn giữ tài khoản sau khi máy chủ khởi động lại.

## Các phần hiện có

- Đăng ký, đăng nhập, phiên đăng nhập và #TAG.
- Phòng công khai/riêng tư 8, 12, 16 người; chủ phòng; mời/kết bạn.
- Gameplay theo pha: phân vai, đêm, báo cáo, thảo luận, bỏ phiếu.
- 16 vai trò đã khai báo trong server; bắt đầu trận từ 8 người để phù hợp bộ vai trò.
- Chat công khai, chat Sói ban đêm, chat người chết.
- Hồ sơ, XP, cấp độ, thống kê thắng/thua.
- Quà hằng ngày, Kẹo/Kim cương, mua skin được xác thực phía server.
- Bảng xếp hạng top 20.
- PWA manifest, service worker và biểu tượng ứng dụng.

## Kiểm tra

```bash
npm run check
```

Lưu ý: đây là bản nền tảng đang phát triển, chưa phải bản phát hành thương mại. Cần kiểm thử nhiều tài khoản trên một máy chủ HTTPS thật trước khi mở công khai.
