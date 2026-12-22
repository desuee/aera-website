// aerastudios.de – AERA flight strips on a tablet or phone.
//
// Pairs a running game with the page /aera/strips (aera-strips.html) and passes messages between the two over /aera/strips/ws.
// Nothing is stored: the last picture of the strips is kept in memory only while somebody is connected with that code.
//
//   game → {t:'host', token, ver, build, code, key}   {t:'s', d}   {t:'bye'}
//   game ← {t:'code', code, key}   {t:'n', n}   {t:'a', a}   {t:'err', e:'auth'|'access'|'update'|'busy'}
//   page → {t:'view', code, id}   {t:'a', a}      id: made by the page, one per tab
//   page ← {t:'ok'}   {t:'s', d}   {t:'off'}   {t:'bye'}   {t:'k'}   {t:'err', e:'code'|'full'|'slow'}      k: the line is alive, every 25 s
//
// The key is an HMAC over player and code. With it the same player gets the same code again (dropped line, restart of the
// server, the next evening), so a tablet stays paired. "New code" in the game asks without a key and gets another code.
'use strict';
const crypto = require('crypto');

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const MAX_STATE = 64 * 1024;   // bytes, one picture of all strips
const MAX_PAGES = 4;           // tablets per game
const MAX_CODES = 3000;        // codes in use or waited for
const MAX_PER_IP = 40;         // open connections per address
const TRIES = 10;              // codes without a game, per address and minute
const ACTIONS = { move: ['cs', 'bay', 'before'], sel: ['cs'], note: ['cs', 'n'], auto: ['on'] };

