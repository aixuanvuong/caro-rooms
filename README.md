# Cờ Caro — hệ phòng nhiều người

Host công khai: **https://caro.xv-ai.ggff.net** (máy cloud susu-02, cổng 18084,
tunnel `susu02-mcp`, DNS CNAME `caro` trỏ tunnel susu-02).

## Luồng chơi (đã chốt với anh Vương)

- **Trang chủ (`/`): TRẮNG hoàn toàn (từ 08/12/2026).** Khách mở trang chủ
  không thấy gì hết — không danh sách phòng, không form tạo phòng, không
  link admin. Chỉ admin truy cập được `/admin` (cần mật khẩu), người chơi
  vào thẳng phòng bằng link `/room/<id>` do admin gửi. (Lưu ý: ảnh chụp
  màn hình cũ vẫn hiện danh sách phòng là do trình duyệt cache bản cũ —
  tải lại trang / xóa cache là thấy trang trắng.)
- **Admin tạo phòng:** vào `/admin`, đăng nhập, bấm **Tạo phòng mới** — mỗi lần
  1 phòng với ID ngẫu nhiên 6 ký tự, kèm link đầy đủ
  `https://caro.xv-ai.ggff.net/room/<id>` để copy gửi cho 1 người.
  Có thể ghi chú "gửi cho ai" (chỉ admin thấy) và đặt **tên AI cho phòng**
  (ô "Tên AI", để trống là SUSU, tối đa 30 ký tự). Tên AI lưu theo từng
  phòng, hiện trong phòng thay cho SUSU và trong danh sách phòng admin.
- **Người được chia sẻ:** mở link phòng là vào thẳng phòng đó, nhập tên 1 lần
  để hiển thị trong phòng, rồi đấu với AI của phòng (mặc định SUSU, admin có
  thể đặt tên khác cho từng phòng). Không cần tự tạo phòng.
- **Tạo phòng mới — chỉ admin:** từ 08/12/2026, `POST /api/rooms` (tự tạo
  phòng) đã tắt, trả `403 admin_only`. Phòng mới chỉ admin tạo trong `/admin`.
- **Admin xóa phòng:** trong `/admin`, mỗi phòng có nút **🗑 Xóa phòng**,
  đầu danh sách có nút **🗑 Xóa tất cả các phòng**. Cả hai đều xác nhận
  2 lần (bấm lần 1 hiện "Chắc chắn xóa?", bấm lần 2 mới xóa). Phòng đã xóa
  thì không vào được nữa — người giữ link cũ mở ra sẽ thấy "phòng đã bị
  xóa", mọi API của phòng đó trả 404.
- **Admin xem:** danh sách phòng hiện rõ ID + link + tên người chơi (nếu đã
  vào) + trạng thái (chưa có người / đang chơi / đã xong) + tỉ số + chat cuối.
  Bấm vào 1 phòng xem bàn cờ live (poll 3s), lịch sử nước đi, chat với người
  chơi đó.
- **Chat riêng từng phòng:** dưới bàn cờ (người chơi) và trong chi tiết phòng
  (admin). Tiêu đề chat bên người chơi là "Chat với nhau 💬". Tin admin gửi
  hiện tên AI của phòng đó (vd phòng đặt AI "Bé Na" thì tin admin hiện
  "Bé Na", phòng cũ mặc định SUSU) — cả tin mới lẫn tin cũ đã lưu, vì tên
  được tính lại theo tên AI hiện tại mỗi lần trả chat về.
- **Gửi ảnh/video trong chat (từ 08/12/2026):** cả người chơi lẫn admin đều
  có nút 📎 trong ô chat để gửi ảnh (jpg/png/webp/gif, tối đa 3MB) hoặc
  video (mp4/webm, tối đa 15MB). File quá lớn hoặc sai loại thì báo lỗi rõ
  ràng. File lưu trên disk máy chủ (`uploads/<mã phòng>/`), `data.json`
  chỉ giữ metadata; xóa phòng thì file media của phòng đó cũng mất theo.
  **Chống tải về ở mức thông thường:** video có `controlsList="nodownload"`
  + không cho picture-in-picture, ảnh/video không có nút hay link tải,
  không có thuộc tính `download`, chặn chuột phải / nhấn giữ lâu và kéo-thả
  trong khung chat, chặn Ctrl/Cmd+S khi đang ở trong khung chat, media phục
  vụ qua `/api/media/:id` (không lộ đường dẫn file thật, phòng đã xóa thì
  404). **Giới hạn trung thực: không chặn tuyệt đối 100% được** — trình
  duyệt vẫn mở được video bằng đường link trực tiếp nếu ai đó xem source,
  và người dùng vẫn chụp màn hình được; web không có cách nào chặn chụp màn
  hình (đã giải thích với anh Vương, anh chốt bỏ phần chống chụp hình).

