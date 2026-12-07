# Cờ Caro — hệ phòng nhiều người

Host công khai: **https://caro.xv-ai.ggff.net** (máy Nodaroo, cổng 8080,
tunnel `nodaroo-mcp`, DNS CNAME `caro` đã thêm).

## Luồng chơi (đã chốt với anh Vương)

- **Admin tạo phòng:** vào `/admin`, đăng nhập, bấm **Tạo phòng mới** — mỗi lần
  1 phòng với ID ngẫu nhiên 6 ký tự, kèm link đầy đủ
  `https://caro.xv-ai.ggff.net/room/<id>` để copy gửi cho 1 người.
  Có thể ghi chú "gửi cho ai" (chỉ admin thấy).
- **Trang chủ khách (`/`):** chỉ hiển thị danh sách các phòng (mã phòng, tên
  người chơi, trạng thái, số nước, nút "Vào phòng chơi"). Phòng đang chơi lên
  trước, phòng chưa có người tiếp theo, phòng đã xong xuống dưới. Không có
  phần tạo phòng mới, không hiển thị phần admin trên trang chủ.
- **Người được chia sẻ:** mở link phòng là vào thẳng phòng đó, nhập tên 1 lần
  để hiển thị trong phòng, rồi đấu với SUSU. Không cần tự tạo phòng.
- **Tạo phòng mới — chỉ admin:** từ 08/12/2026, `POST /api/rooms` (tự tạo
  phòng) đã tắt, trả `403 admin_only`. Phòng mới chỉ admin tạo trong `/admin`.
- **Admin xem:** danh sách phòng hiện rõ ID + link + tên người chơi (nếu đã
  vào) + trạng thái (chưa có người / đang chơi / đã xong) + tỉ số + chat cuối.
  Bấm vào 1 phòng xem bàn cờ live (poll 3s), lịch sử nước đi, chat với người
  chơi đó.
- **Chat riêng từng phòng:** dưới bàn cờ (người chơi) và trong chi tiết phòng
  (admin). Admin nhắn với tư cách "Anh Vương (admin)".

## Luật chơi

Bàn 15×15, 5 quân thắng. Người chơi cầm X đi trước, SUSU cầm O, độ khó KHÓ
(chặn gắt — tái dùng nguyên engine của game caro cũ, chạy ở server).

## Mật khẩu admin — lần đầu

Lần đầu vào `/admin` chưa có mật khẩu thì trang sẽ cho **đặt mật khẩu mới**
(từ 6 ký tự). Mật khẩu chỉ lưu dạng băm scrypt + salt ngẫu nhiên trong
`data.json` trên máy chủ, không hardcode, không gửi qua chat.
Các lần sau đăng nhập bằng mật khẩu đó (cookie httpOnly, hạn 7 ngày).
Đổi mật khẩu trong trang admin sau khi đăng nhập. Quên mật khẩu thì xóa
mục `admin` trong `data.json` trên Nodaroo rồi vào `/admin` đặt lại.

## Chạy

```sh
PORT=8080 CARO_DATA=/home/container/caro/data.json node server.js
```

Chỉ dùng module có sẵn của Node.js, không cần `npm install`.
Trên Nodaroo, `start-caro.sh` là supervisor: tự khởi động lại server nếu chết,
tự chạy lại sau khi container restart (hook trong `/run.sh` đã gắn từ 07/12).

## Deploy

```sh
# Trên máy nhà xv (khi tunnel nodaroo-mcp đang sống):
/home/xv/nodaroo-venv/bin/python /home/xv/caro-rooms/deploy.py
# Hoặc để tự canh tunnel rồi deploy khi nó sống lại:
setsid nohup /home/xv/caro-rooms/watch-deploy.sh >> /home/xv/caro-rooms/watch.log 2>&1 &
```

`deploy.py` tự kiểm tra Node trên Nodaroo, thiếu thì tải Node v22 linux-x64
về `/home/container/node`, đưa code lên, khởi động lại supervisor, kiểm tra
health local + kiểm tra thật từ ngoài qua `https://caro.xv-ai.ggff.net/`.

## Deploy tạm trên Render Free (từ 07/12/2026)

Vì Nodaroo đóng 30/12/2026 và tunnel đã sập, bản tạm chạy trên Render Free:
repo GitHub `aixuanvuong/caro-rooms`, service `caro-rooms` (plan free,
`render.yaml`, `package.json` → `node server.js`, nghe `process.env.PORT`).

**Hạn chế của bản tạm (đã báo anh Vương):**
- Render Free ngủ sau 15 phút không có traffic, lần vào đầu tiên phải chờ
  ~1 phút để service dậy.
- Render Free không có persistent disk: `data.json` (phòng, chat, mật khẩu
  admin) chỉ tồn tại trong đời sống của instance, **mất khi service
  restart/redeploy**. Muốn giữ dữ liệu lâu dài phải chuyển sang host có disk
  bền (vd Oracle Always Free) hoặc database ngoài — chưa làm trong bản này.

`data.json` và các script deploy Nodaroo (`deploy.py`, `watch-deploy.sh`,
`start-caro.sh`) không đẩy lên repo (xem `.gitignore`).

## API (tóm tắt)

- `GET /api/rooms` — danh sách phòng công khai cho trang chủ khách (chỉ mã
  phòng, tên người chơi, trạng thái, số nước, tỉ số, thời gian; không có chat
  hay ghi chú admin)
- `POST /api/rooms {name}` — ĐÃ TẮT (08/12/2026), trả `403 admin_only`;
  phòng mới chỉ admin tạo
- `POST /api/admin/rooms {note}` — admin tạo phòng (cần đăng nhập)
- `GET /api/rooms/:code` — trạng thái phòng
- `POST /api/rooms/:code/join {name}` — nhập tên 1 lần
- `POST /api/rooms/:code/move {r,c}` — đánh 1 nước (server trả cả nước O của SUSU)
- `POST /api/rooms/:code/new` — ván mới (giữ tỉ số)
- `POST /api/rooms/:code/undo` — đi lại 1 cặp nước
- `GET|POST /api/rooms/:code/chat` — chat theo phòng
- `GET /api/admin/rooms` — danh sách phòng (cần đăng nhập)
- `POST /api/admin/setup|login|logout|change-password` — mật khẩu admin

## File dữ liệu

`data.json` (cùng thư mục deploy): phòng, chat, mật khẩu admin (hash),
phiên đăng nhập. Ghi kiểu atomic (tmp + rename). Restart server vẫn còn.
