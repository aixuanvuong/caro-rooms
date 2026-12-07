'use strict';
/* Client cho hệ phòng Cờ Caro. Mọi nội dung người dùng nhập (tên, chat)
 * đều được chèn bằng textContent / escapeHtml, không dùng innerHTML trực tiếp. */
const app = document.getElementById('app');
const N = 15;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function timeStr(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
async function api(path, opts) {
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {}));
  let data = {};
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const e = new Error(data.error || ('http_' + res.status));
    e.status = res.status; e.data = data;
    throw e;
  }
  return data;
}
function stateLabel(state) {
  return state === 'empty' ? 'Chưa có người' : state === 'playing' ? 'Đang chơi' : 'Đã xong';
}
function stateTag(state) {
  return '<span class="tag ' + state + '">' + stateLabel(state) + '</span>';
}
function roomLink(code) { return location.origin + '/room/' + code; }
/* Tên AI của phòng — phòng cũ chưa có trường aiName thì mặc định SUSU. */
function aiName(room) { return (room && room.aiName) || 'SUSU'; }

/* Chống tải media trong chat ở mức thông thường trên web: chặn chuột phải /
 * nhấn giữ lâu và kéo-thả ảnh/video trong khung chat, chặn Ctrl/Cmd+S khi
 * con trỏ đang ở trong khung chat. Đây KHÔNG phải chống chụp màn hình —
 * web không chặn được chụp màn hình (người dùng vẫn chụp được bằng phím
 * hệ thống), chỉ chặn các cách tải thông thường; xem README. */
document.addEventListener('contextmenu', (e) => {
  if (e.target && e.target.closest && e.target.closest('.chat-log')) e.preventDefault();
});
document.addEventListener('dragstart', (e) => {
  if (e.target && e.target.closest && e.target.closest('.chat-log')) e.preventDefault();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
    if (e.target && e.target.closest && e.target.closest('.chat-log, .chat-form')) e.preventDefault();
  }
});

/* 1 tin chat -> element DOM. mineSender: bên nào là "mình" trong khung chat
 * đang xem ('player' ở phòng chơi, 'admin' ở chi tiết phòng admin) để
 * căn phải tin của mình. Tin media (ảnh/video) hiện qua /api/media/:id,
 * không có nút/link tải, không có thuộc tính download; video có
 * controlsList="nodownload" + không cho picture-in-picture. */
function chatMsgEl(m, mineSender) {
  const mine = mineSender || 'player';
  const div = document.createElement('div');
  div.className = 'chat-msg' + (m.sender === mine ? ' mine' : '') + (m.sender === 'admin' ? ' admin' : '');
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = m.name + ' · ' + timeStr(m.ts);
  div.appendChild(meta);
  if ((m.type === 'image' || m.type === 'video') && m.mediaId) {
    if (m.type === 'image') {
      const img = document.createElement('img');
      img.className = 'chat-media';
      img.src = '/api/media/' + m.mediaId;
      img.alt = 'Ảnh trong chat';
      img.draggable = false;
      div.appendChild(img);
    } else {
      const v = document.createElement('video');
      v.className = 'chat-media';
      v.src = '/api/media/' + m.mediaId;
      v.controls = true;
      v.preload = 'metadata';
      v.playsInline = true;
      v.setAttribute('controlsList', 'nodownload');
      v.disablePictureInPicture = true;
      v.draggable = false;
      div.appendChild(v);
    }
  } else {
    const txt = document.createElement('div');
    txt.textContent = m.text || '';
    div.appendChild(txt);
  }
  return div;
}

/* Gửi 1 file ảnh/video vào chat của phòng. Giới hạn client (server kiểm
 * lại): ảnh tối đa 3MB, video tối đa 15MB. */
