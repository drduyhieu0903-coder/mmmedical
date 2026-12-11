# MMCR — Multimodal Digital Patient Record (Digital Patient Twin)

Hệ thống quản lý hồ sơ nha khoa đa phương thức (**3D Facial Scan**, **Intraoral Scan IOS**, **CBCT STL & DICOM MPR**, hình ảnh lâm sàng 8 góc chuẩn, video động và báo cáo PDF) trên nền tảng Web 3D thời gian thực, hỗ trợ đầy đủ **Máy tính (Desktop)** và **iPad / Mobile PWA**.

> *Lưu ý: Dữ liệu minh họa tích hợp sẵn là dữ liệu giả lập/khử định danh (`SYNTHETIC / DE-IDENTIFIED DEMO`), phục vụ đào tạo, nghiên cứu và hội chẩn.*

---

## Tính năng chính

- **Phiên bản Máy tính (`/`, `index.html`)**:
  - **Patient Dashboard**: Xem mô hình 3D tương tác (Xoay, Pan, Zoom, Đo điểm-điểm, Cắt lát Slice X/Y/Z, Chế độ Thực tế / Thạch cao / X-Ray / Lưới, Chồng hình Superimpose), hồ sơ bệnh án, Timeline các mốc khám, Video động, mã QR chia sẻ ca bệnh.
  - **Cohort Overview & Patient / Data Studio**: Quản lý nhiều bệnh nhân, theo dõi độ phủ 16 hạng mục dữ liệu, chỉnh sửa metadata hàng loạt, nhập hồ sơ hàng loạt từ thư mục chuẩn hoặc file `.ZIP` (tự nhận diện Scaniverse `.OBJ+.MTL+.JPG` và `mmcr_manifest.json`).
  - **3D Studio Đa chiều**: Hiển thị đồng thời **3D Facial Scan + IOS + CBCT STL** cạnh nhau (đồng bộ xoay, tô màu giải phẫu xương vỏ/hốc kẽ CBCT, giữ nguyên màu gốc tăng bão hòa IOS, chế độ Fullscreen toàn màn hình).
- **Phiên bản iPad & Mobile PWA (`/ipad`, `/mobile`)**:
  - Giao diện cảm ứng khóa khung `100dvh`, bố cục **1 Model / 2 Song song / 3 Đa chiều**, Split-View hồ sơ bệnh nhân, kéo lát cắt CBCT MPR bằng ngón tay, chụp ảnh trực tiếp từ camera sau iPad/iPhone, cài lên màn hình chính iPad (*Add to Home Screen*).
  - **Chuyển qua lại 1 chạm** (`🖥 Máy tính | 📱 iPad`) trên thanh topbar của cả 2 phiên bản, kèm mã QR mở nhanh qua Wi-Fi LAN hoặc Internet.
- **Bảo mật & Chế độ Sáng/Tối**:
  - **Dark Mode** (phòng đọc phim) & **Clinical Light Mode** (phòng khám sáng).
  - Xác thực **HMAC-SHA256 Session (`HttpOnly` cookie + Bearer)**, mật khẩu băm `scrypt`, phân quyền **RBAC** (`Admin`, `Clinician`, `Researcher`, `Viewer`), Audit Log và chống brute-force.

---

## Chạy nhanh trên máy cá nhân (Local)

Yêu cầu: **Node.js >= 18** và **Python 3** (tùy chọn cho giải nén `.ZIP`). Không cần `npm install`.

```bash
npm start
# hoặc
node server.js
```

Truy cập:
- Máy tính: `http://localhost:8123`
- iPad / Mobile cùng Wi-Fi: `http://<LAN-IP>:8123/ipad` (hoặc bấm nút **QR** trên thanh công cụ).

---

## Deploy lên Web / Cloud

Xem hướng dẫn chi tiết tại [DEPLOY.md](./DEPLOY.md):
- **Docker Compose**: `cp .env.example .env && docker compose up -d --build`
- **Render Blueprint 1-Click**: dùng sẵn tệp [`render.yaml`](./render.yaml) và [`Dockerfile`](./Dockerfile).
- Health check endpoint: `GET /api/health`
