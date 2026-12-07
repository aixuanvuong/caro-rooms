'use strict';
/* Cờ Caro nhiều phòng — server Node.js, chỉ dùng module có sẵn (không npm).
 * Mỗi phòng: 1 người chơi đấu với AI (chạy ở server, tái dùng engine
 * của game caro cũ; tên AI mặc định là SUSU, admin có thể đặt tên khác
 * cho từng phòng lúc tạo phòng). Admin tạo phòng, chia link /room/<code>
 * cho từng người. Trạng thái lưu ở data.json (file JSON) để restart
 * server vẫn còn phòng/chat.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const engine = require('./engine');

const N = 15;
const PORT = parseInt(process.env.PORT || '8080', 10);
const DATA_PATH = process.env.CARO_DATA || path.join(__dirname, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
/* File media trong chat: lưu trên disk (không nhét vào data.json để khỏi
 * phình file), chỉ lưu metadata (id, phòng, loại, dung lượng) vào data.json.
 * Ảnh tối đa 3MB, video tối đa 15MB. */
const UPLOADS_DIR = process.env.CARO_UPLOADS || path.join(__dirname, 'uploads');
const MEDIA_LIMITS = { image: 3 * 1024 * 1024, video: 15 * 1024 * 1024 };
/* Loại file cho phép + kiểm tra "magic bytes" ở đầu file để khỏi bị lừa
 * bằng đuôi file / Content-Type giả (vd file .exe đổi tên thành .jpg). */
const MEDIA_TYPES = {
  'image/jpeg': { ext: 'jpg', kind: 'image', magic: b => b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  'image/png': { ext: 'png', kind: 'image', magic: b => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 },
  'image/webp': { ext: 'webp', kind: 'image', magic: b => b.length >= 12 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP' },
  'image/gif': { ext: 'gif', kind: 'image', magic: b => b.length >= 6 && b.slice(0, 6).toString('latin1').indexOf('GIF8') === 0 },
  'video/mp4': { ext: 'mp4', kind: 'video', magic: b => b.length >= 8 && b.slice(4, 8).toString('latin1') === 'ftyp' },
  'video/webm': { ext: 'webm', kind: 'video', magic: b => b.length >= 4 && b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3 },
};
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // không 0/O/1/l cho dễ đọc
const SESSION_DAYS = 7;

/* ---------------- dữ liệu ---------------- */
function emptyData() {
  return { admin: null, rooms: {}, chats: {}, sessions: [], media: {} };
}
let data = emptyData();
function loadData() {
  try {
    if (fs.existsSync(DATA_PATH)) {
      data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
      if (!data || typeof data !== 'object') throw new Error('bad data');
      data.admin = data.admin || null;
      data.rooms = data.rooms || {};
      data.chats = data.chats || {};
      data.sessions = Array.isArray(data.sessions) ? data.sessions : [];
      data.media = data.media || {}; // id -> {code, filename, mime, size, ts}
    }
  } catch (e) {
    try { fs.renameSync(DATA_PATH, DATA_PATH + '.bak-' + Date.now()); } catch (_) {}
    console.error('[caro] data.json hỏng, bắt đầu mới:', e.message);
    data = emptyData();
  }
}
function saveData() {
  const tmp = DATA_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, DATA_PATH);
}
loadData();

/* ---------------- tiện ích ---------------- */
function now() { return Date.now(); }
function newCode() {
  let code;
  do {
    code = '';
    const b = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  } while (data.rooms[code]);
  return code;
}
function cleanName(s) {
  if (typeof s !== 'string') return '';
  return s.trim().replace(/\s+/g, ' ').slice(0, 30);
}
/* Tên AI của phòng: admin đặt lúc tạo phòng, tối đa 30 ký tự,
 * để trống thì mặc định là SUSU. Phòng cũ chưa có trường này → SUSU. */
function cleanAiName(s) {
  if (typeof s !== 'string') return 'SUSU';
  const n = s.trim().replace(/\s+/g, ' ').slice(0, 30);
  return n || 'SUSU';
}
function inB(r, c) { return r >= 0 && r < N && c >= 0 && c < N; }

/* Thắng: 5 quân liên tiếp qua ô (r,c). Trả mảng index ô thắng hoặc null. */
function winningLineFrom(board, r, c, player) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dr, dc] of dirs) {
    const line = [[r, c]];
    let rr = r + dr, cc = c + dc;
    while (inB(rr, cc) && board[rr * N + cc] === player) { line.push([rr, cc]); rr += dr; cc += dc; }
    rr = r - dr; cc = c - dc;
    while (inB(rr, cc) && board[rr * N + cc] === player) { line.push([rr, cc]); rr -= dr; cc -= dc; }
    if (line.length >= 5) return line.map(([x, y]) => x * N + y);
  }
  return null;
}