async function uploadChatMedia(code, sender, file, btn, onSent) {
  const isVideo = file.type.indexOf('video/') === 0;
  const limit = isVideo ? 15 * 1024 * 1024 : 3 * 1024 * 1024;
  if (file.size > limit) {
    alert(isVideo ? 'Video tối đa 15MB thôi nhé.' : 'Ảnh tối đa 3MB thôi nhé.');
    return;
  }
  const fd = new FormData();
  fd.append('sender', sender);
  fd.append('file', file);
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Đang gửi…';
  try {
    const res = await fetch('/api/rooms/' + code + '/chat/media', { method: 'POST', body: fd });
    let d = {};
    try { d = await res.json(); } catch (_) {}
    if (!res.ok) throw new Error(d.error || ('http_' + res.status));
    if (onSent) onSent();
  } catch (e) {
    const msg = e.message === 'file_too_large' ? 'File quá lớn. Ảnh tối đa 3MB, video tối đa 15MB nhé.'
      : e.message === 'bad_file_type' ? 'Chỉ gửi được ảnh (jpg/png/webp/gif) hoặc video (mp4/webm) thôi nhé.'
      : e.message === 'too_fast' ? 'Bạn gửi nhanh quá, chờ một lúc rồi gửi lại nhé.'
      : 'Không gửi được file, thử lại nhé. (' + e.message + ')';
    alert(msg);
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

/* Gắn nút đính kèm trong 1 form chat: input file ẩn trong label 📎. */
function bindChatAttach(formEl, code, sender, onSent) {
  if (!formEl) return;
  const input = formEl.querySelector('.attach-input');
  const btn = formEl.querySelector('.attach-btn');
  if (!input || !btn) return;
  input.addEventListener('change', () => {
    const f = input.files && input.files[0];
    input.value = '';
    if (f) uploadChatMedia(code, sender, f, btn, onSent);
  });
}

/* ---------------- trang chủ ----------------
 * Từ 08/12/2026, theo ý anh Vương: trang chủ `/` TRẮNG hoàn toàn, không
 * còn nội dung gì cho khách (không danh sách phòng, không form tạo phòng,
 * không link admin). Server đã trả trang trắng riêng cho `/` nên hàm này
 * chỉ là lưới an toàn nếu trình duyệt còn cache index.html cũ: dọn sạch
 * mọi thứ trên trang. Người chơi vào thẳng bằng link phòng /room/<code>,
 * admin vào /admin. */
function renderHome() {
  document.title = '';
  document.body.style.background = '#fff';
  app.innerHTML = '';
}

/* ---------------- bàn cờ dùng chung ---------------- */
function buildBoard(container, onCell) {
  container.innerHTML = '';
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cell';
    b.setAttribute('aria-label', 'Hàng ' + (Math.floor(i / N) + 1) + ' cột ' + (i % N + 1));
    b.innerHTML = '<span class="mark"><i></i><i></i></span>';
    if (onCell) b.addEventListener('click', () => onCell(Math.floor(i / N), i % N));
    container.appendChild(b);
    cells.push(b);
  }
  return cells;
}
function renderBoard(cells, room, canPlay) {
  const winSet = new Set(room.winLine || []);
  for (let i = 0; i < N * N; i++) {
    const el = cells[i];
    el.classList.remove('x', 'o', 'filled', 'last', 'win');
    if (room.board[i] === 1) el.classList.add('x', 'filled');
    else if (room.board[i] === 2) el.classList.add('o', 'filled');
    if (room.lastMove === i) el.classList.add('last');
    if (winSet.has(i)) el.classList.add('win');
  }
  const boardEl = cells[0].parentElement;
  boardEl.classList.toggle('human-turn', !!canPlay);
}
function statusText(room) {
  const ai = aiName(room);
  if (room.winner === 'X') return 'Bạn thắng rồi! 🎉 Năm quân X thẳng hàng — ' + ai + ' thua tâm phục khẩu phục!';
  if (room.winner === 'O') return ai + ' thắng ván này 😎 Chơi lại ván nữa để phục thù nhé!';
  if (room.winner === 'draw') return 'Hòa rồi! Bàn cờ kín mít mà không ai thắng 🤝';
  return 'Tới lượt bạn — đặt quân X nhé! ✨';
}
function movesText(room) {
  if (!room.moves.length) return 'Chưa có nước đi nào.';
  return room.moves.map((m, i) => '#' + (i + 1) + ' ' + (m.player === 1 ? 'X' : 'O') +
    ' (' + (m.r + 1) + ',' + (m.c + 1) + ')').join(' · ');
}

/* ---------------- phòng chơi ---------------- */
let roomTimer = null;
function renderRoom(code) {
  /* thinking: cờ khóa nội bộ trong lúc chờ AI đi — KHÔNG hiện gì ra màn
   * hình (theo ý anh Vương 08/12/2026: AI chỉ im lặng chờ rồi đi, không
   * hiện "đang suy nghĩ…" hay dấu hiệu nào). Server giữ độ trễ, client
   * chỉ khóa bàn cờ cho tới khi nhận được nước O. */
  let room = null, thinking = false, joinedName = null;
  app.innerHTML =
    '<div class="topbar"><h1>Phòng caro</h1></div>' +
    '<div id="roomBody"><p class="sub">Đang tải phòng…</p></div>';
  const body = document.getElementById('roomBody');

  function roomViewHtml() {
    return '<div class="room-grid">' +
      '<aside class="panel"><h2>' + esc(room.playerName || 'Phòng ' + code) + ' đấu với ' + esc(aiName(room)) + ' 🥰</h2>' +
      '<p class="sub">Mã phòng: <b>' + esc(code) + '</b></p>' +
      '<div class="players">' +
      '<div class="player you active" id="cardYou"><div class="who">' + esc(room.playerName || 'Bạn') + '</div><div class="mark-big">X</div><div class="wins">Thắng <b id="scoreYou">0</b></div></div>' +
      '<div class="player susu" id="cardSusu"><div class="who">' + esc(aiName(room)) + '</div><div class="mark-big">O</div><div class="wins">Thắng <b id="scoreSusu">0</b></div></div>' +
      '</div>' +
      '<p class="status" id="status"></p>' +
      '<p class="muted">Hòa: <span id="scoreDraw">0</span> ván · ' + stateLabel(room.state) + '</p>' +
      '<div class="controls" style="justify-content:flex-start;margin-top:12px">' +
      '<button class="btn small" id="btnNew" type="button">Ván mới</button>' +
      '<button class="btn ghost small" id="btnUndo" type="button">Đi lại</button></div>' +
      '</aside>' +
      '<section class="board-col"><div class="board-frame"><div class="board" id="board"></div></div>' +
      '<div class="panel chat" style="width:100%;margin-bottom:0"><h2>Chat với nhau 💬</h2>' +
      '<div class="chat-log" id="chatLog"><p class="muted">Chưa có tin nhắn nào. ' + esc(aiName(room)) + ' có thể nhắn với bạn ở đây bất cứ lúc nào.</p></div>' +
      '<form class="chat-form" id="chatForm"><label class="btn ghost small attach-btn" title="Gửi ảnh/video">📎<input type="file" class="attach-input" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" hidden /></label><input type="text" id="chatInput" maxlength="500" placeholder="Nhắn gì đó…" autocomplete="off" /><button class="btn" type="submit">Gửi</button></form>' +
      '</div></section></div>';
  }

  let cells = null, chatLoaded = false;
  async function refresh() {
    try {
      const r = await api('/api/rooms/' + code);
      room = r;
      if (!room.playerName) { renderJoin(); return; }
      if (!cells) {
        body.innerHTML = roomViewHtml();
        cells = buildBoard(document.getElementById('board'), onCell);
        document.getElementById('btnNew').addEventListener('click', async () => {
          if (thinking) return;
          room = await api('/api/rooms/' + code + '/new', { method: 'POST' });
          paint();
        });
        document.getElementById('btnUndo').addEventListener('click', async () => {
          if (thinking) return;
          try { room = await api('/api/rooms/' + code + '/undo', { method: 'POST' }); paint(); } catch (_) {}
        });
        document.getElementById('chatForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const inp = document.getElementById('chatInput');
          const text = inp.value.trim();
          if (!text) return;
          inp.value = '';
          try { await api('/api/rooms/' + code + '/chat', { method: 'POST', body: JSON.stringify({ sender: 'player', text }) }); loadChat(); } catch (_) {}
        });
        bindChatAttach(document.getElementById('chatForm'), code, 'player', loadChat);
      }
      paint();
      loadChat();
    } catch (e) {
      body.innerHTML = '<div class="panel"><h2>Không tìm thấy phòng 😢</h2><p class="sub">Link phòng có thể sai hoặc phòng đã bị xóa. Bạn kiểm tra lại link anh Vương gửi nhé.</p></div>';
      clearInterval(roomTimer);
    }
  }
  function paint() {
    if (!cells || !room) return;
    const canPlay = !room.winner && !thinking;
    renderBoard(cells, room, canPlay);
    document.getElementById('status').textContent = statusText(room);
    document.getElementById('scoreYou').textContent = room.scores.you;
    document.getElementById('scoreSusu').textContent = room.scores.susu;
    document.getElementById('scoreDraw').textContent = room.scores.draw;
    document.getElementById('btnUndo').disabled = thinking || !room.moves.length;
    document.getElementById('cardYou').classList.toggle('active', canPlay);
  }
  async function onCell(r, c) {
    if (!room || thinking || room.winner || room.board[r * N + c] !== 0) return;
    thinking = true; paint();
    try {
      room = await api('/api/rooms/' + code + '/move', { method: 'POST', body: JSON.stringify({ r, c }) });
    } catch (e) {
      if (e.data && e.data.room) room = e.data.room;
    }
    thinking = false; paint();
  }
  async function loadChat() {
    try {
      const d = await api('/api/rooms/' + code + '/chat');
      const log = document.getElementById('chatLog');
      if (!log) return;
      if (!d.messages.length) { if (!chatLoaded) log.innerHTML = '<p class="muted">Chưa có tin nhắn nào.</p>'; }
      else {
        log.innerHTML = '';
        for (const m of d.messages) log.appendChild(chatMsgEl(m));
        log.scrollTop = log.scrollHeight;
      }
      chatLoaded = true;
    } catch (_) {}
  }
  function renderJoin() {
    clearInterval(roomTimer);
    body.innerHTML = '<div class="panel"><h2>Chào bạn, đây là phòng đấu với ' + esc(aiName(room)) + ' 🥰</h2>' +
      '<form id="joinForm"><div class="row"><input type="text" id="joinName" maxlength="30" placeholder="Tên của bạn, vd: Lan" autocomplete="off" style="flex:1;min-width:200px" />' +
      '<button class="btn" type="submit">Vào phòng chơi</button></div><p class="err" id="joinErr"></p></form></div>';
    document.getElementById('joinForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('joinName').value.trim();
      const err = document.getElementById('joinErr');
      if (!name) { err.textContent = 'Bạn nhập tên đã nhé.'; return; }
      try {
        room = await api('/api/rooms/' + code + '/join', { method: 'POST', body: JSON.stringify({ name }) });
        cells = null; chatLoaded = false;
        body.innerHTML = roomViewHtml();
        cells = buildBoard(document.getElementById('board'), onCell);
        wireRoomButtons();
        paint(); loadChat();
        roomTimer = setInterval(refresh, 2000);
      } catch (ex) { err.textContent = 'Không vào được phòng, thử lại nhé. (' + esc(ex.message) + ')'; }
    });
    function wireRoomButtons() {
      document.getElementById('btnNew').addEventListener('click', async () => {
        if (thinking) return;
        room = await api('/api/rooms/' + code + '/new', { method: 'POST' });
        paint();
      });
      document.getElementById('btnUndo').addEventListener('click', async () => {
        if (thinking) return;
        try { room = await api('/api/rooms/' + code + '/undo', { method: 'POST' }); paint(); } catch (_) {}
      });
      document.getElementById('chatForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const inp = document.getElementById('chatInput');
        const text = inp.value.trim();
        if (!text) return;
        inp.value = '';
        try { await api('/api/rooms/' + code + '/chat', { method: 'POST', body: JSON.stringify({ sender: 'player', text }) }); loadChat(); } catch (_) {}
      });
      bindChatAttach(document.getElementById('chatForm'), code, 'player', loadChat);
    }
  }
  refresh();
  roomTimer = setInterval(refresh, 2000);
}

