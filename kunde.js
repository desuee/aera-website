/* /kunde/<Link>: Vorschau für Kunden. Bilder kommen verwürfelt an und werden nur gezeichnet, es gibt keine Bildadresse.
   Bildschirmfotos kann keine Webseite verhindern, dafür steckt das Wasserzeichen fest im Bild. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); }, esc = AS.esc, slug = location.pathname.split('/')[2] || '', api = '/api/kunde/' + slug, app = $('#app'), D = null, pix = {}, at = -1, eye, F = '';
  var T = function (de, en) { return AS.lang() === 'en' ? en : de; }, size = function (n) { return n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toLocaleString(AS.lang() === 'en' ? 'en-GB' : 'de-DE', { maximumFractionDigits: n < 1e8 ? 1 : 0 }) + ' MB'; };
  if (/[?&]l=en\b/.test(location.search)) AS.set('en');

  function login(msg) {
    D = null; pix = {}; $('#out').hidden = true; if ($('#view').open) $('#view').close();
    app.innerHTML = '<div class="w gatebox"><div class="half"><div><h1>' + T('Deine Vorschau', 'Your preview') + '</h1><p class="lead" style="margin-top:26px">' + T('Dieser Bereich gehört nur dir. Gib das Passwort ein, das du von uns bekommen hast.', 'This area is yours alone. Enter the password we sent you.') + '</p></div><form class="fm" id="lf"><label>' + T('Passwort', 'Password') + '<input id="pw" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" required maxlength="60"></label><div class="send"><button class="btn" type="submit">' + T('Vorschau öffnen', 'Open preview') + '</button></div><p class="msg err" role="alert">' + esc(msg || '') + '</p></form></div></div>';
    $('#lf').addEventListener('submit', function (e) {
      e.preventDefault(); var b = this.querySelector('button'), m = this.querySelector('.msg'); b.disabled = true; m.textContent = '';
      fetch(api + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dsue': '1' }, body: JSON.stringify({ pw: $('#pw').value }) }).then(function (r) { if (r.ok) return load(); b.disabled = false; m.textContent = say(r.status); $('#pw').select(); }).catch(function () { b.disabled = false; m.textContent = say(0); });
    });
  }
  function say(s) { return s === 401 ? T('Das Passwort stimmt nicht. Kopier es am besten direkt aus unserer Nachricht.', 'That password is not right. It is best to copy it straight from our message.') : s === 429 ? T('Zu viele Versuche. Warte bitte 15 Minuten.', 'Too many attempts. Please wait 15 minutes.') : s === 410 ? T('Diese Vorschau ist abgelaufen. Schreib uns an kontakt@aerastudios.de, dann öffnen wir sie wieder.', 'This preview has expired. Write to kontakt@aerastudios.de and we will open it again.') : T('Keine Verbindung. Versuch es bitte noch mal.', 'No connection. Please try again.'); }
  function load() { return fetch(api).then(function (r) { if (r.status === 401) return login(); if (!r.ok) return login(say(r.status)); return r.json().then(function (j) { D = j; D.ordner = D.ordner || []; draw(); }); }).catch(function () { login(say(0)); }); }

  /* ---------- Ordner wie am PC: oben der Weg, darunter erst die Ordner, dann die Dateien. F = geöffneter Ordner, '' = ganz oben ---------- */
  var kids = function (up) { return D.ordner.filter(function (o) { return (o.up || '') === up; }); }, own = function (o) { return D.items.filter(function (i) { return (i.o || '') === o; }); };
  function all(o) { return kids(o).reduce(function (L, k) { return L.concat(all(k.id)); }, own(o)); }
  function way(o) { var L = [], x; while (o && L.length < 20 && (x = D.ordner.find(function (d) { return d.id === o; }))) { L.unshift(x); o = x.up || ''; } return L; }
  var many = function (n, a, b, c, d) { return n + ' ' + (n === 1 ? T(a, c) : T(b, d)); }, files = function (n) { return many(n, 'Datei', 'Dateien', 'file', 'files'); };
  var PLAY = '<svg class="play" viewBox="0 0 48 48" aria-hidden="true"><path fill="#fff" d="M0 0h48v48H0z"/><path fill="#07111f" d="M17 12v24l20-12z"/></svg>';

  function tile(o) {   // Ordner: Aus der Tasche schauen bis zu drei Bilder aus dem Inhalt
    var L = all(o.id), K = kids(o.id).length, P = L.filter(function (i) { return i.kind === 'img'; }).slice(0, 3), n = P.length || 1;
    return '<li><a class="fo" href="#' + o.id + '" data-o="' + o.id + '"><span class="map" aria-hidden="true"><i class="back"></i>' + (P.length ? P : [0]).map(function (i, x) { return '<i class="sheet s' + n + (x + 1) + '">' + (i ? '<canvas data-p="' + D.items.indexOf(i) + '"></canvas>' : PLAY) + '</i>'; }).join('') + '<i class="front"></i></span><b>' + esc(o.name) + '</b><small>' + (K ? many(K, 'Ordner', 'Ordner', 'folder', 'folders') + ', ' : '') + files(L.length) + '</small></a></li>';
  }
  function card(i) {
    var n = D.items.indexOf(i), t = i.title || i.name || T('Entwurf', 'Draft'), ext = i.kind === 'file' ? (i.name || '').split('.').pop().toUpperCase().slice(0, 5) : '';
    return '<li class="fi" data-n="' + n + '">' + (i.kind === 'file' ? '<div class="pic"><span class="ext">' + esc(ext) + '</span></div>' : '<div class="pic">' + (i.kind === 'video' ? PLAY : '<canvas></canvas>') + '<button type="button" class="lid" aria-label="' + esc(t + ', ' + (i.kind === 'video' ? T('abspielen', 'play') : T('ansehen', 'view'))) + '"></button></div>') + '<b>' + esc(t) + '</b>' + (i.size ? '<a class="get" href="' + api + '/d/' + i.id + '">' + T('Herunterladen', 'Download') + '<small>' + size(i.size) + '</small></a>' : '') + '</li>';
  }
  function draw(focus) {
    if (!D) return; $('#out').hidden = false; if (eye) eye.disconnect(); app.querySelectorAll('video').forEach(function (v) { URL.revokeObjectURL(v.src); });
    F = location.hash.slice(1); var W = way(F), here = W[W.length - 1], top = D.title || D.name; if (!here) F = ''; document.title = (here ? here.name + ', ' : '') + top + ' | AERA Studios Germany';
    var K = kids(F), L = own(F), zip = here ? here.zip : D.zip, up = W.length > 1 ? W[W.length - 2].id : '';
    var h = '<div class="w exp">' + (here ? '<nav class="way" aria-label="' + T('Wo du bist', 'Where you are') + '"><a class="up" href="#' + up + '" data-o="' + up + '">' + T('Zurück', 'Back') + '</a><ol><li><a href="#" data-o="">' + esc(top) + '</a></li>' + W.slice(0, -1).map(function (o) { return '<li><a href="#' + o.id + '" data-o="' + o.id + '">' + esc(o.name) + '</a></li>'; }).join('') + '<li aria-current="page">' + esc(here.name) + '</li></ol></nav>' : '')
      + '<div class="hd"><h1 tabindex="-1">' + esc(here ? here.name : top) + '</h1>' + (zip ? '<a class="btn" href="' + api + '/zip' + (here ? '/' + F : '') + '">' + (here ? T('Ordner herunterladen, ', 'Download folder, ') : T('Alles herunterladen, ', 'Download everything, ')) + size(zip) + '</a>' : '') + '</div>'
      + (!here && D.text ? '<p class="lead">' + esc(D.text) + '</p>' : '')
      + (D.frei ? (here ? '' : '<p class="state yes">' + T('Deine Zahlung ist da, danke! Alles lässt sich jetzt ohne Wasserzeichen herunterladen.', 'Your payment has arrived, thank you! You can now download everything without the watermark.') + '</p>') : D.wartet && !here ? '<p class="state">' + (D.wartet === 1 ? T('Vorschau mit Wasserzeichen. Deine fertige Datei liegt bereit und lässt sich hier herunterladen, sobald deine Zahlung da ist.', 'Preview with watermark. Your final file is ready and can be downloaded here as soon as your payment has arrived.') : T('Vorschau mit Wasserzeichen. Deine ' + D.wartet + ' fertigen Dateien liegen bereit und lassen sich hier herunterladen, sobald deine Zahlung da ist.', 'Preview with watermark. Your ' + D.wartet + ' final files are ready and can be downloaded here as soon as your payment has arrived.')) + '</p>' : '')
      + (K.length ? '<ul class="grid dirs" aria-label="' + T('Ordner', 'Folders') + '">' + K.map(tile).join('') + '</ul>' : '') + (L.length ? '<ul class="grid" aria-label="' + T('Dateien', 'Files') + '">' + L.map(card).join('') + '</ul>' : '')
      + (K.length || L.length ? '' : '<p class="lead">' + T('Hier ist noch nichts zu sehen. Wir melden uns, sobald die ersten Entwürfe da sind.', 'Nothing to see yet. We will let you know as soon as the first drafts are here.') + '</p>') + '</div>';
    app.innerHTML = h; if (focus) { scrollTo({ top: 0, behavior: 'instant' }); app.querySelector('h1').focus({ preventScroll: true }); }
    eye = new IntersectionObserver(function (E) { E.forEach(function (x) { if (x.isIntersecting) { eye.unobserve(x.target); fill(x.target); } }); }, { rootMargin: '400px' }); app.querySelectorAll('.fi .pic, .sheet canvas').forEach(function (f) { eye.observe(f); });
  }
  function go(o) { history.pushState(null, '', location.pathname + location.search + (o ? '#' + o : '')); draw(true); }
  addEventListener('popstate', function () { if (D) { if ($('#view').open) $('#view').close(); draw(true); } });

  function bytes(i) {
    return fetch(api + '/v/' + i.id, { headers: { 'X-Kunde': '1' }, cache: 'no-store' }).then(function (r) { if (r.status === 401) { login(); throw 0; } if (!r.ok) throw 1; var k = r.headers.get('x-k').match(/../g).map(function (x) { return parseInt(x, 16); }), t = r.headers.get('x-t'); return r.arrayBuffer().then(function (b) { b = new Uint8Array(b); for (var n = 0; n < b.length; n++) b[n] ^= k[n & 31]; return new Blob([b], { type: t }); }); });
  }
  var load1 = function (i) { return pix[i.id] || (pix[i.id] = bytes(i).catch(function (e) { delete pix[i.id]; throw e; })); };
  /* Nie größer als die echte Auflösung, sonst wird es unscharf. Nur ganz kleine Sachen wie Emojis dürfen bis 100 % CSS-Größe. */
  function fit(w, h, bw, bh) { var d = devicePixelRatio || 1, s = Math.min(bw / w, bh / h, Math.max(1 / d, Math.min(1, 320 / w))); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]; }
  function paint(c, m, bw, bh, cover) {   // genau so viele Bildpunkte, wie der Bildschirm an der Stelle hat
    var d = devicePixelRatio || 1, g = c.getContext('2d'), w = bw, h = bh; if (!cover) { var f = fit(m.width, m.height, bw, bh); w = f[0]; h = f[1]; c.style.width = w + 'px'; c.style.height = h + 'px'; }
    c.width = Math.round(w * d); c.height = Math.round(h * d); g.imageSmoothingQuality = 'high'; var s = Math.max(c.width / m.width, c.height / m.height); g.drawImage(m, (c.width - m.width * s) / 2, cover ? 0 : (c.height - m.height * s) / 2, m.width * s, m.height * s);
  }
  function clip(b, big) { var v = document.createElement('video'); v.playsInline = true; v.loop = true; v.disablePictureInPicture = true; v.disableRemotePlayback = true; v.setAttribute('controlslist', 'nodownload noremoteplayback'); if (big) v.controls = true; else { v.muted = true; v.preload = 'auto'; v.tabIndex = -1; v.setAttribute('aria-hidden', 'true'); } v.src = URL.createObjectURL(b) + (big ? '' : '#t=1'); return v; }
  function fill(p) {
    if (p.tagName === 'CANVAS') { load1(D.items[+p.dataset.p]).then(createImageBitmap).then(function (m) { if (p.isConnected) paint(p, m, p.clientWidth, p.clientHeight, true); m.close(); }).catch(function () {}); return; }
    var i = D.items[+p.closest('.fi').dataset.n]; if (i.kind === 'file') return;
    load1(i).then(function (b) {
      if (!p.isConnected) return; if (i.kind === 'video') { var v = clip(b), f = fit(i.w, i.h, p.clientWidth - 20, p.clientHeight - 20), t = p.parentNode; v.style.width = f[0] + 'px'; v.style.height = f[1] + 'px'; p.prepend(v); t.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') v.play().catch(function () {}); }); t.addEventListener('pointerleave', function () { v.pause(); }); return; }
      return createImageBitmap(b).then(function (m) { paint(p.querySelector('canvas'), m, p.clientWidth - 20, p.clientHeight - 20); m.close(); });
    }).catch(function (e) { if (e === 0 || !p.isConnected) return; var m = document.createElement('div'); m.className = 'bad'; m.textContent = T('Das ließ sich nicht laden. Lade die Seite neu.', 'This could not be loaded. Please reload the page.'); p.append(m); });
  }

  /* Großansicht: blättert durch die Dateien im geöffneten Ordner, Bilder und Videos */
  var row = function () { return own(F).filter(function (i) { return i.kind !== 'file'; }); }, V = $('#view'), stage = V.querySelector('.stage');
  function wipe() { stage.querySelectorAll('video').forEach(function (v) { v.pause(); URL.revokeObjectURL(v.src); v.remove(); }); }
  function big(n) {
    var L = row(), i = D.items[n], x = L.indexOf(i), c = $('#vc'), g = $('#vg'); at = n; wipe(); $('#vt').textContent = i.title || ''; $('#vz').textContent = L.length > 1 ? (x + 1) + ' ' + T('von', 'of') + ' ' + L.length : ''; $('#vp').disabled = !x; $('#vn').disabled = x === L.length - 1;
    g.hidden = !i.size; if (i.size) g.href = api + '/d/' + i.id; c.hidden = i.kind === 'video'; V.querySelector('.stage .lid').hidden = i.kind === 'video'; c.width = c.height = 1; if (!V.open) V.showModal();
    load1(i).then(function (b) { if (at !== n || !V.open) return; if (i.kind === 'video') { var v = clip(b, true), f = fit(i.w, i.h, stage.clientWidth, stage.clientHeight); v.style.width = f[0] + 'px'; v.style.height = f[1] + 'px'; stage.append(v); v.play().catch(function () {}); return; } return createImageBitmap(b).then(function (m) { if (at === n) paint(c, m, stage.clientWidth, stage.clientHeight); m.close(); }); }).catch(function () {});
  }
  function step(d) { var L = row(), i = L[L.indexOf(D.items[at]) + d]; if (i) big(D.items.indexOf(i)); }
  $('#vx').onclick = function () { V.close(); }; $('#vp').onclick = function () { step(-1); }; $('#vn').onclick = function () { step(1); };
  V.addEventListener('close', function () { wipe(); at = -1; }); V.addEventListener('keydown', function (e) { if (e.target.tagName === 'VIDEO') return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
  stage.addEventListener('click', function (e) { if (e.target === stage || e.target.className === 'lid') V.close(); });
  var rz, rw = innerWidth; addEventListener('resize', function () { if (innerWidth === rw && !V.open) return; rw = innerWidth; clearTimeout(rz); rz = setTimeout(function () { if (!D) return; if (V.open && D.items[at] && D.items[at].kind === 'img') big(at); else if (!V.open) draw(); }, 200); });
  app.addEventListener('click', function (e) { var a = e.target.closest('[data-o]'); if (a) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); return go(a.dataset.o); } var b = e.target.closest('.lid'); if (b) big(+b.closest('.fi').dataset.n); });
  $('#out').onclick = function () { fetch(api + '/ende', { method: 'POST', headers: { 'X-Dsue': '1' } }).then(function () { login(); }); };

  ['contextmenu', 'dragstart', 'copy'].forEach(function (t) { document.addEventListener(t, function (e) { if (e.target.closest && e.target.closest('.pic,.view')) e.preventDefault(); }); });
  addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && /^[sp]$/i.test(e.key) && D) e.preventDefault(); });
  /* /kunde ohne Link: Das Passwort reicht, der Server findet den passenden Bereich. Ein eingefügter Link oder die ganze Nachricht geht auch. */
  function open(s) { slug = s; api = '/api/kunde/' + s; history.replaceState(null, '', '/kunde/' + s + location.hash); }
  function door() {
    app.innerHTML = '<div class="w gatebox"><div class="half"><div><h1>' + T('Du bist Kunde?', 'Already a client?') + '</h1><p class="lead" style="margin-top:26px">' + T('Schön, dass du da bist. Gib dein Passwort ein, dann siehst du deine Entwürfe und Dateien.', 'Good to see you. Enter your password to see your drafts and files.') + '</p></div><form class="fm" id="lf"><label>' + T('Passwort', 'Password') + '<input id="pw" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" required maxlength="2000"></label><p class="hint">' + T('Es steht in unserer Nachricht an dich, zum Beispiel abcd-efgh-jkmn.', 'It is in the message we sent you, for example abcd-efgh-jkmn.') + '</p><div class="send"><button class="btn" type="submit">' + T('Öffnen', 'Open') + '</button></div><p class="msg err" role="alert"></p><p class="hint">' + T('Passwort verloren? Schreib an <a href="mailto:kontakt@aerastudios.de">kontakt@aerastudios.de</a>, dann bekommst du ein neues.', 'Lost your password? Write to <a href="mailto:kontakt@aerastudios.de">kontakt@aerastudios.de</a> and we will send you a new one.') + '</p></form></div></div>';
    $('#lf').addEventListener('submit', function (e) {
      e.preventDefault(); var v = $('#pw').value, b = this.querySelector('button'), m = this.querySelector('.msg'), L = v.match(/\/kunde\/([a-z0-9]{14})/), P = v.replace(/https?:\S+/g, '').match(/\b[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}\b/i);
      if (L && !P) { open(L[1]); return load(); }
      b.disabled = true; m.textContent = '';
      fetch('/api/kunde/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dsue': '1' }, body: JSON.stringify({ pw: P ? P[0] : v.slice(0, 60) }) }).then(function (r) { if (r.ok) return r.json().then(function (j) { open(j.slug); return load(); }); b.disabled = false; m.textContent = say(r.status); $('#pw').select(); }).catch(function () { b.disabled = false; m.textContent = say(0); });
    });
  }
  var ready = false; if (/^[a-z0-9]{14}$/.test(slug)) load().then(function () { ready = true; }); else { slug = ''; door(); ready = true; }
  AS.onLang(function () { if (ready) { if (D) draw(); else if (slug) login(); else door(); } });
})();