/* Trạng thái phòng cho admin: empty = chưa có người, playing = đang chơi, done = xong */
function roomState(room) {
  if (room.winner) return 'done';
  if (room.moves.length >= N * N) return 'done';
  if (room.playerName || room.moves.length > 0) return 'playing';
  return 'empty';
}

function newRoom({ createdBy, playerName, note, aiName }) {
  const code = newCode();
  const t = now();
  const room = {
    code, note: (note || '').slice(0, 60), createdBy,
    aiName: cleanAiName(aiName),
    playerName: playerName || null, createdAt: t, updatedAt: t,
    board: Array(N * N).fill(0), moves: [], winner: null, winLine: [],
    scores: { you: 0, susu: 0, draw: 0 }, lastMove: null,
  };
  data.rooms[code] = room;
  data.chats[code] = [];
  return room;
}

function publicRoom(room) {
  return {
    code: room.code, createdBy: room.createdBy, playerName: room.playerName,
    aiName: room.aiName || 'SUSU',
    board: room.board, moves: room.moves, winner: room.winner,
    winLine: room.winLine, scores: room.scores, lastMove: room.lastMove,
    state: roomState(room), updatedAt: room.updatedAt,
  };
}

/* Tin chat trả về cho client: tin admin hiện tên AI của phòng (vd "Bé Na",
 * phòng cũ chưa đặt tên thì mặc định SUSU), tin người chơi hiện tên người
 * chơi. Tính lại lúc trả về nên tin cũ đã lưu với tên "Anh Vương (admin)"
 * cũng tự hiện đúng tên AI hiện tại của phòng. */
function chatMessages(room) {
  const ai = room.aiName || 'SUSU';
  return (data.chats[room.code] || []).slice(-100).map(m => publicMessage(room, m));
}

/* 1 tin chat trả về cho client — tin media kèm mediaId/mime/size để client
 * hiện ảnh/video qua /api/media/:id; tin chữ thì type='text'. */
function publicMessage(room, m) {
  return {
    id: m.id, sender: m.sender,
    name: m.sender === 'admin' ? (room.aiName || 'SUSU') : (m.name || room.playerName),
    text: m.text || '', ts: m.ts,
    type: m.type || 'text',
    mediaId: m.mediaId || null, mime: m.mime || null, size: m.size || 0,
  };
}

/* Thêm 1 tin vào chat của phòng, giữ tối đa 200 tin. Tin media nào bị
 * cắt khỏi khung chat thì xóa luôn file + metadata của nó để khỏi rác. */
function appendChat(code, msg) {
  data.chats[code] = data.chats[code] || [];
  data.chats[code].push(msg);
  while (data.chats[code].length > 200) {
    const old = data.chats[code].shift();
    if (old && old.mediaId) deleteMedia(old.mediaId);
  }
}
function deleteMedia(mediaId) {
  const meta = data.media && data.media[mediaId];
  if (meta) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, meta.code, meta.filename)); } catch (_) {}
    delete data.media[mediaId];
  }
}

/* Xóa phòng (dùng chung cho cả DELETE cũ và POST mới — POST là đường chính
 * từ 08/12/2026 vì DELETE qua tunnel Cloudflare bị chậm/timeout, xem README). */
function deleteRoom(code) {
  if (!data.rooms[code]) return false;
  delete data.rooms[code];
  delete data.chats[code];
  // Xóa cả file media + metadata của phòng (ảnh/video trong chat cũng mất
  // theo phòng, link /api/media/:id của phòng đã xóa sẽ 404).
  if (data.media) {
    for (const id of Object.keys(data.media)) {
      if (data.media[id].code === code) deleteMedia(id);
    }
  }
  try { fs.rmSync(path.join(UPLOADS_DIR, code), { recursive: true, force: true }); } catch (_) {}
  saveData();
  return true;
}
function deleteAllRooms() {
  const n = Object.keys(data.rooms).length;
  data.rooms = {};
  data.chats = {};
  data.media = {};
  try { fs.rmSync(UPLOADS_DIR, { recursive: true, force: true }); } catch (_) {}
  saveData();
  return n;
}

