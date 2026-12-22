/* AERA flight strips on a tablet or phone: the page /aera/strips. The game sends the whole strip bay whenever it changes, this page
   draws it and sends back what is tapped: move a strip, select an aircraft, scratchpad, AUTO / MANUAL. Server: aera-strips-relay.js */
(function () {
  'use strict';
  const $ = s => document.querySelector(s), KEY = 'aera.strips.code', store = v => { try { if (v === undefined) return localStorage.getItem(KEY) || ''; if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (_) {} return ''; };
  let de = /^de/i.test(navigator.language || ''); try { const l = localStorage.getItem('lang'); if (l) de = l === 'de'; } catch (_) {}
  const TX = {
    title: ['Flugstreifen', 'Flight strips'], lead: ['Auf deinem Tablet oder Handy, live aus dem Spiel.', 'On your tablet or phone, live from the game.'],
    code: ['Code aus dem Spiel', 'Code from the game'], go: ['Verbinden', 'Connect'], auto: ['Auto', 'Auto'], man: ['Manuell', 'Manual'], ok: ['Übernehmen', 'Set'], cancel: ['Abbrechen', 'Cancel'],
    how: ['Im Spiel: <b>STRIPS</b> in der Fensterleiste öffnen, dann <b>Tablet</b>. Dort steht der Code. Oder scanne den QR-Code mit der Kamera.', 'In the game: open <b>STRIPS</b> in the window bar, then <b>Tablet</b>. The code is shown there. Or scan the QR code with your camera.'],
    busy: ['Verbinde …', 'Connecting …'], bad: ['Der Code hat 6 Zeichen, zum Beispiel K7QPX9.', 'The code has 6 characters, for example K7QPX9.'],
    wait: ['Mit dem Code {c} ist gerade kein Spiel verbunden. Prüfe den Code im Spiel oder lass die Seite offen: Sie verbindet sich, sobald das Spiel da ist.', 'No game is connected with the code {c} right now. Check the code in the game, or leave this page open: it connects as soon as the game is there.'],
    full: ['Mit diesem Code sind schon 4 Geräte verbunden.', 'Four devices are already connected with this code.'], slow: ['Zu viele Versuche. In einer Minute geht es weiter.', 'Too many attempts. Trying again in a minute.'],
    net: ['Keine Verbindung zum AERA-Server. Neuer Versuch läuft.', 'No connection to the AERA server. Trying again.'], off: ['Verbindung zum Spiel verloren. Sobald es wieder da ist, geht es weiter.', 'Lost the connection to the game. It continues as soon as the game is back.'],
    bye: ['Im Spiel ausgeschaltet.', 'Switched off in the game.'], idle: ['Warte auf die nächste Schicht', 'Waiting for the next shift'], paused: ['Pause', 'Paused'], pad: ['Notiz', 'Note'], quit: ['Trennen', 'Disconnect'], fs: ['Vollbild', 'Full screen'], move: ['Nach', 'To'],
  };
  const BAY = { del: ['Freigabe', 'Clearance'], gnd: ['Boden', 'Ground'], rwy: ['Piste', 'Runway'], air: ['Abgeflogen, angekommen', 'Airborne, in'], pend: ['Angekündigt', 'Pending'], arr: ['Anflüge', 'Arrivals'], dep: ['Abflüge', 'Departures'], xfer: ['Übergeben', 'Transferred'] };
  const TAB = { air: ['Fertig', 'Done'] };   // short names for the tabs and the bar of a phone
  const t = k => TX[k][de ? 0 : 1], tabName = b => TAB[b.id] ? TAB[b.id][de ? 0 : 1] : bayName(b), bayName = b => BAY[b.id] ? BAY[b.id][de ? 0 : 1] : String(b.n || b.id);
  function texts() {
    document.documentElement.lang = de ? 'de' : 'en';
    for (const e of document.querySelectorAll('[data-t]')) { if (e.dataset.t === 'how') e.innerHTML = t('how'); else e.textContent = t(e.dataset.t); }
    $('#quit').title = t('quit'); $('#quit').setAttribute('aria-label', t('quit')); $('#full').title = t('fs'); $('#full').setAttribute('aria-label', t('fs'));
  }

  // ---------- connection
  let ws = null, code = '', D = null, on = false, tries = 0, timer = 0, hid = 0;
  const pair = $('#pair'), live = $('#live'), bays = $('#bays'), clean = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const say = (k, bad) => { const m = $('#msg'); m.textContent = k ? t(k).replace('{c}', code.slice(0, 3) + ' ' + code.slice(3)) : ''; m.classList.toggle('bad', !!bad); };
  const lost = k => { const e = $('#lost'); e.hidden = !k; if (k) e.textContent = t(k); live.classList.toggle('dim', !!k); };
  const status = k => { if (D) lost(k); else say(k); };
  const send = o => { if (ws && ws.readyState === 1 && on) ws.send(JSON.stringify({ t: 'a', a: o })); };
  function close() { clearTimeout(timer); on = false; if (ws) { const w = ws; ws = null; w.onclose = w.onmessage = w.onopen = null; try { w.close(); } catch (_) {} } }
  function retry(s) { clearTimeout(timer); timer = setTimeout(connect, s * 1000); }
  function connect() {
    close(); if (!code) return;
    const w = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/aera/strips/ws');
    setTimeout(() => { if (ws === w && !w.heard) w.close(); }, 10000);   // a line that never answers: give up and try again
    w.onopen = () => w.send(JSON.stringify({ t: 'view', code }));
    w.onmessage = e => {
      w.heard = true; let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.t === 'ok') { tries = 0; on = true; store(code); if (D) lost(''); else say('busy'); }
      else if (m.t === 's' && m.d) { on = true; state(m.d); lost(''); }
      else if (m.t === 'off' || m.t === 'bye') { tries = 0; on = false; if (D) lost(m.t); else say('wait'); }
      else if (m.t === 'err') { close(); if (m.e === 'slow') { status('slow'); retry(61); } else { leave(); say(m.e === 'full' ? 'full' : 'bad', true); } }
    };
    w.onclose = () => { if (ws !== w) return; ws = null; on = false; status('net'); retry(Math.min(15, 1 << Math.min(4, tries++))); };
  }
  function start(c) { code = clean(c); if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) { code = ''; say('bad', true); return false; } tries = 0; say('busy'); connect(); return true; }
  function leave() { close(); drop(); code = ''; D = null; store(''); pair.hidden = false; live.hidden = true; $('#pad').hidden = true; if (location.hash) history.replaceState(null, '', location.pathname); say(''); awake(); }
  document.addEventListener('visibilitychange', () => {   // the tablet was asleep: its connection is dead even if nobody told it
    if (document.hidden) { hid = Date.now(); return; }
    awake(); if (code && (!ws || Date.now() - hid > 10000)) connect();
  });
  addEventListener('online', () => { if (code) connect(); });
  addEventListener('hashchange', () => { const c = clean(location.hash.slice(1)); if (c && c !== code) { D = null; pair.hidden = false; live.hidden = true; $('#code').value = c; start(c); } });

  // the screen stays on while strips are shown
  let lock = null; async function awake() { try { if (!live.hidden && !document.hidden) { if (!lock || lock.released) lock = await navigator.wakeLock.request('screen'); } else if (lock) { await lock.release(); lock = null; } } catch (_) {} }

  // ---------- drawing
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function strip(s) {
    const e = el('article', 's'); e.tabIndex = 0; e.dataset.cs = s.cs;
    const A = el('div', 'a'), R = el('div', 'r'), W = el('div', 'w'), S = el('div', 't'), l = el('span');
    l.append((s.ty || '') + (s.wk && s.wk !== 'M' ? ' ' + s.wk : '')); if (s.sq) l.append(el('i', 'q', '  ' + s.sq)); l.style.whiteSpace = 'pre';
    A.append(el('b', '', s.cs), l);
    R.append(el('b', '', (s.arr ? s.ad : s.de) || ''), el('span', '', s.rte || ''));
    W.append(el('b', '', s.rw || ''), el('span', '', s.std || s.lvl || ''));
    if (/^[rby]$/.test(s.sc || '')) S.classList.add(s.sc);
    const n = el('button', 'n', s.n || ''); n.setAttribute('aria-label', t('pad') + ' ' + s.cs); S.append(el('b', '', s.st || ''), n);
    e.append(el('i', 'h'), A, R, W, S); return e;
  }
  const NODES = new Map(); let shown = '';   // callsign → { e, j }
  function state(d) { if (!Array.isArray(d.bays)) return; D = d; if (drag && drag.on) return; draw(); }
  function draw() {
    const d = D, first = live.hidden; if (!d) return;
    if ((d.lang === 'de') !== de && d.lang) { de = d.lang === 'de'; texts(); shown = ''; }
    if (first) { pair.hidden = true; live.hidden = false; awake(); }
    $('#pos').textContent = String(d.cs || 'AERA').replace(/_/g, ' '); $('#utc').textContent = d.utc || ''; $('#note').textContent = d.paused && !d.idle ? t('paused') : ''; live.classList.toggle('paused', !!d.paused && !d.idle); live.classList.toggle('idle', !!d.idle); $('#idle').hidden = !d.idle;
    $('#auto').classList.toggle('on', !!d.auto); $('#man').classList.toggle('on', !d.auto); $('#auto').setAttribute('aria-pressed', !!d.auto); $('#man').setAttribute('aria-pressed', !d.auto);
    const ids = d.bays.map(b => b.id).join();
    if (ids !== shown) {   // another position with other bays
      shown = ids; NODES.clear(); bays.textContent = ''; $('#tabs').textContent = '';
      for (const b of d.bays) {
        const s = el('section', 'bay'), h = el('h2', '', bayName(b)), l = el('div', 'list'); s.dataset.bay = l.dataset.list = b.id; h.append(el('span', '', '0')); s.append(h, l); bays.append(s);
        const k = el('button', '', tabName(b)); k.dataset.tab = b.id; k.prepend(el('b', '', '0')); $('#tabs').append(k);
      }
      tab();
    }
    const seen = new Set();
    d.bays.forEach((b, i) => {
      const sec = bays.children[i], list = sec.lastElementChild; let at = list.firstElementChild;
      sec.firstElementChild.lastElementChild.textContent = $('#tabs').children[i].firstElementChild.textContent = b.s.length;
      for (const s of b.s) {
        if (!s || !s.cs || seen.has(s.cs)) continue; seen.add(s.cs);
        const j = JSON.stringify(s) + de; let n = NODES.get(s.cs); const was = n && n.e.parentElement;
        if (!n || n.j !== j) { const e = strip(s); if (n) { if (n.e === at) at = at.nextElementSibling; n.e.remove(); } n = { e, j }; NODES.set(s.cs, n); }
        n.e.className = 's' + (s.arr ? ' arr' : '') + (s.own === 0 ? ' other' : '') + (s.em ? ' em' : '') + (s.cs === d.sel ? ' sel' : '') + (!first && was !== list ? ' new' : /\bnew\b/.test(n.e.className) && was === list ? ' new' : '');
        if (n.e === at) at = at.nextElementSibling; else list.insertBefore(n.e, at);
      }
    });
    for (const [cs, n] of NODES) if (!seen.has(cs)) { n.e.remove(); NODES.delete(cs); }
    if (first) { const i = d.bays.findIndex(b => b.s.length); if (i > 0) { bays.scrollLeft = i * bays.clientWidth; tab(); } }   // a phone shows one bay: open one that has strips
    bar();
  }
  bays.addEventListener('animationend', e => e.target.classList.remove('new'));
  const find = cs => { for (const b of D ? D.bays : []) { const i = b.s.findIndex(s => s.cs === cs); if (i >= 0) return { b, i, s: b.s[i] }; } return null; };

  // ---------- actions
  let picked = '';   // the strip tapped on this device: the phone offers its bays
  function select(cs) { picked = picked === cs && D.sel === cs ? '' : cs; D.sel = cs; send({ a: 'sel', cs }); draw(); }
  function move(cs, bay, before) {   // shown at once, the game confirms with its next picture
    const f = find(cs), to = D && D.bays.find(b => b.id === bay); if (!f || !to || before === cs) return draw();
    f.b.s.splice(f.i, 1); const i = before ? to.s.findIndex(s => s.cs === before) : -1; if (i < 0) to.s.push(f.s); else to.s.splice(i, 0, f.s);
    send({ a: 'move', cs, bay, before: before || '' }); draw();
  }
  let padCs = '';
  function pad(cs) { const f = find(cs); if (!f) return; padCs = cs; $('#pad label').textContent = cs; const i = $('#padT'); i.value = f.s.n || ''; $('#pad').hidden = false; i.focus(); i.select(); }
  $('#pad form').addEventListener('submit', e => { e.preventDefault(); const f = find(padCs), n = $('#padT').value.toUpperCase().trim(); if (f) f.s.n = n; send({ a: 'note', cs: padCs, n }); $('#pad').hidden = true; draw(); });
  $('#padC').onclick = () => { $('#pad').hidden = true; };
  $('#pad').addEventListener('click', e => { if (e.target.id === 'pad') $('#pad').hidden = true; });
  $('#padT').addEventListener('keydown', e => { if (e.key === 'Escape') $('#pad').hidden = true; });
  $('#auto').onclick = () => { D.auto = true; send({ a: 'auto', on: true }); draw(); };
  $('#man').onclick = () => { D.auto = false; send({ a: 'auto', on: false }); draw(); };
  $('#quit').onclick = () => { const c = code; leave(); $('#code').value = c; };
  if (document.fullscreenEnabled) { $('#full').hidden = false; $('#full').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }; }
  function bar() {
    const a = $('#act'), f = picked && D.sel === picked && find(picked); if (!f) { picked = ''; a.hidden = true; return; }
    a.textContent = ''; a.append(el('b', '', picked)); for (const b of D.bays) if (b !== f.b) { const k = el('button', '', tabName(b)); k.onclick = () => { const cs = picked; picked = ''; move(cs, b.id, ''); }; a.append(k); }
    a.hidden = false;
  }
  function tab() { const i = Math.round(bays.scrollLeft / (bays.clientWidth || 1)); [...$('#tabs').children].forEach((k, j) => k.classList.toggle('on', j === i)); }
  bays.addEventListener('scroll', tab, { passive: true }); addEventListener('resize', tab);
  $('#tabs').addEventListener('click', e => { const k = e.target.closest('[data-tab]'); if (k) bays.scrollTo({ left: [...k.parentElement.children].indexOf(k) * bays.clientWidth, behavior: 'smooth' }); });
  bays.addEventListener('click', e => { if (moved) return; const s = e.target.closest('.s'); if (!s) return; if (e.target.closest('.n')) pad(s.dataset.cs); else select(s.dataset.cs); });
  bays.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('s')) select(e.target.dataset.cs); });

  // ---------- drag: the coloured holder at once, the rest of the strip after a short press; a mouse as soon as it moves
  let drag = null, moved = false, ghost = null, mark = null, raf = 0;
  function lift() {
    const r = drag.s.getBoundingClientRect(); drag.on = moved = true; clearTimeout(drag.t); drag.dx = drag.x - r.left; drag.dy = drag.y - r.top;
    ghost = drag.s.cloneNode(true); ghost.id = 'ghost'; ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px'; ghost.style.gridTemplateColumns = getComputedStyle(drag.s).gridTemplateColumns; document.body.append(ghost);
    // outside the bay the container query no longer applies: take the sizes over
    const A = drag.s.querySelectorAll('*'), B = ghost.querySelectorAll('*'); A.forEach((a, i) => { const c = getComputedStyle(a); for (const p of ['fontSize', 'fontStretch', 'paddingLeft', 'paddingRight', 'display']) B[i].style[p] = c[p]; });
    mark = el('div'); mark.id = 'mark'; mark.hidden = true; document.body.append(mark); drag.s.classList.add('gap'); if (navigator.vibrate) navigator.vibrate(12); aim(); raf = requestAnimationFrame(edge);
  }
  function aim() {   // where would it land?
    ghost.style.transform = `translate(${drag.x - drag.dx}px,${drag.y - drag.dy}px)`;
    const h = document.elementFromPoint(drag.x, drag.y), k = h && h.closest('[data-tab]'), sec = h && h.closest('.bay'), list = sec && sec.lastElementChild;
    document.querySelectorAll('.over').forEach(x => { if (x !== k && x !== list) x.classList.remove('over'); }); drag.to = null; mark.hidden = true;
    if (k) { k.classList.add('over'); drag.to = { bay: k.dataset.tab, before: '' }; return; }
    if (!list) return; list.classList.add('over');
    const all = [...list.children].filter(x => x !== drag.s); let next = null; for (const x of all) { const r = x.getBoundingClientRect(); if (drag.y < r.top + r.height / 2) { next = x; break; } }
    drag.to = { bay: list.dataset.list, before: next ? next.dataset.cs : '' };
    const L = list.getBoundingClientRect(), last = all[all.length - 1], y = next ? next.getBoundingClientRect().top - 4 : last ? last.getBoundingClientRect().bottom + 1 : L.top + 1;
    mark.hidden = y < L.top - 5 || y > L.bottom; mark.style.cssText += `;left:${L.left + 6}px;width:${L.width - 12}px;top:${y}px`; drag.list = list;
  }
  function edge() {   // a long bay scrolls while the strip is held at its edge
    if (!drag || !drag.on) return; const l = drag.list; if (l) { const r = l.getBoundingClientRect(), d = drag.y < r.top + 34 ? -7 : drag.y > r.bottom - 34 ? 7 : 0; if (d && drag.x > r.left && drag.x < r.right) { const s = l.scrollTop; l.scrollTop += d; if (l.scrollTop !== s) aim(); } } raf = requestAnimationFrame(edge);
  }
  function drop(go) {
    const d = drag; if (!d) return; drag = null; clearTimeout(d.t); cancelAnimationFrame(raf); if (ghost) ghost.remove(); if (mark) mark.remove(); ghost = mark = null; d.s.classList.remove('gap'); document.querySelectorAll('.over').forEach(x => x.classList.remove('over'));
    if (!d.on) return; setTimeout(() => { moved = false; }, 60); if (go && d.to) move(d.s.dataset.cs, d.to.bay, d.to.before); else if (D) draw();
  }
  bays.addEventListener('pointerdown', e => {
    if (e.button > 0 || drag) return; const s = e.target.closest('.s'); if (!s) return; moved = false; drag = { id: e.pointerId, s, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, mouse: e.pointerType === 'mouse' };
    if (e.target.closest('.n')) { if (!drag.mouse) drag = null; return; }
    if (!drag.mouse) { if (e.target.closest('.h')) lift(); else drag.t = setTimeout(() => { if (drag && !drag.on) lift(); }, 230); }
  });
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return; drag.x = e.clientX; drag.y = e.clientY; const far = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (!drag.on) { if (drag.mouse && far > 5) lift(); else if (!drag.mouse && far > 9) drop(false); return; } aim();
  });
  addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) drop(true); });
  addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) drop(false); });
  document.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });   // a lifted strip moves, the bay does not scroll
  bays.addEventListener('contextmenu', e => e.preventDefault()); document.addEventListener('dragstart', e => e.preventDefault());

  // ---------- start: code from the link (QR), else the last one
  texts(); $('#code').addEventListener('input', e => { say(''); const c = clean(e.target.value); if (c.length === 6 && c !== code) start(c); });
  $('#pair form').addEventListener('submit', e => { e.preventDefault(); $('#code').blur(); start($('#code').value); });
  const c0 = clean(location.hash.slice(1)) || clean(store()); if (c0) { $('#code').value = c0; start(c0); }
  window.STRIPS_PAGE = { get d() { return D; }, get on() { return on; } };
})();
