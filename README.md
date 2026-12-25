# Sổ Bán Hàng — Web Bán Hàng & Quản Lý Kho Thông Minh (Di động + Máy tính)

Ứng dụng web bán hàng giao diện tối giản, dễ dùng cho người không rành công nghệ, hỗ trợ **quét mã vạch**, **quản lý nhiều mức giá nhập theo từng lô (FIFO)**, **trả hàng hoàn đúng lô**, **lưu trữ Neon PostgreSQL**, và **Trợ lý AI đánh giá bán hàng tích hợp sẵn miễn phí**.

## Tính năng chính
1. **Bán hàng (POS) & Quét mã vạch**:
   - Quét mã vạch bằng **camera điện thoại / webcam** độ phân giải HD (`BarcodeDetector` + `ZXing-C++ WASM`), hỗ trợ quét từ ảnh chụp và **máy quét mã vạch cầm tay USB/Bluetooth**.
   - **Đơn vị bán đa quy cách (Lon / Lốc / Thùng...):** quét mã hoặc chạm sản phẩm hiện khung chọn đơn vị bán & số lượng, tự trừ tồn kho theo đơn vị nhỏ nhất (FIFO) và hỗ trợ mua kết hợp cả lốc và lẻ trong cùng 1 hóa đơn.
   - **Bán hàng không cần mã vạch**: gõ tên sản phẩm (có dấu hoặc không dấu) sẽ hiện ngay danh sách gợi ý kèm giá & tồn kho để bấm chọn thêm nhanh vào đơn.
   - Tăng/giảm số lượng nhanh, **nhập trực tiếp số tiền giảm giá (VNĐ)**, tự tính thành tiền và tiền thối lại khách.
2. **Quản lý Sản phẩm & Tồn kho theo Lô nhập (FIFO)**:
   - Thêm sản phẩm mới (quét mã vạch, nhập tay, **bấm "Tự tạo mã"** dạng `SP-xxxxxx`, hoặc để trống để hệ thống tự cấp mã): tên, đơn vị lẻ, giá nhập, giá bán lẻ và các đơn vị bán chẵn (Lốc/Thùng với giá bán & mã vạch riêng).
   - **Giải quyết nhiều giá nhập khác nhau ở các thời điểm**: mỗi lần nhập hàng tạo thành 1 lô riêng với ngày nhập và giá nhập độc lập; có nút **Sửa lô** và cho phép nhập thêm hàng theo Thùng/Lốc tự quy đổi về đơn vị lẻ.
3. **Quản lý Hóa đơn & Trả hàng**:
   - Xem chi tiết từng hóa đơn và đúng lô hàng đã xuất.
   - Hỗ trợ **trả một phần hoặc trả toàn bộ hóa đơn**, tự động hoàn số lượng về đúng lô nhập ban đầu và cập nhật lại doanh thu / lợi nhuận thực.
4. **Báo cáo & Đánh giá bán hàng bằng AI (Miễn phí, không cần API key)**:
   - Chấm điểm sức khỏe cửa hàng (0–100), biểu đồ doanh thu & lãi thực theo ngày.
   - Tự động phát hiện **sản phẩm tăng giá nhập ở lô mới**, sản phẩm sinh lời cao nhất, gợi ý số lượng & vốn cần nhập thêm, hàng tồn lâu và tỷ lệ trả hàng.
   - Hỏi đáp nhanh bằng tiếng Việt 1 chạm hoặc gõ câu hỏi tự do.

## Cách kết nối cơ sở dữ liệu Neon PostgreSQL
1. Đăng nhập [Neon Console](https://console.neon.tech) → chọn Project → copy **Connection string** (`postgresql://...`).
2. Tạo file `.env` từ `.env.example` và dán chuỗi kết nối vào:
   ```env
   DATABASE_URL=postgresql://user:password@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   PORT=3001
   ```
3. Khởi chạy ứng dụng — hệ thống sẽ **tự động tạo toàn bộ bảng dữ liệu trên Neon** ở lần chạy đầu tiên (nếu chưa điền `DATABASE_URL`, ứng dụng sẽ chạy chế độ dữ liệu nội bộ để dùng thử ngay).

## Deploy lên Vercel (HTTPS để mở camera điện thoại trực tiếp)
1. Import kho GitHub vào [Vercel](https://vercel.com).
2. Vào **Settings → Environment Variables** → thêm biến:
   - Key: `DATABASE_URL`
   - Value: chuỗi kết nối Neon (`postgresql://...`)
3. Bấm **Deploy** (hoặc **Redeploy** sau khi thêm biến môi trường).

## Chạy ứng dụng trên máy tính
```bash
npm install
npm run dev
```
- Mở trên máy tính: `http://localhost:5173`
- Mở trên điện thoại cùng Wi-Fi: dùng địa chỉ IP LAN hiện trên terminal của Vite (ví dụ `http://192.168.1.x:5173`). *(Lưu ý: để mở camera trực tiếp trên trình duyệt điện thoại, nên deploy lên HTTPS như Vercel/Render hoặc dùng nút "Quét từ ảnh" khi chạy LAN HTTP).*