/* ---------------- admin ---------------- */
let adminTimer = null;
async function renderAdmin() {
  clearInterval(adminTimer);
  let me;
  try { me = await api('/api/admin/me'); }
  catch (_) { app.innerHTML = '<p class="sub">Không kết nối được máy chủ, thử tải lại trang nhé.</p>'; return; }

  if (me.setupNeeded) {
    app.innerHTML = '<div class="topbar"><h1>Admin — đặt mật khẩu lần đầu 🔐</h1><a href="/">← Về trang chủ</a></div>' +
      '<div class="panel"><p class="sub">Đây là lần đầu mở trang admin, anh đặt 1 mật khẩu riêng (từ 6 ký tự). Mật khẩu chỉ lưu dạng mã băm trên máy chủ, không ai đọc được. Nhớ mật khẩu này nhé, mất là phải xóa tay trên máy chủ mới đặt lại được.</p>' +
      '<form id="setupForm"><div class="row" style="flex-direction:column;align-items:stretch">' +
      '<input type="password" id="pw1" placeholder="Mật khẩu mới" autocomplete="new-password" />' +
      '<input type="password" id="pw2" placeholder="Nhập lại mật khẩu" autocomplete="new-password" />' +
      '<button class="btn" type="submit">Đặt mật khẩu</button></div><p class="err" id="setupErr"></p></form></div>';
    document.getElementById('setupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const a = document.getElementById('pw1').value, b = document.getElementById('pw2').value;
      const err = document.getElementById('setupErr');
      if (a.length < 6) { err.textContent = 'Mật khẩu ít nhất 6 ký tự nhé anh.'; return; }
      if (a !== b) { err.textContent = 'Hai lần nhập chưa khớp.'; return; }
      try { await api('/api/admin/setup', { method: 'POST', body: JSON.stringify({ password: a, confirm: b }) }); renderAdmin(); }
      catch (ex) { err.textContent = 'Không đặt được mật khẩu. (' + esc(ex.message) + ')'; }
    });
    return;
  }

  if (!me.loggedIn) {
    app.innerHTML = '<div class="topbar"><h1>Admin — đăng nhập 🔐</h1><a href="/">← Về trang chủ</a></div>' +
      '<div class="panel"><form id="loginForm"><div class="row" style="flex-direction:column;align-items:stretch">' +
      '<input type="password" id="pw" placeholder="Mật khẩu admin" autocomplete="current-password" />' +
      '<button class="btn" type="submit">Đăng nhập</button></div><p class="err" id="loginErr"></p></form></div>';
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = document.getElementById('loginErr');
      try { await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: document.getElementById('pw').value }) }); renderAdmin(); }
      catch (_) { err.textContent = 'Sai mật khẩu rồi anh ơi, thử lại nhé.'; }
    });
    return;
  }

  // Dashboard
  app.innerHTML = '<div class="topbar"><h1>Admin — các phòng chơi 👑</h1><div class="row"><a href="/">Trang chủ</a><button class="btn ghost small" id="btnLogout" type="button">Đăng xuất</button></div></div>' +
    '<div class="panel"><h2>Tạo phòng mới</h2>' +
    '<p class="sub">Mỗi lần bấm là 1 phòng mới với ID ngẫu nhiên, anh copy link gửi cho 1 người. Ghi chú để nhớ phòng này gửi cho ai (chỉ anh thấy). Tên AI để trống là SUSU.</p>' +
    '<form id="mkForm"><div class="row"><input type="text" id="mkNote" maxlength="60" placeholder="Ghi chú: gửi cho ai? (vd: Lan)" style="flex:1;min-width:200px" />' +
    '<input type="text" id="mkAiName" maxlength="30" placeholder="Tên AI (để trống = SUSU)" style="flex:1;min-width:160px" />' +
    '<button class="btn" type="submit">＋ Tạo phòng mới</button></div><p class="err" id="mkErr"></p><p class="ok-msg" id="mkOk"></p></form></div>' +
    '<div id="roomList"><p class="sub">Đang tải danh sách phòng…</p></div>' +
    '<div class="panel"><h2>Đổi mật khẩu admin</h2>' +
    '<form id="chgForm"><div class="row" style="flex-direction:column;align-items:stretch">' +
    '<input type="password" id="oldPw" placeholder="Mật khẩu hiện tại" autocomplete="current-password" />' +
    '<input type="password" id="newPw" placeholder="Mật khẩu mới (từ 6 ký tự)" autocomplete="new-password" />' +
    '<button class="btn ghost" type="submit">Đổi mật khẩu</button></div><p class="err" id="chgErr"></p><p class="ok-msg" id="chgOk"></p></form></div>' +
    '<div id="roomDetail"></div>';

  document.getElementById('btnLogout').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' }); renderAdmin();
  });
  document.getElementById('mkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const note = document.getElementById('mkNote').value.trim();
    const aiName = document.getElementById('mkAiName').value.trim();
    try {
      const r = await api('/api/admin/rooms', { method: 'POST', body: JSON.stringify({ note, aiName }) });
      document.getElementById('mkNote').value = '';
      document.getElementById('mkAiName').value = '';
      document.getElementById('mkOk').textContent = 'Đã tạo phòng ' + r.code + ' (AI: ' + (r.aiName || 'SUSU') + ') — link: ' + roomLink(r.code);
      document.getElementById('mkErr').textContent = '';
      loadList();
    } catch (ex) { document.getElementById('mkErr').textContent = 'Không tạo được phòng. (' + esc(ex.message) + ')'; }
  });
  document.getElementById('chgForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('chgErr'), ok = document.getElementById('chgOk');
    try {
      await api('/api/admin/change-password', { method: 'POST', body: JSON.stringify({ oldPassword: document.getElementById('oldPw').value, newPassword: document.getElementById('newPw').value }) });
      err.textContent = ''; ok.textContent = 'Đổi mật khẩu xong rồi anh.';
      document.getElementById('oldPw').value = ''; document.getElementById('newPw').value = '';
    } catch (_) { ok.textContent = ''; err.textContent = 'Đổi không được — kiểm tra lại mật khẩu hiện tại nhé.'; }
  });

  let detailCode = null, detailCells = null;
  // Trạng thái "đã bấm 1 lần, chờ bấm lần 2 để xác nhận xóa" — giữ ngoài
  // loadList để vòng tải lại mỗi 3s không làm mất xác nhận giữa chừng.
  let deleteAllArmedAt = 0, deleteArmedCode = null, deleteArmedAt = 0;
  const ARM_MS = 8000;
  async function loadList() {
    try {
      const d = await api('/api/admin/rooms');
      const list = document.getElementById('roomList');
      if (!d.rooms.length) { list.innerHTML = '<p class="sub">Chưa có phòng nào. Anh bấm “Tạo phòng mới” ở trên nhé.</p>'; return; }
      const allArmed = Date.now() - deleteAllArmedAt < ARM_MS;
      list.innerHTML = '<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">' +
        '<h2 style="margin:0">Danh sách phòng (' + d.rooms.length + ')</h2>' +
        '<button class="btn danger small' + (allArmed ? ' armed' : '') + '" id="btnDeleteAll" type="button">' +
        (allArmed ? '⚠️ Bấm lại để XÓA HẾT!' : '🗑 Xóa tất cả các phòng') + '</button></div>' + d.rooms.map(r => {
        const armed = deleteArmedCode === r.code && Date.now() - deleteArmedAt < ARM_MS;
        return '<div class="room-item" data-code="' + esc(r.code) + '">' +
        '<div class="row" style="justify-content:space-between"><span class="code">Phòng ' + esc(r.code) + '</span>' + stateTag(r.state) + '</div>' +
        '<div style="margin-top:6px">👤 ' + esc(r.playerName || 'chưa có người') + (r.note ? ' · 📝 ' + esc(r.note) : '') + ' · ' + esc(r.createdBy === 'admin' ? 'admin tạo' : 'tự tạo') + ' · 🤖 AI: ' + esc(r.aiName || 'SUSU') + '</div>' +
        '<div class="muted">Thắng: bạn ' + r.scores.you + ' – ' + esc(r.aiName || 'SUSU') + ' ' + r.scores.susu + ' – hòa ' + r.scores.draw + ' · ' + r.movesCount + ' nước đi · cập nhật ' + timeStr(r.updatedAt) + '</div>' +
        (r.lastChatText ? '<div class="muted">💬 ' + esc(r.lastChatSender === 'admin' ? 'Bạn' : (r.playerName || 'Người chơi')) + ': ' + esc(r.lastChatText) + '</div>' : '') +
        '<div class="link">' + esc(roomLink(r.code)) + ' <button class="btn ghost small" type="button" data-copy="' + esc(r.code) + '">Copy link</button> ' +
        '<button class="btn danger small' + (armed ? ' armed' : '') + '" type="button" data-del="' + esc(r.code) + '">' + (armed ? 'Chắc chắn xóa?' : '🗑 Xóa phòng') + '</button></div>' +
        '</div>';
      }).join('');
      document.getElementById('btnDeleteAll').addEventListener('click', async () => {
        if (Date.now() - deleteAllArmedAt < ARM_MS) {
          deleteAllArmedAt = 0;
          try { await api('/api/admin/rooms/delete-all', { method: 'POST' }); } catch (_) {}
          detailCode = null; detailCells = null;
          const det = document.getElementById('roomDetail'); if (det) det.innerHTML = '';
          loadList();
        } else {
          deleteAllArmedAt = Date.now();
          loadList();
        }
      });
      list.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', (e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(roomLink(btn.getAttribute('data-copy'))).then(() => { btn.textContent = 'Đã copy ✓'; setTimeout(() => { btn.textContent = 'Copy link'; }, 1500); });
      }));
      list.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const code = btn.getAttribute('data-del');
        if (deleteArmedCode === code && Date.now() - deleteArmedAt < ARM_MS) {
          deleteArmedCode = null; deleteArmedAt = 0;
          try { await api('/api/admin/rooms/' + code + '/delete', { method: 'POST' }); } catch (_) {}
          if (detailCode === code) {
            detailCode = null; detailCells = null;
            const det = document.getElementById('roomDetail'); if (det) det.innerHTML = '';
          }
          loadList();
        } else {
          deleteArmedCode = code; deleteArmedAt = Date.now();
          loadList();
        }
      }));
      list.querySelectorAll('.room-item').forEach(el => el.addEventListener('click', () => openDetail(el.getAttribute('data-code'))));
    } catch (_) {}
  }
  async function openDetail(code) {
    detailCode = code;
    detailCells = null; // bàn cờ mới cho mỗi phòng, không tái dùng ô của phòng trước
    const det = document.getElementById('roomDetail');
    det.innerHTML = '<div class="panel"><p class="sub">Đang tải phòng ' + esc(code) + '…</p></div>';
    det.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await refreshDetail();
  }
  async function refreshDetail() {
    if (!detailCode) return;
    try {
      const r = await api('/api/admin/rooms/' + detailCode);
      const det = document.getElementById('roomDetail');
      if (!detailCells) {
        det.innerHTML = '<div class="panel"><div class="row" style="justify-content:space-between"><h2>Phòng ' + esc(r.code) + ' — ' + esc(r.playerName || 'chưa có người') + '</h2>' +
          '<button class="btn ghost small" id="btnCloseDetail" type="button">Đóng</button></div>' +
          '<p class="sub">' + stateLabel(r.state) + ' · Thắng: bạn ' + r.scores.you + ' – ' + esc(aiName(r)) + ' ' + r.scores.susu + ' – hòa ' + r.scores.draw + ' · 🤖 AI: ' + esc(aiName(r)) + ' · ' + (r.note ? 'Ghi chú: ' + esc(r.note) + ' · ' : '') + 'Link: ' + esc(roomLink(r.code)) + '</p>' +
          '<div class="room-grid"><section class="board-col"><div class="board-frame"><div class="board" id="detailBoard"></div></div>' +
          '<p class="status" id="detailStatus"></p></section>' +
          '<aside class="panel chat" style="margin-bottom:0"><h2>Chat với ' + esc(r.playerName || 'người chơi') + ' 💬</h2>' +
          '<div class="chat-log" id="detailChatLog"></div>' +
          '<form class="chat-form" id="detailChatForm"><label class="btn ghost small attach-btn" title="Gửi ảnh/video">📎<input type="file" class="attach-input" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" hidden /></label><input type="text" id="detailChatInput" maxlength="500" placeholder="Nhắn với người chơi…" autocomplete="off" /><button class="btn" type="submit">Gửi</button></form>' +
          '<h2 style="margin-top:16px">Lịch sử nước đi</h2><div class="moves-list" id="detailMoves"></div>' +
          '</aside></div></div>';
        detailCells = buildBoard(document.getElementById('detailBoard'), null);
        document.getElementById('btnCloseDetail').addEventListener('click', () => { detailCode = null; detailCells = null; det.innerHTML = ''; });
        document.getElementById('detailChatForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const inp = document.getElementById('detailChatInput');
          const text = inp.value.trim();
          if (!text) return;
          inp.value = '';
          try { await api('/api/rooms/' + detailCode + '/chat', { method: 'POST', body: JSON.stringify({ sender: 'admin', text }) }); refreshDetail(); } catch (_) {}
        });
        bindChatAttach(document.getElementById('detailChatForm'), detailCode, 'admin', refreshDetail);
      }
      renderBoard(detailCells, r, false);
      document.getElementById('detailStatus').textContent = statusText(r);
      document.getElementById('detailMoves').textContent = movesText(r);
      const log = document.getElementById('detailChatLog');
      if (log) {
        if (!r.chat.length) log.innerHTML = '<p class="muted">Chưa có tin nhắn nào.</p>';
        else {
          log.innerHTML = '';
          for (const m of r.chat) log.appendChild(chatMsgEl(m, 'admin'));
          log.scrollTop = log.scrollHeight;
        }
      }
    } catch (_) {}
  }
  loadList();
  adminTimer = setInterval(() => { loadList(); refreshDetail(); }, 3000);
}

/* ---------------- router ---------------- */
(function route() {
  const p = location.pathname;
  if (p === '/admin') { renderAdmin(); return; }
  if (p.startsWith('/room/')) {
    const code = p.split('/')[2] || '';
    if (!code) { location.href = '/'; return; }
    renderRoom(code);
    return;
  }
  renderHome();
})();