module.exports = function strips({ WebSocketServer, readToken, gate, sign, ipOf }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_STATE + 1024, perMessageDeflate: { threshold: 512 } });
  const ROOMS = new Map();     // code → { code, game, pages:Set, last, sent, timer }
  const GAMES = new Map();     // player id → socket of the game
  const tries = new Map();     // address → { n, t }
  const open = new Map();      // address → number of connections

  const send = (ws, o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const refuse = (ws, e) => { send(ws, { t: 'err', e }); ws.close(); };
  const keyOf = (uid, code) => sign('strips:' + uid + ':' + code);
  const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const newCode = () => { let c; do c = Array.from({ length: 6 }, () => ABC[crypto.randomInt(ABC.length)]).join(''); while (ROOMS.has(c)); return c; };
  const room = code => { let r = ROOMS.get(code); if (!r) ROOMS.set(code, r = { code, game: null, pages: new Set(), last: '', sent: 0, timer: null }); return r; };
  const count = r => send(r.game, { t: 'n', n: r.pages.size });

  function mayTry(ip) {
    const now = Date.now(), e = tries.get(ip);
    if (!e || now - e.t > 60000) { tries.set(ip, { n: 1, t: now }); return true; }
    return ++e.n <= TRIES;
  }

  async function host(ws, m) {
    const user = readToken(String(m.token || ''));
    if (!user) return refuse(ws, 'auth');
    const block = await gate(user, { ver: String(m.ver || ''), build: String(m.build || '') }).catch(e => { console.warn('strips gate', e.message); return null; });
    if (block) return refuse(ws, block.reason === 'update' ? 'update' : 'access');
    if (ws.readyState !== 1) return;
    const uid = String(user.id), old = GAMES.get(uid);
    if (old && old !== ws) { send(old, { t: 'err', e: 'busy' }); leave(old); old.close(); }   // one game per player, the newest one counts
    let code = String(m.code || '').toUpperCase();
    if (!CODE.test(code) || !same(m.key, keyOf(uid, code))) code = newCode();
    const r = room(code);
    r.game = ws; ws.role = 'game'; ws.code = code; ws.uid = uid; GAMES.set(uid, ws);
    send(ws, { t: 'code', code, key: keyOf(uid, code) }); count(r);
    for (const p of r.pages) send(p, { t: 'ok' });
  }

  function page(ws, m) {
    if (typeof m.code !== 'string') return refuse(ws, 'code');
    const code = m.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!CODE.test(code)) return refuse(ws, 'code');
    const r0 = ROOMS.get(code);
    if (!(r0 && r0.game) && (!mayTry(ws.ip) || ROOMS.size >= MAX_CODES)) return refuse(ws, 'slow');   // nobody can go through the codes
    const id = typeof m.id === 'string' ? m.id.slice(0, 16) : '';
    if (id && r0) for (const p of [...r0.pages]) if (p.pid === id) { leave(p); p.terminate(); }   // the same tab again after a change of the network: its old line is dead
    if (r0 && r0.pages.size >= MAX_PAGES) return refuse(ws, 'full');
    const r = room(code); r.pages.add(ws); ws.role = 'page'; ws.code = code; ws.pid = id;
    if (!r.game) return send(ws, { t: 'off' });   // the page waits, the game may come later
    send(ws, { t: 'ok' }); if (r.last) ws.send(r.last); count(r);
  }

  // at most four pictures a second go out, the newest one always does
  function state(r, d) {
    if (!d || typeof d !== 'object') return;
    try { r.last = JSON.stringify({ t: 's', d }); } catch { return; }   // nested too deep
    if (r.timer) return;
    const go = () => { r.timer = null; r.sent = Date.now(); for (const p of r.pages) if (p.readyState === 1 && p.bufferedAmount < 1e6) p.send(r.last); };
    const wait = r.sent + 250 - Date.now(); if (wait <= 0) go(); else r.timer = setTimeout(go, wait);
  }

  function action(ws, r, a) {
    const now = Date.now(); if (now - (ws.at || 0) > 1000) { ws.at = now; ws.an = 0; }
    if (++ws.an > 10 || !a || typeof a !== 'object' || typeof a.a !== 'string' || !Object.hasOwn(ACTIONS, a.a)) return;
    const out = { a: a.a };
    for (const k of ACTIONS[a.a]) { const v = a[k]; if (typeof v === 'boolean') out[k] = v; else if (typeof v === 'string') out[k] = v.slice(0, 40); }
    send(r.game, { t: 'a', a: out });
  }

  function leave(ws, bye) {
    const r = ws.code && ROOMS.get(ws.code); ws.code = '';
    if (!r) return;
    if (r.game === ws) {
      r.game = null; r.last = ''; clearTimeout(r.timer); r.timer = null;
      if (GAMES.get(ws.uid) === ws) GAMES.delete(ws.uid);
      for (const p of r.pages) send(p, { t: bye ? 'bye' : 'off' });   // the pages keep waiting under this code
    } else if (r.pages.delete(ws)) count(r);
    if (!r.game && !r.pages.size) ROOMS.delete(r.code);
  }

  wss.on('connection', ws => {
    ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
    const hello = setTimeout(() => { if (!ws.role) ws.terminate(); }, 10000);
    const onMessage = buf => {
      if (ws.role !== 'game' && ws.role !== 'wait' && buf.length > 4096) { ws.terminate(); return; }
      let m; try { m = JSON.parse(buf); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (!ws.role) {
        if (m.t === 'host') { ws.role = 'wait'; host(ws, m).catch(e => { console.warn('strips host', e.message); ws.close(); }); }
        else if (m.t === 'view') page(ws, m);
        return;
      }
      const r = ws.code && ROOMS.get(ws.code); if (!r) return;
      if (ws.role === 'game') { if (m.t === 's') state(r, m.d); else if (m.t === 'bye') { leave(ws, true); ws.close(); } }
      else if (ws.role === 'page' && m.t === 'a') action(ws, r, m.a);
    };
    ws.on('message', buf => { try { onMessage(buf); } catch (e) { console.warn('strips message', e.message); ws.terminate(); } });   // a malformed message must not end the server
    ws.on('close', () => { clearTimeout(hello); leave(ws); const n = (open.get(ws.ip) || 1) - 1; if (n > 0) open.set(ws.ip, n); else open.delete(ws.ip); });
  });
  setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch {} if (ws.role === 'page') send(ws, { t: 'k' }); }
    const now = Date.now(); for (const [ip, e] of tries) if (now - e.t > 60000) tries.delete(ip);
  }, 25000).unref();

  return {
    upgrade(req, sock, head) {
      const ip = ipOf(req), n = open.get(ip) || 0;
      if (n >= MAX_PER_IP) { sock.destroy(); return; }
      wss.handleUpgrade(req, sock, head, ws => { ws.ip = ip; open.set(ip, (open.get(ip) || 0) + 1); wss.emit('connection', ws, req); });
    },
    _size: () => ({ rooms: ROOMS.size, games: GAMES.size, sockets: wss.clients.size }),
  };
};
