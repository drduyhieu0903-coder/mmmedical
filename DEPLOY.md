# Hướng dẫn Deploy Web MMCR (Digital Patient Twin)

Ứng dụng chạy hoàn toàn trên **Node.js thuần (>= 18)** kết hợp **Python 3** (giải nén ZIP), không phụ thuộc `node_modules` nặng, sẵn sàng đưa lên Render, Railway, Fly.io hoặc VPS Docker riêng có HTTPS.

---

## 1. Tài khoản đăng nhập & Bảo mật mặc định
Khi server khởi động lần đầu và chưa có `users.json` trong `MMCR_DATA_DIR`, hệ thống tự tạo 4 tài khoản được băm bằng `scrypt`:

| Username | Vai trò (RBAC) | Mật khẩu mặc định (local) | Quyền hạn |
|---|---|---|---|
| `admin` | `Admin` | `Mmcr@2026` | Toàn quyền + tạo/cập nhật tài khoản nhân sự |
| `doctor` | `Clinician` | `Clinic@2026` | Tạo ca bệnh, sửa hồ sơ, upload 3D/ZIP, chia sẻ QR |
| `researcher` | `Researcher` | `Research@2026` | Quản lý & chỉnh sửa dữ liệu nghiên cứu, export manifest |
| `viewer` | `Viewer` | `Viewer@2026` | Chỉ xem (khóa toàn bộ thao tác chỉnh sửa / xóa / upload) |

> **Quan trọng khi đưa lên Web thật:**
> 1. Sao chép `.env.example` thành `.env` và đổi `MMCR_AUTH_SECRET` + các biến `MMCR_*_PASSWORD`.
> 2. Đặt `MMCR_HIDE_DEMO_HINTS=1` để ẩn các nút đăng nhập mẫu nhanh ở màn hình Đăng nhập.
> 3. Sau khi đăng nhập `admin`, bấm vào thẻ hồ sơ góc trên bên phải để đổi mật khẩu hoặc tạo tài khoản cho từng bác sĩ.

---

## 2. Deploy 1-Click lên Render (Docker Blueprint)
1. Đẩy thư mục `multimodal-medical-case-record` lên GitHub/GitLab.
2. Trên **Render Dashboard** → **New +** → **Blueprint** → chọn repo (file `render.yaml` đã cấu hình sẵn Docker, health check `/api/health`, `MMCR_AUTH_SECRET` tự sinh và ổ đĩa bền vững `/var/data/mmcr`).
3. Nhập `MMCR_ADMIN_PASSWORD` và `PUBLIC_BASE_URL` (ví dụ `https://mmcr-clinic.onrender.com`).

---

## 3. Deploy lên VPS riêng bằng Docker Compose + Reverse Proxy HTTPS
```bash
cp .env.example .env
# Chỉnh sửa mật khẩu & PUBLIC_BASE_URL trong .env
docker compose up -d --build
```
- Kiểm tra trạng thái: `curl http://127.0.0.1:8123/api/health` → `{"status":"ok",...}`.
- Trỏ Nginx / Caddy / Cloudflare Proxy tới `127.0.0.1:8123` với SSL/TLS (`X-Forwarded-Proto: https`) để cookie phiên `HttpOnly; Secure` và chia sẻ QR hoạt động tự động.
- Nên cấu hình `client_max_body_size 300M;` trong Nginx nếu bác sĩ upload bundle `.ZIP` / CBCT lớn (server hỗ trợ tới `250 MB`).