## Luật chơi

Bàn 15×15, 5 quân thắng. Người chơi cầm X đi trước, AI cầm O, độ khó KHÓ
(chặn gắt — tái dùng nguyên engine của game caro cũ, chạy ở server).
Tên AI mặc định là SUSU; admin có thể đặt tên khác cho từng phòng lúc tạo.

## AI "suy nghĩ" như người (từ 08/12/2026)

Sau khi người chơi đánh X, AI không đi O ngay mà chờ im lặng một lúc
rồi mới đi — giống người đang suy nghĩ. Độ trễ do server giữ (nước X lưu
ngay, nước O chỉ lưu sau khi hết độ trễ) nên người chơi và admin xem live
đều thấy cùng 1 nhịp, mỗi phòng chờ độc lập, không khóa cả server:
- Nước hiển nhiên (thắng ngay / chặn ngay 1 ô duy nhất): nhanh 0,7–1,1 giây.
- Thường: ngẫu nhiên 1,5–3,5 giây.
- Thỉnh thoảng (khoảng 20%): chậm 3,0–4,2 giây.

**Không hiện bất kỳ dấu hiệu đang suy nghĩ nào trên màn hình** — không có
chữ "đang suy nghĩ…", không đổi trạng thái, không đổi màu quân. Màn hình
chỉ im lặng chờ rồi quân O xuất hiện. Trong lúc chờ, bàn cờ khóa tạm thời
(đánh chồng nước sẽ bị từ chối `ai_thinking`), nút Ván mới cũng
khóa tới khi AI đi xong. Lưu ý: nếu server khởi động lại đúng lúc AI đang
chờ thì nước X vẫn còn, AI sẽ đi nốt sau khi server lên lại.

## Nút "Ván mới" — chỉ khi ván đã xong (từ 08/12/2026)

Nút "Ván mới" CHỈ có tác dụng khi ván đang đánh đã xong (có người thắng
hoặc hòa). Ván đang đánh dở thì nút mờ/khóa, bấm vào không làm gì.
Server cũng khóa endpoint `POST /api/rooms/:code/new`: ván chưa xong
(kể cả đang chờ AI đi) thì trả `409 game_not_finished` (đang chờ AI thì
`409 ai_thinking`), không reset bàn cờ; chỉ khi ván đã xong mới reset bàn
và giữ nguyên tỉ số. Nhờ vậy không còn đường tạo ván mới lén qua API trực
tiếp khi đang đánh dở.

## Mật khẩu admin — lần đầu

Lần đầu vào `/admin` chưa có mật khẩu thì trang sẽ cho **đặt mật khẩu mới**
(từ 6 ký tự). Mật khẩu chỉ lưu dạng băm scrypt + salt ngẫu nhiên trong
`data.json` trên máy chủ, không hardcode, không gửi qua chat.
Các lần sau đăng nhập bằng mật khẩu đó (cookie httpOnly, hạn 7 ngày).
Đổi mật khẩu trong trang admin sau khi đăng nhập. Quên mật khẩu thì xóa
mục `admin` trong `data.json` trên susu-02 (`/opt/caro-rooms/data.json`)
rồi vào `/admin` đặt lại.

## Chạy

```sh
PORT=18084 CARO_DATA=/opt/caro-rooms/data.json node server.js
```

Chỉ dùng module có sẵn của Node.js, không cần `npm install`.
Trên susu-02, service systemd `caro-rooms` chạy server (`Restart=always`).

## Deploy lên susu-02

```sh
# Trên máy susu-02 (qua MCP mcp2, script ~/workspace/mcp-server/mcp02_sh.sh):
cd /opt/caro-rooms && git pull && systemctl restart caro-rooms
systemctl status caro-rooms --no-pager | head -5
curl -s http://127.0.0.1:18084/api/health
```

