"use strict";
/* Gomoku engine reused verbatim from the original co-caro game.
   Single-board global state: the server replays a room's moves into it
   (resetEngine + placeStone) before calling chooseAiMove(), synchronously. */
var N = 15, EMPTY = 0, HUMAN = 1, AI = 2;
      var WIN_SCORE = 10000000;
      var SCORE = [0, 12, 110, 1150, 16000, 1000000];
      var DEF_W = 1.12; /* SUSU phòng thủ nặng tay: chặn gắt */

      var board = new Int8Array(N * N);
      var nearCount = new Int16Array(N * N);
      var moveCount = 0;
      var evalScore = 0;

      /* All length-5 windows on the board, precomputed once. */
      var WINDOWS = [];
      var WINDOWS_BY_CELL = [];
      (function buildWindows() {
        var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
        var i;
        for (i = 0; i < N * N; i++) WINDOWS_BY_CELL.push([]);
        for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
          for (var d = 0; d < 4; d++) {
            var dx = dirs[d][0], dy = dirs[d][1];
            var ex = x + dx * 4, ey = y + dy * 4;
            if (ex < 0 || ex >= N || ey < 0 || ey >= N) continue;
            var cells = [];
            for (var k = 0; k < 5; k++) cells.push((y + dy * k) * N + (x + dx * k));
            var wi = WINDOWS.length;
            WINDOWS.push(cells);
            for (var j = 0; j < 5; j++) WINDOWS_BY_CELL[cells[j]].push(wi);
          }
        }
      })();
      var winCountAI = new Int8Array(WINDOWS.length);
      var winCountHuman = new Int8Array(WINDOWS.length);

      function windowValue(a, h) {
        if (a > 0 && h > 0) return 0;
        if (a > 0) return SCORE[a];
        if (h > 0) return -SCORE[h] * DEF_W;
        return 0;
      }

      function placeStone(cell, player) {
        board[cell] = player;
        moveCount++;
        var cx = cell % N, cy = (cell / N) | 0;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
          var x = cx + dx, y = cy + dy;
          if (x >= 0 && x < N && y >= 0 && y < N) nearCount[y * N + x]++;
        }
        var ws = WINDOWS_BY_CELL[cell];
        for (var i = 0; i < ws.length; i++) {
          var w = ws[i];
          evalScore -= windowValue(winCountAI[w], winCountHuman[w]);
          if (player === AI) winCountAI[w]++; else winCountHuman[w]++;
          evalScore += windowValue(winCountAI[w], winCountHuman[w]);
        }
      }

      function removeStone(cell) {
        var player = board[cell];
        board[cell] = EMPTY;
        moveCount--;
        var cx = cell % N, cy = (cell / N) | 0;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
          var x = cx + dx, y = cy + dy;
          if (x >= 0 && x < N && y >= 0 && y < N) nearCount[y * N + x]--;
        }
        var ws = WINDOWS_BY_CELL[cell];
        for (var i = 0; i < ws.length; i++) {
          var w = ws[i];
          evalScore -= windowValue(winCountAI[w], winCountHuman[w]);
          if (player === AI) winCountAI[w]--; else winCountHuman[w]--;
          evalScore += windowValue(winCountAI[w], winCountHuman[w]);
        }
      }

      function resetEngine() {
        board.fill(EMPTY);
        nearCount.fill(0);
        winCountAI.fill(0);
        winCountHuman.fill(0);
        moveCount = 0;
        evalScore = 0;
      }

      /* Longest line through a just-placed stone; returns winning cells or null. */
      function winningLine(cell, player) {
        var cx = cell % N, cy = (cell / N) | 0;
        var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
        for (var d = 0; d < 4; d++) {
          var dx = dirs[d][0], dy = dirs[d][1];
          var line = [cell];
          var x = cx + dx, y = cy + dy;
          while (x >= 0 && x < N && y >= 0 && y < N && board[y * N + x] === player) { line.push(y * N + x); x += dx; y += dy; }
          x = cx - dx; y = cy - dy;
          while (x >= 0 && x < N && y >= 0 && y < N && board[y * N + x] === player) { line.push(y * N + x); x -= dx; y -= dy; }
          if (line.length >= 5) return line;
        }
        return null;
      }

      /* How long a line `player` would get by playing `cell` (cell must be empty). */
      function lineLengthIf(cell, player) {
        var cx = cell % N, cy = (cell / N) | 0;
        var dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
        var best = 1;
        for (var d = 0; d < 4; d++) {
          var dx = dirs[d][0], dy = dirs[d][1], len = 1, x, y;
          x = cx + dx; y = cy + dy;
          while (x >= 0 && x < N && y >= 0 && y < N && board[y * N + x] === player) { len++; x += dx; y += dy; }
          x = cx - dx; y = cy - dy;
          while (x >= 0 && x < N && y >= 0 && y < N && board[y * N + x] === player) { len++; x -= dx; y -= dy; }
          if (len > best) best = len;
        }
        return best;
      }

      /* Attack gain + weighted defence gain of playing `cell`, from window counts. */
      function orderScore(cell, player) {
        var attack = 0, defence = 0;
        var ws = WINDOWS_BY_CELL[cell];
        for (var i = 0; i < ws.length; i++) {
          var w = ws[i];
          var own = player === AI ? winCountAI[w] : winCountHuman[w];
          var opp = player === AI ? winCountHuman[w] : winCountAI[w];
          if (opp === 0) attack += SCORE[own + 1] - SCORE[own];
          if (own === 0) defence += SCORE[opp + 1] - SCORE[opp];
        }
        return attack + defence * 1.08;
      }

      function candidates(player, limit, jitter) {
        if (moveCount === 0) return [(7 * N) + 7];
        var list = [];
        for (var cell = 0; cell < N * N; cell++) {
          if (board[cell] === EMPTY && nearCount[cell] > 0) {
            list.push({ cell: cell, s: orderScore(cell, player) + (jitter ? Math.random() * jitter : 0) });
          }
        }
        var center = 7 * N + 7;
        if (moveCount < 6 && board[center] === EMPTY && nearCount[center] === 0) {
          list.push({ cell: center, s: orderScore(center, player) + 60 });
        }
        list.sort(function (a, b) { return b.s - a.s; });
        var out = [];
        for (var i = 0; i < list.length && i < limit; i++) out.push(list[i].cell);
        return out;
      }

      var searchDeadline = 0, searchNodes = 0;
      var TIMEOUT = { timeout: true };

      function alphabeta(depth, alpha, beta, player) {
        if (depth === 0) return evalScore;
        if ((++searchNodes & 1023) === 0 && Date.now() > searchDeadline) throw TIMEOUT;
        var moves = candidates(player, 12, 0);
        if (moves.length === 0) return 0;
        var i, cell, val;
        if (player === AI) {
          var best = -Infinity;
          for (i = 0; i < moves.length; i++) {
            cell = moves[i];
            placeStone(cell, AI);
            try {
              val = winningLine(cell, AI) ? WIN_SCORE + depth * 10000
                                          : alphabeta(depth - 1, alpha, beta, HUMAN);
            } finally { removeStone(cell); }
            if (val > best) best = val;
            if (best > alpha) alpha = best;
            if (alpha >= beta) break;
          }
          return best;
        } else {
          var worst = Infinity;
          for (i = 0; i < moves.length; i++) {
            cell = moves[i];
            placeStone(cell, HUMAN);
            try {
              val = winningLine(cell, HUMAN) ? -WIN_SCORE - depth * 10000
                                             : alphabeta(depth - 1, alpha, beta, AI);
            } finally { removeStone(cell); }
            if (val < worst) worst = val;
            if (worst < beta) beta = worst;
            if (alpha >= beta) break;
          }
          return worst;
        }
      }

      function rootSearch(depth, prevScores) {
        var moves = candidates(AI, 18, 8);
        if (prevScores) {
          moves.sort(function (a, b) {
            return (prevScores[b] !== undefined ? prevScores[b] : -Infinity) -
                   (prevScores[a] !== undefined ? prevScores[a] : -Infinity);
          });
        }
        var scores = {};
        var bestMove = moves[0], bestVal = -Infinity;
        for (var i = 0; i < moves.length; i++) {
          var cell = moves[i];
          placeStone(cell, AI);
          var val;
          try {
            val = winningLine(cell, AI) ? WIN_SCORE + depth * 10000
                                        : alphabeta(depth - 1, -Infinity, Infinity, HUMAN);
          } finally { removeStone(cell); }
          scores[cell] = val;
          if (val > bestVal) { bestVal = val; bestMove = cell; }
        }
        return { move: bestMove, scores: scores };
      }

      function chooseAiMove() {
        var pool = candidates(AI, 40, 0);
        var i, cell;
        /* 1. Thắng ngay nếu được. */
        for (i = 0; i < pool.length; i++) {
          if (lineLengthIf(pool[i], AI) >= 5) return pool[i];
        }
        /* 2. Đối thủ sắp thắng: chặn ngay ô thắng đó. */
        var threats = [];
        for (i = 0; i < pool.length; i++) {
          if (lineLengthIf(pool[i], HUMAN) >= 5) threats.push(pool[i]);
        }
        if (threats.length === 1) return threats[0];
        /* 3. Tìm kiếm sâu dần trong ngân sách thời gian. */
        var start = Date.now();
        searchDeadline = start + 950;
        var result = null, prevScores = null;
        var depths = [2, 4, 6];
        for (var d = 0; d < depths.length; d++) {
          try {
            searchNodes = 0;
            var r = rootSearch(depths[d], prevScores);
            result = r; prevScores = r.scores;
          } catch (e) {
            if (e !== TIMEOUT) throw e;
            break;
          }
          if (Date.now() - start > 400) break;
        }
        return result ? result.move : pool[0];
      }

module.exports = { N, EMPTY: 0, HUMAN: 1, AI: 2, resetEngine, placeStone, removeStone, chooseAiMove, winningLine, lineLengthIf, candidates, board, moveCount };
