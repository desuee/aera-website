/* AERA flight strips on a tablet or phone: the page /aera/strips. The game sends the whole strip bay whenever it changes, this page
   draws it and sends back what is tapped: move a strip, select an aircraft, scratchpad, AUTO / MANUAL. Server: aera-strips-relay.js */
(function () {
  'use strict';
  const $ = s => document.querySelector(s), KEY = 'aera.strips.code', store = v => { try { if (v === undefined) return localStorage.getItem(KEY) || ''; if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (_) {} return ''; };
  let de = /^de/i.test(navigator.language || ''); try { const l = localStorage.getItem('lang'); if (l) de = l === 'de'; } catch (_) {}
  const TX = {
    title: ['Flugstreifen', 'Flight strips'], lead: ['Auf deinem Tablet oder Handy, live aus dem Spiel.', 'On your tablet or phone, live from the game.'],
    code: ['Code aus dem Spiel', 'Code from the game'], go: ['Verbinden', 'Connect'], auto: ['Auto', 'Auto'], man: ['Manuell', 'Manual'], ok: ['Übernehmen', 'Set'], cancel: ['Abbrechen', 'Cancel'],
    how: ['Starte im Spiel eine Schicht, öffne <b>STRIPS</b> in der Fensterleiste und dort <b>Tablet</b>. Da steht der Code. Oder scanne den QR-Code mit der Kamera.', 'Start a shift in the game, open <b>STRIPS</b> in the window bar and there <b>Tablet</b>. The code is shown there. Or scan the QR code with your camera.'],
    busy: ['Verbinde …', 'Connecting …'], bad: ['Der Code hat 6 Zeichen, zum Beispiel K7QPX9.', 'The code has 6 characters, for example K7QPX9.'], never: ['Im Code kommen 0, O, 1 und I nicht vor. Schau noch einmal ins Spiel.', 'The code never contains 0, O, 1 or I. Check it in the game.'],
    wait: ['Mit dem Code {c} ist gerade kein Spiel verbunden. Prüfe den Code im Spiel oder lass die Seite offen: Sie verbindet sich, sobald das Spiel da ist.', 'No game is connected with the code {c} right now. Check the code in the game, or leave this page open: it connects as soon as the game is there.'],
    full: ['Mit diesem Code sind schon 4 Geräte verbunden. Sobald eins frei wird, geht es hier weiter.', 'Four devices are already connected with this code. It continues here as soon as one of them leaves.'], slow: ['Zu viele Versuche. In einer Minute geht es weiter.', 'Too many attempts. Trying again in a minute.'],
    net: ['Keine Verbindung zum AERA-Server. Neuer Versuch läuft.', 'No connection to the AERA server. Trying again.'], off: ['Verbindung zum Spiel verloren. Sobald es wieder da ist, geht es weiter.', 'Lost the connection to the game. It continues as soon as the game is back.'],
    bye: ['Im Spiel ausgeschaltet, oder es gibt dort einen neuen Code.', 'Switched off in the game, or there is a new code.'], other: ['Code eingeben', 'Enter a code'], hold: ['Streifen halten und ziehen', 'Hold a strip and drag it'], idle: ['Warte auf die nächste Schicht', 'Waiting for the next shift'], paused: ['Pause', 'Paused'], pad: ['Notiz', 'Note'], quit: ['Trennen', 'Disconnect'], fs: ['Vollbild', 'Full screen'], move: ['Nach', 'To'],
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
  const pair = $('#pair'), live = $('#live'), bays = $('#bays'), clean = v => String(v || '').replace(/^.*#/, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);   // a pasted link counts too
  const ID = Math.random().toString(36).slice(2, 12); let heard = 0;   // one id per tab, so the server knows its old line after a change of the network
  const say = (k, bad) => { const m = $('#msg'); m.textContent = k ? t(k).replace('{c}', code.slice(0, 3) + ' ' + code.slice(3)) : ''; m.classList.toggle('bad', !!bad); };
  const lost = k => { const e = $('#lost'); e.hidden = !k; live.classList.toggle('dim', !!k); if (!k) return; e.textContent = t(k); if (k === 'bye') { const b = el('button', '', t('other')); b.onclick = () => { leave(); $('#code').value = ''; $('#code').focus(); }; e.append(b); } };
  const status = k => { if (D) lost(k); else say(k); };
  const up = () => on && !!ws && ws.readyState === 1 && navigator.onLine !== false;
  const send = o => { if (up()) ws.send(JSON.stringify({ t: 'a', a: o })); };
  const down = () => { if (up()) return false; if ($('#lost').hidden) lost('net'); const e = $('#lost'); e.classList.remove('hit'); void e.offsetWidth; e.classList.add('hit'); draw(); return true; };   // no line: nothing is shown as done that the game never hears of
  function close() { clearTimeout(timer); on = false; if (ws) { const w = ws; ws = null; w.onclose = w.onmessage = w.onopen = null; try { w.close(); } catch (_) {} } }
  function retry(s) { clearTimeout(timer); timer = setTimeout(connect, s * 1000); }
  function connect() {
    close(); if (!code) return;
    const w = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/aera/strips/ws');
    setTimeout(() => { if (ws === w && !w.heard) w.close(); }, 10000);   // a line that never answers: give up and try again
    w.onopen = () => w.send(JSON.stringify({ t: 'view', code, id: ID }));
    w.onmessage = e => {
      w.heard = true; heard = Date.now(); let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.t === 'ok') { tries = 0; on = true; store(code); if (location.hash && clean(location.hash) !== code) { history.replaceState(null, '', '#' + code); link(code); } if (D) lost(''); else say('busy'); }
      else if (m.t === 's' && m.d) { on = true; state(m.d); lost(''); }
      else if (m.t === 'off' || m.t === 'bye') { tries = 0; on = false; if (D) lost(m.t); else say('wait'); }
      else if (m.t === 'err') { close(); if (m.e === 'slow') { status('slow'); retry(61); } else if (m.e === 'full') { status('full'); retry(20); } else { leave(); say('bad', true); } }
    };
    w.onclose = () => { if (ws !== w) return; ws = null; on = false; status('net'); retry(Math.min(15, 1 << Math.min(4, tries++))); };
  }
  function start(c) { code = clean(c); if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) { const k = code.length === 6 ? 'never' : 'bad'; close(); code = ''; say(k, true); return false; } tries = 0; say('busy'); connect(); return true; }
  function leave() { close(); drop(); code = ''; D = null; store(''); pair.hidden = false; live.hidden = true; $('#pad').hidden = true; if (location.hash) history.replaceState(null, '', location.pathname); say(''); awake(); }
  document.addEventListener('visibilitychange', () => {   // the tablet was asleep: its connection is dead even if nobody told it
    if (document.hidden) { hid = Date.now(); return; }
    awake(); if (code && (!ws || Date.now() - hid > 10000)) connect();
  });
  addEventListener('online', () => { if (code) connect(); }); addEventListener('offline', () => { if (code) status('net'); });
  setInterval(() => { awake(); if (ws && ws.heard && !document.hidden && Date.now() - heard > 60000) { status('net'); connect(); } }, 5000);   // the server speaks every 25 s: a silent line is dead
  addEventListener('hashchange', () => { const c = clean(location.hash.slice(1)); if (c && c !== code) { D = null; pair.hidden = false; live.hidden = true; $('#code').value = c; start(c); } });

  // the screen stays on while there are strips, and for five minutes after the last ones
  let lock = null, asking = false, busyT = 0; const wanted = () => !live.hidden && !document.hidden && Date.now() - busyT < 3e5;
  async function awake() {
    if (asking) return; asking = true;
    try { if (wanted() && (!lock || lock.released)) lock = await navigator.wakeLock.request('screen'); if (!wanted() && lock) { const l = lock; lock = null; await l.release(); } } catch (_) {}
    asking = false;
  }

  // ---------- drawing
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function strip(s) {
    const e = el('article', 's'); e.tabIndex = 0; e.dataset.cs = s.cs; e.setAttribute('role', 'button'); e.setAttribute('aria-label', [s.cs, s.ty, s.arr ? s.ad : s.de, s.rw, s.std || s.lvl, s.st, s.n].filter(Boolean).join(', '));
    const A = el('div', 'a'), R = el('div', 'r'), W = el('div', 'w'), S = el('div', 't'), l = el('span');
    l.append((s.ty || '') + (s.wk && s.wk !== 'M' ? ' ' + s.wk : '')); if (s.sq) l.append(el('i', 'q', '  ' + s.sq)); l.style.whiteSpace = 'pre';
    A.append(el('b', '', s.cs), l);
    R.append(el('b', '', (s.arr ? s.ad : s.de) || ''), el('span', '', s.rte || ''));
    W.append(el('b', '', s.rw || ''), el('span', '', s.std || s.lvl || ''));
    if (/^[rby]$/.test(s.sc || '')) S.classList.add(s.sc);
    const n = el('button', 'n' + (String(s.n || '').length > 7 ? ' long' : ''), s.n || ''); n.setAttribute('aria-label', t('pad') + ' ' + s.cs); S.append(el('b', '', s.st || ''), n);
    e.append(el('i', 'h'), A, R, W, S); return e;
  }
  const NODES = new Map(); let shown = '';   // callsign → { e, j }
  function state(d) {
    if (!Array.isArray(d.bays)) return; D = d; if (d.bays.some(b => b.s && b.s.length)) { const was = wanted(); busyT = Date.now(); if (!was) awake(); }
    if (picked && Date.now() - pickT < 1500) d.sel = picked;   // a picture made before the tap
    if (drag && drag.on) return; draw();
  }
  function draw() {
    const d = D, first = live.hidden; if (!d) return;
    if ((d.lang === 'de') !== de && d.lang) { de = d.lang === 'de'; texts(); shown = ''; }
    if (first) { pair.hidden = true; live.hidden = false; awake(); }
    $('#pos').textContent = String(d.cs || 'AERA').replace(/_/g, ' '); $('#utc').textContent = d.utc || ''; $('#note').textContent = d.idle ? '' : d.paused ? t('paused') : hint ? t('hold') : ''; live.classList.toggle('paused', !!d.paused && !d.idle); live.classList.toggle('idle', !!d.idle); $('#idle').hidden = !d.idle;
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
        if (!n || n.j !== j) { const e = strip(s), foc = n && n.e === document.activeElement; if (n) { if (n.e === at) at = at.nextElementSibling; n.e.remove(); } n = { e, j, foc }; NODES.set(s.cs, n); }
        n.e.className = 's' + (s.arr ? ' arr' : '') + (s.own === 0 ? ' other' : '') + (s.em ? ' em' : '') + (s.cs === d.sel ? ' sel' : '') + (!first && was !== list ? ' new' : /\bnew\b/.test(n.e.className) && was === list ? ' new' : '');
        const foc = n.foc || (n.e !== at && n.e === document.activeElement); n.foc = false; if (n.e === at) at = at.nextElementSibling; else list.insertBefore(n.e, at); if (foc) n.e.focus({ preventScroll: true });
      }
    });
    for (const [cs, n] of NODES) if (!seen.has(cs)) { n.e.remove(); NODES.delete(cs); }
    if (first || d.idle) fresh = true; const i0 = fresh ? d.bays.findIndex(b => b.s.length) : -1; if (i0 >= 0) { fresh = false; bays.scrollLeft = i0 * colW(); tab(); }   // a phone shows one bay: a shift starts on one that has strips
    bar();
  }
  bays.addEventListener('animationend', e => e.target.classList.remove('new'));
  const find = cs => { for (const b of D ? D.bays : []) { const i = b.s.findIndex(s => s.cs === cs); if (i >= 0) return { b, i, s: b.s[i] }; } return null; };

  // ---------- actions
  let picked = '', pickT = 0, fresh = true;   // picked: the strip tapped on this device, the phone offers its bays
  let hint = false; try { hint = !localStorage.getItem('aera.strips.moved'); } catch (_) {}   // until the first strip was moved
  function select(cs) { if (down()) return; picked = picked === cs && D.sel === cs ? '' : cs; pickT = Date.now(); D.sel = cs; send({ a: 'sel', cs }); draw(); const n = picked && NODES.get(cs); if (n) n.e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  function move(cs, bay, before) {   // shown at once, the game confirms with its next picture
    const f = find(cs), to = D && D.bays.find(b => b.id === bay); if (!f || !to || before === cs) return draw(); if (down()) return;
    if (hint) { hint = false; try { localStorage.setItem('aera.strips.moved', '1'); } catch (_) {} }
    f.b.s.splice(f.i, 1); const i = before ? to.s.findIndex(s => s.cs === before) : -1; if (i < 0) to.s.push(f.s); else to.s.splice(i, 0, f.s);
    send({ a: 'move', cs, bay, before: before || '' }); draw();
  }
  let padCs = '';
  function pad(cs) { const f = find(cs); if (!f) return; padCs = cs; $('#pad label').textContent = cs; const i = $('#padT'); i.value = f.s.n || ''; $('#padM').textContent = ''; $('#pad').hidden = false; live.inert = true; i.focus(); i.select(); }
  function padX() { if ($('#pad').hidden) return; $('#pad').hidden = true; live.inert = false; const n = NODES.get(padCs); if (n) n.e.focus({ preventScroll: true }); }
  function padSet() { const f = find(padCs), n = $('#padT').value.toUpperCase().trim(); if (f && n !== (f.s.n || '')) { if (!up()) { $('#padM').textContent = t('net'); return; } f.s.n = n; send({ a: 'note', cs: padCs, n }); } padX(); draw(); }
  $('#pad form').addEventListener('submit', e => { e.preventDefault(); padSet(); });
  $('#padC').onclick = padX;
  $('#pad').addEventListener('click', e => { if (e.target.id === 'pad') padSet(); });   // a tap beside it keeps the note, as in the game
  $('#pad').addEventListener('keydown', e => { if (e.key === 'Escape') padX(); });
  const mode = a => { if (!!D.auto === a || down()) return; D.auto = a; send({ a: 'auto', on: a }); draw(); };   // the lit button does nothing: a switch sorts all strips again
  $('#auto').onclick = () => mode(true); $('#man').onclick = () => mode(false);
  $('#quit').onclick = () => { const c = code; leave(); $('#code').value = c; };
  if (document.fullscreenEnabled) { $('#full').hidden = false; $('#full').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }; }
  function bar() {
    const a = $('#act'), f = picked && D.sel === picked && find(picked); if (!f) { picked = ''; a.hidden = true; return; }
    a.textContent = ''; a.append(el('b', '', picked)); for (const b of D.bays) if (b !== f.b) { const k = el('button', '', tabName(b)); k.onclick = () => { const cs = picked; picked = ''; move(cs, b.id, ''); }; a.append(k); }
    a.hidden = false;
  }
  const colW = () => (bays.firstElementChild || bays).offsetWidth || 1;
  function tab() { const i = Math.round(bays.scrollLeft / colW()), n = Math.max(1, Math.round(bays.clientWidth / colW())); [...$('#tabs').children].forEach((k, j) => k.classList.toggle('on', j >= i && j < i + n)); }
  bays.addEventListener('scroll', tab, { passive: true }); addEventListener('resize', tab);
  $('#tabs').addEventListener('click', e => { const k = e.target.closest('[data-tab]'); if (k) bays.scrollTo({ left: [...k.parentElement.children].indexOf(k) * colW(), behavior: 'smooth' }); });
  bays.addEventListener('click', e => { if (moved) return; const s = e.target.closest('.s'); if (!s) return; if (e.target.closest('.n')) pad(s.dataset.cs); else select(s.dataset.cs); });
  bays.addEventListener('keydown', e => {   // Enter or space selects, the arrows move a strip to the next bay
    if (!e.target.classList.contains('s')) return; const cs = e.target.dataset.cs;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(cs); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const f = find(cs), b = f && D.bays[D.bays.indexOf(f.b) + (e.key === 'ArrowLeft' ? -1 : 1)]; if (b) move(cs, b.id, ''); }
  });

  // ---------- drag: the coloured holder at once, the rest of the strip after a short press or when it is pulled sideways; a mouse as soon as
  // it moves. A lifted strip gets a target only once the finger has moved, so a slow tap still selects
  let drag = null, moved = false, ghost = null, mark = null, raf = 0;
  function lift() {
    const r = drag.s.getBoundingClientRect(); drag.on = moved = true; clearTimeout(drag.t); drag.dx = drag.x - r.left; drag.dy = drag.y - r.top;
    ghost = drag.s.cloneNode(true); ghost.id = 'ghost'; ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px'; ghost.style.gridTemplateColumns = getComputedStyle(drag.s).gridTemplateColumns; document.body.append(ghost);
    // outside the bay the container query no longer applies: take the sizes over
    const A = drag.s.querySelectorAll('*'), B = ghost.querySelectorAll('*'); A.forEach((a, i) => { const c = getComputedStyle(a); for (const p of ['fontSize', 'fontStretch', 'paddingLeft', 'paddingRight', 'display']) B[i].style[p] = c[p]; });
    mark = el('div'); mark.id = 'mark'; mark.hidden = true; document.body.append(mark); drag.s.classList.add('gap'); if (navigator.vibrate) navigator.vibrate(12); aim(); raf = requestAnimationFrame(edge);
  }
  function aim() {   // where would it land?
    ghost.style.transform = `translate(${drag.x - drag.dx}px,${drag.y - drag.dy}px)`; if (!drag.mouse && !drag.go && Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 8) return; drag.go = true;
    const h = document.elementFromPoint(drag.x, drag.y), k = h && h.closest('[data-tab]'), sec = h && h.closest('.bay'), list = sec && sec.lastElementChild;
    document.querySelectorAll('.over').forEach(x => { if (x !== k && x !== list) x.classList.remove('over'); }); drag.to = null; mark.hidden = true;
    if (k) { k.classList.add('over'); drag.to = { bay: k.dataset.tab, before: '' }; return; }
    if (!list) return; list.classList.add('over');
    const all = [...list.children].filter(x => x !== drag.s); let next = null; for (const x of all) { const r = x.getBoundingClientRect(); if (drag.y < r.top + r.height / 2) { next = x; break; } }
    drag.to = { bay: list.dataset.list, before: next ? next.dataset.cs : '' };
    const L = list.getBoundingClientRect(), last = all[all.length - 1], y = next ? next.getBoundingClientRect().top - 4 : last ? last.getBoundingClientRect().bottom + 1 : L.top + 1;
    mark.hidden = y < L.top - 5 || y > L.bottom; mark.style.cssText += `;left:${L.left + 6}px;width:${L.width - 12}px;top:${y}px`; drag.list = list;
  }
  function edge(now) {   // a long bay scrolls while the strip is held at its edge, 420 px a second on every screen
    if (!drag || !drag.on) return; const l = drag.list, px = Math.min(20, (now - (drag.ft || now)) * .42); drag.ft = now; if (l && drag.go) { const r = l.getBoundingClientRect(), d = drag.y < r.top + 34 ? -px : drag.y > r.bottom - 34 ? px : 0; if (d && drag.x > r.left && drag.x < r.right) { const s = l.scrollTop; l.scrollTop += d; if (l.scrollTop !== s) aim(); } } raf = requestAnimationFrame(edge);
  }
  function drop(go) {
    const d = drag; if (!d) return; drag = null; clearTimeout(d.t); cancelAnimationFrame(raf); if (ghost) ghost.remove(); if (mark) mark.remove(); ghost = mark = null; d.s.classList.remove('gap'); document.querySelectorAll('.over').forEach(x => x.classList.remove('over'));
    if (!d.on) return; setTimeout(() => { moved = false; }, 60); if (go && !d.go) select(d.s.dataset.cs); else if (go && d.to) move(d.s.dataset.cs, d.to.bay, d.to.before); else if (D) draw();
  }
  bays.addEventListener('pointerdown', e => {
    if (e.button > 0 || drag) return; const s = e.target.closest('.s'); if (!s) return; moved = false; drag = { id: e.pointerId, s, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, mouse: e.pointerType === 'mouse' };
    if (e.target.closest('.n')) { if (!drag.mouse) drag = null; return; }
    if (!drag.mouse) { if (e.target.closest('.h')) lift(); else drag.t = setTimeout(() => { if (drag && !drag.on) lift(); }, 380); }
  });
  addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return; drag.x = e.clientX; drag.y = e.clientY; const far = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (!drag.on) { if (drag.mouse && far > 5) lift(); else if (!drag.mouse && far > 9) { if (bays.scrollWidth <= bays.clientWidth + 1 && Math.abs(drag.x - drag.x0) > 1.5 * Math.abs(drag.y - drag.y0)) lift(); else drop(false); } return; } aim();
  });
  addEventListener('pointerup', e => { if (drag && e.pointerId === drag.id) drop(true); });
  addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) drop(false); });
  document.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });   // a lifted strip moves, the bay does not scroll
  bays.addEventListener('contextmenu', e => e.preventDefault()); document.addEventListener('dragstart', e => e.preventDefault());

  // ---------- start: code from a new link (QR), else the last one that worked. A link that was used before (reload, icon on the home screen) does not
  // beat a newer code
  function link(v) { try { if (v === undefined) return localStorage.getItem('aera.strips.link') || ''; localStorage.setItem('aera.strips.link', v); } catch (_) {} return ''; }
  texts(); $('#code').addEventListener('focus', e => { const i = e.target; setTimeout(() => i.select()); });   // a new code replaces the old one
  $('#code').addEventListener('input', e => { say(''); const c = clean(e.target.value); if (c.length === 6 && c !== code) start(c); });
  $('#pair form').addEventListener('submit', e => { e.preventDefault(); $('#code').blur(); start($('#code').value); });
  const h0 = clean(location.hash), c0 = (h0 && h0 !== link() ? h0 : '') || clean(store()) || h0; if (h0) link(h0); if (c0) { $('#code').value = c0; start(c0); }
  window.STRIPS_PAGE = { get d() { return D; }, get on() { return on; } };
})();