Code đẩy lên GitHub `aixuanvuong/caro-rooms` (nhánh main) bằng Git Database
API (token qua connector, không push bằng git CLI vì token không đọc được).

## Deploy cũ (không dùng nữa)

- Nodaroo (cổng 8080, tunnel `nodaroo-mcp`): máy đóng 30/12/2026, tunnel đã
  sập từ 07/12/2026. Script `deploy.py` / `watch-deploy.sh` chỉ còn để tham
  khảo — đừng chạy lại, watcher Nodaroo nên dừng để khỏi deploy nhầm.
- Render Free: bản tạm 07/12/2026, dừng vì Render bắt thêm thẻ dù chọn gói
  Free; không có service nào được tạo.

`data.json` và các script deploy Nodaroo (`deploy.py`, `watch-deploy.sh`,
`start-caro.sh`) không đẩy lên repo (xem `.gitignore`).

## API (tóm tắt)

- `GET /api/rooms` — CHỈ ADMIN (từ 08/12/2026, chưa đăng nhập → 401).
  Trang chủ đã trắng nên không còn danh sách phòng công khai.
- `POST /api/rooms {name}` — ĐÃ TẮT (08/12/2026), trả `403 admin_only`;
  phòng mới chỉ admin tạo
- `POST /api/admin/rooms {note, aiName}` — admin tạo phòng (cần đăng nhập;
  aiName không bắt buộc, để trống/vắng thì lấy SUSU, tối đa 30 ký tự)
- `POST /api/admin/rooms/:code/delete` — admin xóa 1 phòng + chat của nó
  (cần đăng nhập; phòng không tồn tại → 404). Đây là đường chính từ
  08/12/2026: DELETE qua tunnel Cloudflare bị chậm (đo từ ngoài: DELETE
  17s rồi timeout 30s, trong khi trên máy chủ chỉ 0,001s; thậm chí POST
  đo cùng lúc cũng timeout — đường ngoài chập chờn với DELETE), còn POST
  là cách mọi thao tác ghi khác của app vẫn dùng.
- `POST /api/admin/rooms/delete-all` — admin xóa TẤT CẢ các phòng
  (cần đăng nhập; giao diện xác nhận 2 lần)
- `DELETE /api/admin/rooms/:code` và `DELETE /api/admin/rooms` — giữ lại
  làm dự phòng, cùng logic với 2 endpoint POST trên.
- `GET /api/rooms/:code` — trạng thái phòng
- `POST /api/rooms/:code/join {name}` — nhập tên 1 lần
- `POST /api/rooms/:code/move {r,c}` — đánh 1 nước (server trả cả nước O của SUSU sau độ trễ "suy nghĩ" im lặng, xem mục trên; đánh chồng trong lúc AI đang chờ → 409 `ai_thinking`, Ván mới lúc đó cũng 409 `ai_thinking`)
- `POST /api/rooms/:code/new` — ván mới (giữ tỉ số; CHỈ khi ván đã xong — có người thắng/hòa — ván chưa xong → 409 `game_not_finished`, đang chờ AI → 409 `ai_thinking`)
- `POST /api/rooms/:code/undo` — ĐÃ BỎ từ 08/12/2026 theo yêu cầu của anh Vương, luôn trả 410 `undo_removed` (không còn tính năng đi lại)
- `GET|POST /api/rooms/:code/chat` — chat theo phòng
- `POST /api/rooms/:code/chat/media` — gửi ảnh/video vào chat (multipart:
  trường `sender` = player/admin + file `file`; ảnh tối đa 3MB, video tối
  đa 15MB; chỉ nhận jpg/png/webp/gif/mp4/webm và phải khớp magic bytes;
  file quá lớn → 413, sai loại → 415)
- `GET /api/media/:id` — xem ảnh/video trong chat (inline, hỗ trợ Range
  để tua video; phòng đã xóa → 404)
- `GET /api/admin/rooms` — danh sách phòng (cần đăng nhập)
- `POST /api/admin/setup|login|logout|change-password` — mật khẩu admin

## File dữ liệu

`data.json` (cùng thư mục deploy): phòng, chat, mật khẩu admin (hash),
phiên đăng nhập. Ghi kiểu atomic (tmp + rename). Restart server vẫn còn.
