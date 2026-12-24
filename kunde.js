/* /kunde/<Link>: Vorschau für Kunden. Bilder kommen verwürfelt an und werden nur gezeichnet, es gibt keine Bildadresse.
   Bildschirmfotos kann keine Webseite verhindern, dafür steckt das Wasserzeichen fest im Bild. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); }, esc = AS.esc, slug = location.pathname.split('/')[2] || '', api = '/api/kunde/' + slug, app = $('#app'), D = null, pix = {}, at = -1, eye, F = 'alle';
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
  function load() { return fetch(api).then(function (r) { if (r.status === 401) return login(); if (!r.ok) return login(say(r.status)); return r.json().then(function (j) { D = j; F = 'alle'; draw(); }); }).catch(function () { login(say(0)); }); }

  /* Ordner in der Reihenfolge vom Server, alles ohne Ordner ganz unten. Gibt es keine Ordner, bleibt es eine einzige Liste ohne Überschrift. */
  function groups(L) {
    var O = D.ordner || [], G = O.map(function (o) { return { id: o.id, name: o.name, zip: o.zip, L: L.filter(function (i) { return i.o === o.id; }) }; }).filter(function (g) { return g.L.length; }), rest = L.filter(function (i) { return !i.o; });
    if (rest.length) G.push({ id: 'rest', name: G.length ? T('Weiteres', 'More') : '', L: rest }); return G;
  }
  function pick(id) {
    F = id; app.querySelectorAll('.tabs button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.f === id); }); app.querySelectorAll('.grp').forEach(function (g) { g.hidden = id !== 'alle' && g.dataset.g !== id; });
    app.querySelectorAll('video').forEach(function (v) { if (v.closest('[hidden]')) v.pause(); });
  }
  function draw() {
    if (!D) return; $('#out').hidden = false; document.title = (D.title || D.name) + ' | AERA Studios Germany'; pix = {}; if (eye) eye.disconnect();
    var h = '<div class="w open"><h1>' + esc(D.title || D.name) + '</h1>' + (D.text ? '<p class="lead">' + esc(D.text) + '</p>' : '') + '</div>';
    if (D.frei) h += '<div class="dl"><div class="w"><h2>' + T('Deine Dateien', 'Your files') + '</h2>' + (D.zip ? '<a class="btn n" href="' + api + '/zip">' + T('Alles herunterladen, ', 'Download everything, ') + size(D.zip) + '</a>' : '') + groups(D.files).map(function (g) { return (g.name ? '<div class="dh"><h3>' + esc(g.name) + '</h3>' + (g.zip ? '<a href="' + api + '/zip/' + g.id + '">' + T('Ordner herunterladen, ', 'Download folder, ') + size(g.zip) + '</a>' : '') + '</div>' : '') + '<ul>' + g.L.map(function (f) { return '<li><span>' + esc(f.name) + '<small>' + size(f.size) + '</small></span><a href="' + api + '/d/' + f.id + '">' + T('Herunterladen', 'Download') + '</a></li>'; }).join('') + '</ul>'; }).join('') + '</div></div>';
    else if (D.wartet) h += '<div class="wait"><p class="w"><span>' + (D.wartet === 1 ? T('Deine fertige Datei liegt schon bereit. Sobald deine Zahlung da ist, kannst du sie genau hier herunterladen.', 'Your final file is ready. As soon as your payment has arrived, you can download it right here.') : T('Deine ' + D.wartet + ' fertigen Dateien liegen schon bereit. Sobald deine Zahlung da ist, kannst du sie genau hier herunterladen.', 'Your ' + D.wartet + ' final files are ready. As soon as your payment has arrived, you can download them right here.')) + '</span></p></div>';
    var G = groups(D.items); if (!G.some(function (g) { return g.id === F; })) F = 'alle';
    h += '<div class="w">' + (G.length > 1 ? '<div class="tabs" role="group" aria-label="' + T('Ordner', 'Folders') + '">' + [{ id: 'alle', name: T('Alle', 'All'), L: D.items }].concat(G).map(function (g) { return '<button type="button" data-f="' + g.id + '" aria-pressed="' + (g.id === F) + '">' + esc(g.name) + '<small>' + g.L.length + '</small></button>'; }).join('') + '</div>' : '')
      + G.map(function (g) { return '<section class="grp" data-g="' + g.id + '"' + (F === 'alle' || F === g.id ? '' : ' hidden') + '>' + (g.name ? '<h2>' + esc(g.name) + '</h2>' : '') + '<div class="shots">' + g.L.map(function (i) { return '<figure data-n="' + D.items.indexOf(i) + '"' + (i.w / i.h > 1.9 || D.items.length === 1 || (g.L.length === 1 && i.w / i.h > 1.3) ? ' class="voll"' : '') + '><div class="pic" style="aspect-ratio:' + i.w + '/' + i.h + '">' + (i.kind === 'video' ? '' : '<canvas></canvas><button type="button" class="lid" aria-label="' + esc((i.title || T('Entwurf', 'Draft')) + ', ' + T('groß ansehen', 'view large')) + '"></button>') + '</div>' + (i.title ? '<figcaption>' + esc(i.title) + '</figcaption>' : '') + '</figure>'; }).join('') + '</div></section>'; }).join('')
      + (D.items.length ? '' : '<p class="lead" style="padding-bottom:120px">' + T('Hier ist noch nichts zu sehen. Wir melden uns, sobald die ersten Entwürfe da sind.', 'Nothing to see yet. We will let you know as soon as the first drafts are here.') + '</p>') + '</div>';
    app.innerHTML = h; eye = new IntersectionObserver(function (L) { L.forEach(function (x) { if (x.isIntersecting) { eye.unobserve(x.target); fill(x.target); } }); }, { rootMargin: '600px' }); app.querySelectorAll('figure').forEach(function (f) { eye.observe(f); });
  }
  function bytes(i) {
    return fetch(api + '/v/' + i.id, { headers: { 'X-Kunde': '1' }, cache: 'no-store' }).then(function (r) { if (r.status === 401) { login(); throw 0; } if (!r.ok) throw 1; var k = r.headers.get('x-k').match(/../g).map(function (x) { return parseInt(x, 16); }), t = r.headers.get('x-t'); return r.arrayBuffer().then(function (b) { b = new Uint8Array(b); for (var n = 0; n < b.length; n++) b[n] ^= k[n & 31]; return new Blob([b], { type: t }); }); });
  }
  function paint(c, img, max) { var s = Math.min(1, max / Math.max(img.width, img.height)); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); }
  function fill(f) {
    var i = D.items[+f.dataset.n], p = f.querySelector('.pic');
    bytes(i).then(function (b) {
      if (i.kind === 'video') { var v = document.createElement('video'); v.controls = true; v.playsInline = true; v.loop = true; v.disablePictureInPicture = true; v.disableRemotePlayback = true; v.setAttribute('controlslist', 'nodownload noremoteplayback'); v.src = URL.createObjectURL(b); p.append(v); return; }
      pix[i.id] = b; return createImageBitmap(b).then(function (m) { paint(p.querySelector('canvas'), m, Math.min(1600, p.clientWidth * Math.min(2, devicePixelRatio || 1))); m.close(); });
    }).catch(function (e) { if (e === 0 || !p.isConnected) return; var m = document.createElement('div'); m.className = 'bad'; m.textContent = T('Das ließ sich nicht laden. Lade die Seite neu.', 'This could not be loaded. Please reload the page.'); p.append(m); });
  }

  /* Großansicht */
  var pics = function () { return D.items.map(function (i, n) { return i.kind === 'video' || (F !== 'alle' && (i.o || 'rest') !== F) ? -1 : n; }).filter(function (n) { return n >= 0; }); };
  function big(n) { var L = pics(), i = D.items[n], c = $('#vc'); at = n; $('#vt').textContent = i.title || ''; $('#vp').disabled = L[0] === n; $('#vn').disabled = L[L.length - 1] === n; c.width = c.height = 1; if (!$('#view').open) $('#view').showModal(); (pix[i.id] ? Promise.resolve(pix[i.id]) : bytes(i)).then(function (b) { pix[i.id] = b; return createImageBitmap(b); }).then(function (m) { if (at === n) paint(c, m, 1600); m.close(); }).catch(function () {}); }
  function step(d) { var L = pics(), n = L[L.indexOf(at) + d]; if (n != null) big(n); }
  $('#vx').onclick = function () { $('#view').close(); }; $('#vp').onclick = function () { step(-1); }; $('#vn').onclick = function () { step(1); };
  $('#view').addEventListener('keydown', function (e) { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
  app.addEventListener('click', function (e) { var t = e.target.closest('.tabs button'); if (t) return pick(t.dataset.f); var b = e.target.closest('.lid'); if (b) big(+b.closest('figure').dataset.n); });
  $('#out').onclick = function () { fetch(api + '/ende', { method: 'POST', headers: { 'X-Dsue': '1' } }).then(function () { login(); }); };

  ['contextmenu', 'dragstart', 'copy'].forEach(function (t) { document.addEventListener(t, function (e) { if (e.target.closest && e.target.closest('.pic,.view')) e.preventDefault(); }); });
  addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && /^[sp]$/i.test(e.key) && D) e.preventDefault(); });
  /* /kunde ohne Link: Das Passwort reicht, der Server findet den passenden Bereich. Ein eingefügter Link oder die ganze Nachricht geht auch. */
  function open(s) { slug = s; api = '/api/kunde/' + s; history.replaceState(null, '', '/kunde/' + s); }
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