/* Danh sách phòng cho admin (kèm ghi chú + tin chat cuối). */
function adminRoomsList() {
  return Object.values(data.rooms)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(r => {
      const chat = data.chats[r.code] || [];
      const last = chat[chat.length - 1];
      return {
        code: r.code, note: r.note, createdBy: r.createdBy, playerName: r.playerName,
        aiName: r.aiName || 'SUSU',
        state: roomState(r), winner: r.winner, scores: r.scores,
        movesCount: r.moves.length, createdAt: r.createdAt, updatedAt: r.updatedAt,
        lastChatAt: last ? last.ts : null,
        lastChatText: last ? (last.type === 'image' ? '📷 Đã gửi ảnh' : last.type === 'video' ? '🎬 Đã gửi video' : (last.text || '').slice(0, 80)) : null,
        lastChatSender: last ? last.sender : null,
      };
    });
}

/* AI: nạp lại toàn bộ nước của phòng vào engine rồi cho engine chọn nước. */
function computeAiMove(room) {
  engine.resetEngine();
  for (const m of room.moves) {
    engine.placeStone(m.r * N + m.c, m.player === 1 ? engine.HUMAN : engine.AI);
  }
  const cell = engine.chooseAiMove();
  return { r: Math.floor(cell / N), c: cell % N };
}

/* Phòng đang chờ AI đi (chỉ trong bộ nhớ, không lưu file — restart thì
 * mất cờ chờ, xem đoạn khởi động lại ở cuối file). */
const aiPending = new Set();
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/* AI có nước hiển nhiên không (thắng ngay / phải chặn đúng 1 ô)?
 * Kiểm tra rẻ bằng engine, không chạy tìm kiếm sâu — soi đúng 2 nhánh
 * đầu của chooseAiMove (thắng ngay rồi chặn 1 mối đe dọa). */
function aiHasObviousMove(room) {
  engine.resetEngine();
  for (const m of room.moves) {
    engine.placeStone(m.r * N + m.c, m.player === 1 ? engine.HUMAN : engine.AI);
  }
  const pool = engine.candidates(engine.AI, 40, 0);
  for (const cell of pool) {
    if (engine.lineLengthIf(cell, engine.AI) >= 5) return true;
  }
  let threats = 0;
  for (const cell of pool) {
    if (engine.lineLengthIf(cell, engine.HUMAN) >= 5 && ++threats > 1) return false;
  }
  return threats === 1;
}

/* Độ trễ "suy nghĩ" của AI, giống người: nước hiển nhiên (thắng ngay /
 * chặn ngay) thì nhanh 0,7–1,1 giây; thường 1,5–3,5 giây; thỉnh thoảng
 * chậm 3,0–4,2 giây. Chỉ chờ im lặng — KHÔNG hiện chữ "đang suy nghĩ…"
 * hay bất kỳ dấu hiệu đang suy nghĩ nào trên màn hình (theo ý anh Vương
 * 08/12/2026: bỏ hiển thị suy nghĩ, chỉ giữ độ trễ). */
function aiThinkDelayMs(obvious) {
  if (obvious) return 700 + Math.random() * 400;
  if (Math.random() < 0.2) return 3000 + Math.random() * 1200;
  return 1500 + Math.random() * 2000;
}

/* Chờ một lúc như người đang suy nghĩ rồi cho AI đi 1 nước O trong phòng
 * code. Mỗi phòng chờ độc lập (setTimeout riêng, không khóa server).
 * Dùng chung cho nước vừa đánh và cho phòng dở dang sau khi server khởi
 * động lại. Trong lúc chờ mà phòng bị xóa / ván mới / đi lại thì bỏ nước. */
async function playAiMove(code) {
  const room = data.rooms[code];
  if (!room || room.winner || !room.playerName) return;
  if (room.moves.length % 2 === 0) return; // không phải lượt AI
  if (aiPending.has(code)) return;
  const delay = aiThinkDelayMs(aiHasObviousMove(room));
  aiPending.add(code);
  try { await sleep(delay); } finally { aiPending.delete(code); }
  const cur = data.rooms[code];
  if (!cur || cur.winner) return;
  const last = cur.moves[cur.moves.length - 1];
  if (!last || last.player !== 1) return; // đã ván mới / đi lại trong lúc chờ
  const ai = computeAiMove(cur);
  applyMove(cur, ai.r, ai.c, 2);
  saveData();
}

function applyMove(room, r, c, player) {
  room.board[r * N + c] = player;
  room.moves.push({ r, c, player });
  room.lastMove = r * N + c;
  room.updatedAt = now();
  const line = winningLineFrom(room.board, r, c, player);
  if (line) {
    room.winner = player === 1 ? 'X' : 'O';
    room.winLine = line;
    if (player === 1) room.scores.you++; else room.scores.susu++;
    return true;
  }
  if (room.moves.length >= N * N) {
    room.winner = 'draw';
    room.scores.draw++;
    return true;
  }
  return false;
}

/* ---------------- mật khẩu admin ---------------- */
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function verifyPassword(password) {
  if (!data.admin) return false;
  const h = hashPassword(password, data.admin.salt);
  const a = Buffer.from(h, 'hex');
  const b = Buffer.from(data.admin.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function newSession() {
  const token = crypto.randomBytes(32).toString('hex');
  data.sessions.push({ token, expiresAt: now() + SESSION_DAYS * 24 * 3600 * 1000 });
  data.sessions = data.sessions.filter(s => s.expiresAt > now());
  saveData();
  return token;
}
function sessionValid(token) {
  if (!token) return false;
  const s = data.sessions.find(x => x.token === token && x.expiresAt > now());
  return !!s;
}
function parseCookies(req) {
  const out = {};
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function adminCookie(token) {
  const secure = process.env.CARO_SECURE_COOKIE === '1' ? '; Secure' : '';
  return `caro_admin=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 3600}${secure}`;
}

/* ---------------- chống spam đơn giản ---------------- */
const hits = new Map(); // key -> [timestamp]
function rateLimit(key, max, windowMs) {
  const t = now();
  const arr = (hits.get(key) || []).filter(x => t - x < windowMs);
  if (arr.length >= max) return false;
  arr.push(t);
  hits.set(key, arr);
  return true;
}
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';
}

/* ---------------- HTTP helpers ---------------- */
function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders || {}));
  res.end(body);
}
function sendFile(res, filePath, type) {
  fs.readFile(filePath, (err, buf) => {
    if (err) { sendJson(res, 404, { error: 'not_found' }); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 64 * 1024) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (_) { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}
/* Đọc body thô (cho upload multipart) — giới hạn 16MB (video tối đa 15MB
 * + phần overhead của form). Trả về Buffer, không parse JSON. */
function readRawBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', c => {
      size += c.length;
      if (size > maxBytes && !done) {
        done = true;
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) resolve(Buffer.concat(chunks)); });
    req.on('error', e => { if (!done) reject(e); });
  });
}
/* Parser multipart/form-data tối thiểu (chỉ dùng Buffer có sẵn, không npm):
 * trả về { fields: {tên: giá trị chuỗi}, files: [{name, filename,
 * contentType, data: Buffer}] }. Chỉ cần đủ cho form gửi chat media
 * (1 file + 1 trường sender); form nào lệch cấu trúc thì báo lỗi. */
function parseMultipart(buf, boundary) {
  const delim = Buffer.from('--' + boundary);
  const fields = {};
  const files = [];
  let pos = 0;
  while (true) {
    const start = buf.indexOf(delim, pos);
    if (start === -1) break;
    let p = start + delim.length;
    if (buf.slice(p, p + 2).toString('latin1') === '--') break; // delimiter cuối
    if (buf.slice(p, p + 2).toString('latin1') === '\r\n') p += 2;
    const headerEnd = buf.indexOf('\r\n\r\n', p);
    if (headerEnd === -1) throw new Error('bad_multipart');
    const headers = buf.slice(p, headerEnd).toString('latin1');
    const bodyStart = headerEnd + 4;
    const next = buf.indexOf(delim, bodyStart);
    if (next === -1) throw new Error('bad_multipart');
    let bodyEnd = next - 2; // trừ \r\n trước delimiter
    if (bodyEnd < bodyStart) bodyEnd = bodyStart;
    const partData = buf.slice(bodyStart, bodyEnd);
    const disp = /name="([^"]*)"(?:;\s*filename="([^"]*)")?/.exec(headers);
    if (!disp) throw new Error('bad_multipart');
    const ct = (/content-type:\s*([^\r\n]+)/i.exec(headers) || [])[1];
    if (disp[2] !== undefined) {
      files.push({ name: disp[1], filename: disp[2], contentType: (ct || '').trim().toLowerCase(), data: partData });
    } else {
      fields[disp[1]] = partData.toString('utf8');
    }
    pos = next;
  }
  return { fields, files };
}
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

/* ---------------- API ---------------- */
async function handleApi(req, res, pathname) {
  const ip = clientIp(req);
  const parts = pathname.split('/').filter(Boolean); // ['api', ...]
  const cookies = parseCookies(req);
  const isAdmin = sessionValid(cookies.caro_admin);

  // GET /api/health
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, rooms: Object.keys(data.rooms).length, time: now() });
  }

  // GET /api/media/:id — phục vụ ảnh/video trong chat.
  // Không để lộ đường dẫn file thật trên disk (client chỉ biết mediaId);
  // phòng đã xóa thì media cũng 404 theo. Trả inline (không attachment)
  // để trình duyệt hiện trực tiếp, không bật hộp tải về. Hỗ trợ Range
  // để video tua được. Chặn tải tuyệt đối là không thể trên web — xem README.
  if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'media' && parts[2]) {
    const meta = (data.media || {})[parts[2]];
    if (!meta || !data.rooms[meta.code]) return sendJson(res, 404, { error: 'media_not_found' });
    const filePath = path.join(UPLOADS_DIR, meta.code, meta.filename);
    if (!filePath.startsWith(UPLOADS_DIR)) return sendJson(res, 403, { error: 'forbidden' });
    let stat;
    try { stat = fs.statSync(filePath); } catch (_) { return sendJson(res, 404, { error: 'media_not_found' }); }
    const base = { 'Content-Type': meta.mime, 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' };
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
        if (!isNaN(start) && !isNaN(end) && start <= end && start < stat.size) {
          res.writeHead(206, Object.assign({}, base, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 }));
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }
    res.writeHead(200, Object.assign({}, base, { 'Content-Length': stat.size }));
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // GET /api/admin/me
  if (req.method === 'GET' && pathname === '/api/admin/me') {
    return sendJson(res, 200, { setupNeeded: !data.admin, loggedIn: isAdmin });
  }

  // POST /api/admin/setup — chỉ khi chưa có mật khẩu
  if (req.method === 'POST' && pathname === '/api/admin/setup') {
    if (data.admin) return sendJson(res, 409, { error: 'already_setup' });
    if (!rateLimit('setup:' + ip, 5, 60000)) return sendJson(res, 429, { error: 'too_fast' });
    const body = await readBody(req);
    const pw = String(body.password || '');
    if (pw.length < 6) return sendJson(res, 400, { error: 'password_too_short' });
    if (pw !== String(body.confirm || pw)) return sendJson(res, 400, { error: 'password_mismatch' });
    const salt = crypto.randomBytes(16).toString('hex');
    data.admin = { salt, hash: hashPassword(pw, salt) };
    const token = newSession();
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': adminCookie(token) });
  }

  // POST /api/admin/login
  if (req.method === 'POST' && pathname === '/api/admin/login') {
    if (!rateLimit('login:' + ip, 10, 60000)) return sendJson(res, 429, { error: 'too_fast' });
    const body = await readBody(req);
    if (!data.admin || !verifyPassword(String(body.password || ''))) {
      return sendJson(res, 401, { error: 'wrong_password' });
    }
    const token = newSession();
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': adminCookie(token) });
  }

  // POST /api/admin/logout
  if (req.method === 'POST' && pathname === '/api/admin/logout') {
    const t = cookies.caro_admin;
    data.sessions = data.sessions.filter(s => s.token !== t);
    saveData();
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'caro_admin=; HttpOnly; Path=/; Max-Age=0' });
  }

  // POST /api/admin/change-password
  if (req.method === 'POST' && pathname === '/api/admin/change-password') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    const body = await readBody(req);
    if (!verifyPassword(String(body.oldPassword || ''))) return sendJson(res, 401, { error: 'wrong_password' });
    const npw = String(body.newPassword || '');
    if (npw.length < 6) return sendJson(res, 400, { error: 'password_too_short' });
    const salt = crypto.randomBytes(16).toString('hex');
    data.admin = { salt, hash: hashPassword(npw, salt) };
    data.sessions = data.sessions.filter(s => s.token === cookies.caro_admin); // giữ phiên hiện tại
    saveData();
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/admin/rooms — admin tạo phòng mới (trống, chờ chia link)
  if (req.method === 'POST' && pathname === '/api/admin/rooms') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    if (!rateLimit('mkroom:' + ip, 20, 60000)) return sendJson(res, 429, { error: 'too_fast' });
    const body = await readBody(req).catch(() => ({}));
    const room = newRoom({ createdBy: 'admin', playerName: null, note: String(body.note || ''), aiName: body.aiName });
    saveData();
    return sendJson(res, 200, { code: room.code, aiName: room.aiName });
  }

  // GET /api/admin/rooms — danh sách phòng cho admin
  if (req.method === 'GET' && pathname === '/api/admin/rooms') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    return sendJson(res, 200, { rooms: adminRoomsList() });
  }

  // POST /api/admin/rooms/:code/delete — admin xóa 1 phòng (kèm toàn bộ
  // chat của phòng đó). Đây là đường chính từ 08/12/2026: DELETE qua tunnel
  // Cloudflare bị chậm (17s rồi timeout 30s khi đo từ ngoài, trong khi trên
  // máy chủ chỉ 0,001s), còn POST đi cùng đường vẫn qua được; mọi thao tác
  // ghi khác của app (tạo phòng, đánh, chat) vốn đã dùng POST.
  if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'admin' && parts[2] === 'rooms' && parts[3] && parts[4] === 'delete') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    const code = parts[3];
    if (!deleteRoom(code)) return sendJson(res, 404, { error: 'room_not_found' });
    return sendJson(res, 200, { ok: true, code, deleted: 1 });
  }

  // POST /api/admin/rooms/delete-all — admin xóa TẤT CẢ các phòng (kèm chat).
  // Giao diện yêu cầu xác nhận 2 lần trước khi gọi.
  if (req.method === 'POST' && pathname === '/api/admin/rooms/delete-all') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    return sendJson(res, 200, { ok: true, deleted: deleteAllRooms() });
  }

  // DELETE /api/admin/rooms/:code — giữ lại làm dự phòng (cùng logic với
  // POST .../delete ở trên). Phòng đã xóa thì không vào được nữa: mọi API
  // của phòng đó trả 404, trang /room/<code> hiện "phòng đã bị xóa".
  if (req.method === 'DELETE' && parts[0] === 'api' && parts[1] === 'admin' && parts[2] === 'rooms' && parts[3]) {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    const code = parts[3];
    if (!deleteRoom(code)) return sendJson(res, 404, { error: 'room_not_found' });
    return sendJson(res, 200, { ok: true, code, deleted: 1 });
  }

  // DELETE /api/admin/rooms — giữ lại làm dự phòng (cùng logic với POST
  // /api/admin/rooms/delete-all ở trên).
  if (req.method === 'DELETE' && pathname === '/api/admin/rooms') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    return sendJson(res, 200, { ok: true, deleted: deleteAllRooms() });
  }

  // GET /api/admin/rooms/:code — admin xem 1 phòng (kèm chat)
  if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'admin' && parts[2] === 'rooms' && parts[3]) {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    const room = data.rooms[parts[3]];
    if (!room) return sendJson(res, 404, { error: 'room_not_found' });
    return sendJson(res, 200, Object.assign(publicRoom(room), { note: room.note, chat: chatMessages(room) }));
  }

  // GET /api/rooms — TỪ 08/12/2026: chỉ admin mới xem được (chưa đăng
  // nhập → 401). Trang chủ `/` đã là trang trắng, không còn danh sách
  // phòng công khai nữa; người chơi vào thẳng bằng link phòng /room/<code>.
  if (req.method === 'GET' && pathname === '/api/rooms') {
    if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
    return sendJson(res, 200, { rooms: adminRoomsList() });
  }

  // POST /api/rooms — tự tạo phòng: ĐÃ TẮT từ 08/12/2026.
  // Trang chủ khách chỉ hiển thị các phòng; phòng mới chỉ admin tạo trong /admin.
  if (req.method === 'POST' && pathname === '/api/rooms') {
    return sendJson(res, 403, { error: 'admin_only' });
  }

  // Các route /api/rooms/:code...
  if (parts[0] === 'api' && parts[1] === 'rooms' && parts[2]) {
    const code = parts[2];
    const room = data.rooms[code];
    if (!room) return sendJson(res, 404, { error: 'room_not_found' });

    // GET /api/rooms/:code
    if (req.method === 'GET' && parts.length === 3) {
      return sendJson(res, 200, publicRoom(room));
    }

    // POST /api/rooms/:code/join {name} — nhập tên 1 lần
    if (req.method === 'POST' && parts[3] === 'join') {
      if (room.playerName) return sendJson(res, 200, Object.assign(publicRoom(room), { alreadyJoined: true }));
      const body = await readBody(req);
      const name = cleanName(body.name);
      if (!name) return sendJson(res, 400, { error: 'name_required' });
      room.playerName = name;
      room.updatedAt = now();
      saveData();
      return sendJson(res, 200, publicRoom(room));
    }

    // POST /api/rooms/:code/move {r,c} — người chơi đánh X, rồi AI chờ
    // một lúc như người đang suy nghĩ (xem playAiMove) rồi mới đi O.
    // Nước X lưu ngay để admin xem live thấy X liền; nước O chỉ lưu sau
    // khi hết độ trễ, nên cả người chơi lẫn admin đều thấy cùng 1 nhịp.
    if (req.method === 'POST' && parts[3] === 'move') {
      if (!rateLimit('move:' + ip, 120, 60000)) return sendJson(res, 429, { error: 'too_fast' });
      if (room.winner) return sendJson(res, 409, { error: 'game_over', room: publicRoom(room) });
      if (!room.playerName) return sendJson(res, 409, { error: 'need_name' });
      if (aiPending.has(code)) return sendJson(res, 409, { error: 'ai_thinking', room: publicRoom(room) });
      const body = await readBody(req);
      const r = Number(body.r), c = Number(body.c);
      if (!Number.isInteger(r) || !Number.isInteger(c) || !inB(r, c)) return sendJson(res, 400, { error: 'bad_cell' });
      if (room.board[r * N + c] !== 0) return sendJson(res, 409, { error: 'cell_taken' });
      applyMove(room, r, c, 1); // X của người chơi
      saveData();
      if (!room.winner) await playAiMove(code);
      const cur = data.rooms[code];
      if (!cur) return sendJson(res, 404, { error: 'room_not_found' });
      return sendJson(res, 200, publicRoom(cur));
    }

    // POST /api/rooms/:code/new — ván mới, giữ tỉ số
    if (req.method === 'POST' && parts[3] === 'new') {
      if (aiPending.has(code)) return sendJson(res, 409, { error: 'ai_thinking', room: publicRoom(room) });
      room.board = Array(N * N).fill(0);
      room.moves = [];
      room.winner = null;
      room.winLine = [];
      room.lastMove = null;
      room.updatedAt = now();
      saveData();
      return sendJson(res, 200, publicRoom(room));
    }

    // POST /api/rooms/:code/undo — đi lại 1 cặp nước (O rồi X)
    if (req.method === 'POST' && parts[3] === 'undo') {
      if (aiPending.has(code)) return sendJson(res, 409, { error: 'ai_thinking', room: publicRoom(room) });
      if (!room.moves.length) return sendJson(res, 409, { error: 'nothing_to_undo' });
      let removed = 0;
      while (room.moves.length && removed < 2) {
        const last = room.moves[room.moves.length - 1];
        if (removed === 1 && last.player === 2) break;
        room.moves.pop();
        room.board[last.r * N + last.c] = 0;
        removed++;
        if (last.player === 1) break;
      }
      room.winner = null;
      room.winLine = [];
      room.lastMove = room.moves.length ? room.moves[room.moves.length - 1].r * N + room.moves[room.moves.length - 1].c : null;
      room.updatedAt = now();
      saveData();
      return sendJson(res, 200, publicRoom(room));
    }

    // GET /api/rooms/:code/chat
    if (req.method === 'GET' && parts[3] === 'chat') {
      return sendJson(res, 200, { messages: chatMessages(room) });
    }

    // POST /api/rooms/:code/chat {sender, text} (đúng 4 phần — đường
    // /chat/media ở dưới có 5 phần, không được để handler này bắt nhầm)
    if (req.method === 'POST' && parts[3] === 'chat' && parts.length === 4) {
      if (!rateLimit('chat:' + ip, 30, 60000)) return sendJson(res, 429, { error: 'too_fast' });
      const body = await readBody(req);
      const sender = body.sender;
      const text = String(body.text || '').trim().slice(0, 500);
      if (!text) return sendJson(res, 400, { error: 'text_required' });
      if (sender === 'admin') {
        if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
      } else if (sender === 'player') {
        if (!room.playerName) return sendJson(res, 409, { error: 'need_name' });
      } else {
        return sendJson(res, 400, { error: 'bad_sender' });
      }
      const msg = {
        id: crypto.randomBytes(8).toString('hex'),
        sender, name: sender === 'admin' ? (room.aiName || 'SUSU') : room.playerName,
        text, ts: now(), type: 'text',
      };
      appendChat(code, msg);
      room.updatedAt = now();
      saveData();
      return sendJson(res, 200, { ok: true, message: publicMessage(room, msg) });
    }

    // POST /api/rooms/:code/chat/media — gửi ảnh/video vào chat (multipart).
    // Cả người chơi (sender=player) và admin (sender=admin) đều dùng được.
    // Ảnh tối đa 3MB, video tối đa 15MB; chỉ nhận đúng 6 loại mime trong
    // MEDIA_TYPES và phải khớp magic bytes. File lưu trên disk
    // uploads/<code>/<mediaId>.<ext>, data.json chỉ giữ metadata.
    if (req.method === 'POST' && parts[3] === 'chat' && parts[4] === 'media') {
      if (!rateLimit('chatmedia:' + ip, 10, 600000)) return sendJson(res, 429, { error: 'too_fast' });
      const ctype = req.headers['content-type'] || '';
      const bm = /multipart\/form-data;\s*boundary=(?:"([^"]+)"|([^;]+))/.exec(ctype);
      if (!bm) return sendJson(res, 400, { error: 'need_multipart' });
      let raw;
      try { raw = await readRawBody(req, 16 * 1024 * 1024); }
      catch (e) { return sendJson(res, e.message === 'body_too_large' ? 413 : 400, { error: 'file_too_large' }); }
      let parsed;
      try { parsed = parseMultipart(raw, (bm[1] || bm[2]).trim()); }
      catch (_) { return sendJson(res, 400, { error: 'bad_multipart' }); }
      const sender = parsed.fields.sender;
      if (sender === 'admin') {
        if (!isAdmin) return sendJson(res, 401, { error: 'need_login' });
      } else if (sender === 'player') {
        if (!room.playerName) return sendJson(res, 409, { error: 'need_name' });
      } else {
        return sendJson(res, 400, { error: 'bad_sender' });
      }
      const file = parsed.files.find(f => f.name === 'file');
      if (!file || !file.data.length) return sendJson(res, 400, { error: 'file_required' });
      // Loại file: ưu tiên Content-Type do trình duyệt gửi; nếu nó chung
      // chung (vd application/octet-stream — một số client gửi thế) thì
      // đoán lại từ magic bytes ở đầu file.
      let info = MEDIA_TYPES[file.contentType];
      if (!info || !info.magic(file.data)) {
        info = Object.values(MEDIA_TYPES).find(t => t.magic(file.data)) || null;
      }
      if (!info) return sendJson(res, 415, { error: 'bad_file_type' });
      if (file.data.length > MEDIA_LIMITS[info.kind]) return sendJson(res, 413, { error: 'file_too_large' });
      const mediaId = crypto.randomBytes(12).toString('hex');
      const filename = mediaId + '.' + info.ext;
      const dir = path.join(UPLOADS_DIR, code);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, filename), file.data);
      } catch (e) {
        console.error('[caro] ghi file media lỗi:', e.message);
        return sendJson(res, 500, { error: 'server_error' });
      }
      data.media = data.media || {};
      data.media[mediaId] = { code, filename, mime: file.contentType, size: file.data.length, ts: now() };
      const msg = {
        id: crypto.randomBytes(8).toString('hex'),
        sender, name: sender === 'admin' ? (room.aiName || 'SUSU') : room.playerName,
        text: '', ts: now(), type: info.kind, mediaId, mime: file.contentType, size: file.data.length,
      };
      appendChat(code, msg);
      room.updatedAt = now();
      saveData();
      return sendJson(res, 200, { ok: true, message: publicMessage(room, msg) });
    }
  }

  return sendJson(res, 404, { error: 'not_found' });
}

/* ---------------- web tĩnh + SPA ---------------- */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }
    // Trang chủ `/`: TRẮNG hoàn toàn (từ 08/12/2026, theo ý anh Vương).
    // Khách không thấy gì ở trang chủ — chỉ admin truy cập được /admin,
    // người chơi vào thẳng phòng bằng link /room/<code> do admin gửi.
    if (pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end('<!doctype html><html lang="vi"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1"><title></title>' +
        '<style>html,body{margin:0;padding:0;background:#fff;height:100%}</style>' +
        '</head><body></body></html>');
    }
    // SPA: /room/<code>, /admin đều trả index.html
    if (pathname === '/admin' || pathname.startsWith('/room/')) {
      return sendFile(res, path.join(PUBLIC_DIR, 'index.html'), MIME['.html']);
    }
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
    const ext = path.extname(filePath);
    if (!MIME[ext]) return sendJson(res, 404, { error: 'not_found' });
    return sendFile(res, filePath, MIME[ext]);
  } catch (e) {
    console.error('[caro]', e);
    if (!res.headersSent) sendJson(res, 500, { error: 'server_error' });
  }
});

/* Sau khi khởi động lại giữa lúc AI đang chờ (cờ chờ chỉ trong bộ nhớ nên
 * mất khi restart): phòng nào đang tới lượt AI (số nước lẻ, chưa thắng)
 * thì cho AI đi nốt, khỏi mất lượt. Nước X đã lưu trong data.json nên
 * vẫn còn nguyên. */
for (const code of Object.keys(data.rooms)) {
  const r = data.rooms[code];
  if (r && r.playerName && !r.winner && r.moves.length % 2 === 1) playAiMove(code);
}

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[caro] listening on 0.0.0.0:${PORT} data=${DATA_PATH}`);
  });
}

module.exports = { server, winningLineFrom, roomState, computeAiMove, newRoom, publicRoom, aiHasObviousMove, aiThinkDelayMs };
