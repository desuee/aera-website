/* /admin/kunden: ein Bereich je Kunde. Die Vorschau entsteht hier im Browser (kleiner, mit Wasserzeichen),
   das Original wandert getrennt hoch und bleibt gesperrt, bis der Kunde freigeschaltet ist. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s), esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = { list: [], id: '', make: false, pw: {}, ok: true, free: 0, q: [], busy: false, orig: true, mark: 'norm', sel: new Set(), to: '', sub: '' }, SIDE = 1600, VSIDE = 1280;
  const cur = () => S.list.find(k => k.id === S.id), size = n => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: n < 1e8 ? 1 : 0 }) + ' MB', day = t => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  let nt; const note = (t, bad) => { const e = $('#note'); e.textContent = t; e.className = bad ? 'bad' : ''; e.hidden = false; clearTimeout(nt); nt = setTimeout(() => { e.hidden = true; }, bad ? 9000 : 3500); };
  async function call(url, body) {
    const r = await fetch('/api/kunden' + url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dsue': '1' }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = '/admin/'; throw new Error('Du bist abgemeldet.'); } if (!r.ok) throw new Error(j.error || 'Der Server antwortet nicht (' + r.status + ').'); if (j.kunde) put(j.kunde); return j;
  }
  function put(k) { const n = S.list.findIndex(x => x.id === k.id); if (n < 0) S.list.unshift(k); else S.list[n] = k; }

  /* ---------- Ansicht ---------- */
  const state = k => k.over ? 'abgelaufen' : k.frei ? 'freigeschaltet' : k.items.length ? 'nur Vorschau' : 'noch leer';
  function draw() {
    $('#list').innerHTML = S.list.map(k => `<button type="button" data-a="open" data-id="${k.id}"${k.id === S.id && !S.make ? ' aria-current="true"' : ''}><b>${esc(k.name)}</b><span>${state(k)}, ${k.items.length === 1 ? '1 Eintrag' : k.items.length + ' Einträge'}</span></button>`).join('') || '<p class="mut">Noch kein Kunde.</p>';
    $('#free').textContent = S.ok && isFinite(S.free) && S.free ? 'Noch ' + (S.free / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' GB Platz auf dem Server' : '';
    const k = cur(), warn = S.ok ? '' : '<p class="err">Auf Railway fehlt das Volume (AERA_DATA_DIR). Ohne das kann ich hier nichts speichern.</p>';
    $('#main').innerHTML = warn + (S.make ? form({ lang: 'de' }) : k ? page(k) : '<h1>Kunden</h1><p class="mut" style="margin-top:10px;max-width:36em">Leg einen Kunden an und zieh deine Entwürfe rein. Er sieht sie mit eigenem Link und Passwort, immer mit Wasserzeichen. Nach der Zahlung schaltest du die Originale mit einem Klick frei.</p>'); queue(); bar();
  }
  const fields = (k, neu) => `<label>Name des Kunden<input name="name" maxlength="80" value="${esc(k.name)}" required></label><label>Projekt, steht groß auf der Seite<input name="title" maxlength="120" value="${esc(k.title)}" placeholder="Zum Beispiel: Logo und Banner"></label>${neu ? `<label>Sprache des Kunden<select name="lang"><option value="de">Deutsch</option><option value="en"${k.lang === 'en' ? ' selected' : ''}>Englisch</option></select></label>` : ''}<label>Sichtbar bis, leer heißt unbegrenzt<input type="date" name="until" value="${esc(k.until)}"></label><label class="full">Nachricht an den Kunden<textarea name="text" rows="3" maxlength="1500" placeholder="Freiwillig: Hier sind die ersten Entwürfe …">${esc(k.text)}</textarea></label>`;
  const form = k => `<h1>Neuer Kunde</h1><form class="f" data-f="make" style="margin-top:24px">${fields(k, true)}<div class="full row"><button class="b p">Anlegen</button><button type="button" class="b" data-a="cancel">Abbrechen</button></div></form>`;
  const link = k => location.origin + '/kunde/' + k.slug + (k.lang === 'en' ? '?l=en' : '');
  function mail(k) {
    const pw = S.pw[k.id], en = k.lang === 'en', P = pw ? '\n' + (en ? 'Password: ' : 'Passwort: ') + pw : '';
    if (k.frei) return en ? `Hi,\n\nyour payment has arrived, thank you! You can now download all files here:\n${link(k)}${P || '\nThe password is the same as before.'}\n\nLost the link? The password alone also works at aerastudios.de/kunde.\n\nBest regards\nAERA Studios Germany` : `Hallo,\n\ndeine Zahlung ist da, vielen Dank! Hier kannst du jetzt alle Dateien herunterladen:\n${link(k)}${P || '\nDas Passwort ist dasselbe wie vorher.'}\n\nLink verlegt? Auf aerastudios.de/kunde reicht auch das Passwort allein.\n\nViele Grüße\nAERA Studios Germany`;
    return en ? `Hi,\n\nhere is your private preview:\n${link(k)}${P}\n\nThe pictures carry a watermark. As soon as your payment has arrived, I will unlock the final files for download on the same page.\n\nLost the link? The password alone also works at aerastudios.de/kunde.\n\nBest regards\nAERA Studios Germany` : `Hallo,\n\nhier ist deine private Vorschau:\n${link(k)}${P}\n\nDie Bilder haben noch ein Wasserzeichen. Sobald deine Zahlung da ist, schalte ich die fertigen Dateien auf derselben Seite zum Herunterladen frei.\n\nLink verlegt? Auf aerastudios.de/kunde reicht auch das Passwort allein.\n\nViele Grüße\nAERA Studios Germany`;
  }
  const SUBS = ['Posts', 'Stories', 'Reels', 'TikTok'], DEEP = 5, kids = (k, up) => k.ordner.filter(d => d.up === up), path = (k, d) => { const L = []; for (; d && L.length < 20; d = k.ordner.find(x => x.id === d.up)) L.unshift(d.name); return L.join(' / '); }, within = (k, id) => [id, ...kids(k, id).flatMap(d => within(k, d.id))];
  const WISH = { de: ['Logos', 'Videos', 'Animiert', 'Social Media', 'Druck'], en: ['Logos', 'Videos', 'Animated', 'Social Media', 'Print'] };
  const card = (k, i, n, L) => `<div class="it" data-item="${i.id}"><div class="pic">${i.kind === 'img' ? `<img src="/api/kunden/${k.id}/v/${i.id}" alt="" loading="lazy">` : i.kind === 'video' ? `<video src="/api/kunden/${k.id}/v/${i.id}" muted controls preload="metadata"></video>` : `<span>${esc((i.orig ? i.orig.name.split('.').pop() : 'Datei').toUpperCase().slice(0, 6))}</span>`}</div><div class="in"><label>Titel<input data-title maxlength="120" value="${esc(i.title)}"></label><p class="mut">${i.orig ? 'Original: ' + esc(i.orig.name) + ', ' + size(i.orig.size) + (i.orig.dl ? ', geladen' : '') : 'Kein Original dabei'}</p>${k.ordner.length ? `<label class="ck" style="font-size:15px"><input type="checkbox" data-sel${S.sel.has(i.id) ? ' checked' : ''}><span>Zum Verschieben auswählen</span></label>` : ''}<div class="row"><button type="button" class="b" data-a="up" aria-label="Nach vorn"${n ? '' : ' disabled'}>Früher</button><button type="button" class="b" data-a="down" aria-label="Nach hinten"${n < L.length - 1 ? '' : ' disabled'}>Später</button><button type="button" class="b" data-a="del" data-sure="Wirklich?">Löschen</button></div></div></div>`;
  const count = n => n === 1 ? '1 Datei' : n + ' Dateien';
  const grid = (k, L) => `<div class="items">${L.map((i, n) => card(k, i, n, L)).join('')}</div>`;
  const make = (k, up, names) => `<div class="mk"${up ? '' : ' id="mk"'}><p><b>${up ? 'Unterordner anlegen' : 'Ordner anlegen'}</b></p><div class="row">${names.filter(w => !kids(k, up).some(d => d.name.toLowerCase() === w.toLowerCase())).map(w => `<button type="button" class="b" data-a="mk" data-n="${esc(w)}">${esc(w)}</button>`).join('')}<form class="row" data-f="ordner"><input name="name" maxlength="60" placeholder="Eigener Name" aria-label="${up ? 'Name des Unterordners' : 'Eigener Ordnername'}" required><button class="b p">Anlegen</button></form></div></div>`;
  function folder(k, d, n, sib, lv) {
    const L = k.items.filter(i => i.o === d.id), C = kids(k, d.id), W = within(k, d.id), all = k.items.filter(i => W.includes(i.o)).length, to = k.ordner.filter(x => !W.includes(x.id));
    return `<div class="dir" data-dir="${d.id}"><div class="dh"><input data-dirname maxlength="60" value="${esc(d.name)}" aria-label="Name des Ordners"><span class="mut">${count(all)}</span><div class="row"><button type="button" class="b p" data-a="pick">Dateien dazu</button>${lv < DEEP ? `<button type="button" class="b" data-a="sub" aria-expanded="${S.sub === d.id}">Unterordner</button>` : ''}<button type="button" class="b" data-a="dup" aria-label="${esc(d.name)} nach oben"${n ? '' : ' disabled'}>Hoch</button><button type="button" class="b" data-a="ddown" aria-label="${esc(d.name)} nach unten"${n < sib.length - 1 ? '' : ' disabled'}>Runter</button>${to.length ? `<select data-up aria-label="${esc(d.name)} verschieben nach"><option value="-">Verlegen nach …</option>${d.up ? '<option value="">Oberste Ebene</option>' : ''}${to.filter(x => x.id !== d.up).map(x => `<option value="${x.id}">${esc(path(k, x))}</option>`).join('')}</select>` : ''}<button type="button" class="b" data-a="ddel" data-sure="Entfernen, Dateien bleiben">Entfernen</button></div></div>${S.sub === d.id ? make(k, d.id, SUBS) : ''}${L.length ? grid(k, L) : C.length ? '' : '<p class="mut" style="margin-top:12px">Noch leer. Zieh Dateien hier rein. Der Kunde sieht den Ordner erst, wenn etwas drin ist.</p>'}${C.map((c, m) => folder(k, c, m, C, lv + 1)).join('')}</div>`;
  }
  function folders(k) {
    const T = kids(k, ''), rest = k.items.filter(i => !i.o);
    return make(k, '', WISH[k.lang === 'en' ? 'en' : 'de']) + T.map((d, n) => folder(k, d, n, T, 1)).join('')
      + (rest.length ? T.length ? `<div class="dir" data-dir=""><div class="dh"><h3>Ohne Ordner</h3><span class="mut">${count(rest.length)}, beim Kunden ganz unten unter „${k.lang === 'en' ? 'More' : 'Weiteres'}“</span></div>${grid(k, rest)}</div>` : grid(k, rest) : '');
  }
  function bar() { const k = cur(), e = $('#bar'), n = k && !S.make ? k.items.filter(i => S.sel.has(i.id)).length : 0; e.hidden = !n; if (n) e.innerHTML = `<b>${count(n)} ausgewählt</b><div class="row">${k.ordner.map(d => `<button type="button" class="b" data-a="mv" data-o="${d.id}">${esc(path(k, d))}</button>`).join('')}<button type="button" class="b" data-a="mv" data-o="">Ohne Ordner</button><button type="button" class="b w" data-a="unsel">Auswahl aufheben</button></div>`; }
  function page(k) {
    const O = k.items.filter(i => i.orig), got = O.filter(i => i.orig.dl).length;
    return `<div class="head"><div><h1>${esc(k.name)}</h1><p class="mut" style="margin-top:6px">${k.over ? 'Seit dem ' + new Date(k.until).toLocaleDateString('de-DE') + ' nicht mehr sichtbar. ' : ''}${k.seen ? (k.seen === 1 ? '1 Mal' : k.seen + ' Mal') + ' angemeldet, zuletzt ' + day(k.last) : 'Der Kunde hat sich noch nicht angemeldet.'}</p></div><div class="row"><a class="b" href="${esc(link(k))}" target="_blank" rel="noopener">Kundenseite öffnen</a></div></div>
    <div class="gate${k.frei ? ' on' : ''}"><div><h3>${k.frei ? 'Downloads sind freigeschaltet' : 'Downloads sind gesperrt'}</h3><p class="mut">${k.frei ? 'Seit ' + day(k.freiAt) + '. ' + (O.length === 1 ? 'Der Kunde kann 1 Datei herunterladen' : 'Der Kunde kann ' + O.length + ' Dateien herunterladen') + ', ' + (got ? got + ' davon hat er schon.' : 'bisher hat er keine geladen.') : O.length ? (O.length === 1 ? '1 Original wartet' : O.length + ' Originale warten') + ' auf dem Server. Prüf erst, ob das Geld da ist.' : 'Noch kein Original hochgeladen.'}</p></div>${k.frei ? '<button type="button" class="b" data-a="lock">Wieder sperren</button>' : `<button type="button" class="b w" data-a="unlock" data-sure="Geld ist da, freischalten"${O.length ? '' : ' disabled'}>Bezahlt, Downloads freischalten</button>`}</div>
    <section><h2>Zugang</h2><div class="access" style="margin-top:14px"><div><p style="font-weight:700;font-size:15px;margin-bottom:6px">Sprache des Kunden</p><div class="row lg" role="group" aria-label="Sprache des Kunden"><button type="button" class="b" data-a="lang" data-l="de" aria-pressed="${k.lang !== 'en'}">Deutsch</button><button type="button" class="b" data-a="lang" data-l="en" aria-pressed="${k.lang === 'en'}">Englisch</button></div></div><label>Text zum Verschicken<textarea id="mail" rows="12" readonly>${esc(mail(k))}</textarea></label>${S.pw[k.id] ? '<p><b>Kopier den Text jetzt.</b> Das Passwort wird nur dieses eine Mal angezeigt.</p>' : '<p class="mut">Das Passwort ist verschlüsselt gespeichert und nicht mehr lesbar. Ist es weg, erstell ein neues.</p>'}<div class="row"><button type="button" class="b p" data-a="copy">Text kopieren</button><button type="button" class="b" data-a="pw" data-sure="Altes ungültig machen">Neues Passwort</button></div></div></section>
    <section><h2>Dateien</h2><p class="mut">Bilder, PDF und Videos bekommen automatisch eine Vorschau mit Wasserzeichen. Alles andere, zum Beispiel ZIP oder AI, sieht der Kunde erst nach dem Freischalten.</p>
      <div class="drop" id="drop"><h3>Dateien oder ganze Ordner hier reinziehen</h3><p class="mut" style="max-width:38em">Ein Ordner von deinem PC wird mit allen Unterordnern übernommen.</p><div class="row" style="justify-content:center"><button type="button" class="b p" data-a="pick">Dateien auswählen</button><button type="button" class="b" data-a="pickdir">Ganzen Ordner auswählen</button></div></div>
      <div class="opt"><label class="ck"><input type="checkbox" id="orig"${S.orig ? ' checked' : ''}><span>Original für den Download mit hochladen. Es bleibt gesperrt, bis du freischaltest.</span></label><label>Wasserzeichen<select id="mark"><option value="norm">Normal</option><option value="stark"${S.mark === 'stark' ? ' selected' : ''}>Kräftig</option></select></label></div><div class="q" id="q"></div>
      ${folders(k)}</section>
    <section><h2>Angaben</h2><form class="f" data-f="edit" style="margin-top:14px">${fields(k)}<div class="full row"><button class="b p">Speichern</button><button type="button" class="b" data-a="kill" data-sure="Alles endgültig löschen">Kunde und Dateien löschen</button></div></form></section>`;
  }

  /* ---------- Vorschau rechnen ---------- */
  function mark(g, w, h, name) {   // einmal quer über alles, hell mit dunklem Rand, damit es auf jedem Untergrund steht
    const strong = S.mark === 'stark', f = Math.max(13, Math.round(Math.max(w, h) / 40)), t = 'AERA STUDIOS   ' + name.toUpperCase() + '   ', dx = (g.font = '700 ' + f + 'px Arial, Helvetica, sans-serif', g.measureText(t).width), D = Math.hypot(w, h);
    g.save(); g.translate(w / 2, h / 2); g.rotate(-.42); g.lineWidth = Math.max(1, f / 14); g.lineJoin = 'round'; g.strokeStyle = 'rgba(7,17,31,' + (strong ? .5 : .3) + ')'; g.fillStyle = 'rgba(255,255,255,' + (strong ? .62 : .4) + ')';
    for (let y = -D / 2, r = 0; y < D / 2 + f; y += f * (strong ? 3 : 4), r++) for (let x = -D / 2 - (r % 2 ? dx / 2 : 0); x < D / 2; x += dx) { g.strokeText(t, x, y); g.fillText(t, x, y); } g.restore();
  }
  const fit = (w, h, m) => { const s = Math.min(1, m / Math.max(w, h)); return [Math.max(2, Math.round(w * s / 2) * 2), Math.max(2, Math.round(h * s / 2) * 2)]; };
  function ground(c) {   // durchsichtige Logos: helle auf Dunkelblau, dunkle auf Weiß
    const s = document.createElement('canvas'); s.width = s.height = 64; const g = s.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, 64, 64); const d = g.getImageData(0, 0, 64, 64).data; let a = 0, l = 0, hole = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 200) hole++; a += d[i + 3]; l += d[i + 3] * (.2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]); } return !hole ? '' : a && l / a > 150 ? '#07111f' : '#ffffff';
  }
  async function still(src, sw, sh, name) {
    const [w, h] = fit(sw, sh, SIDE), a = document.createElement('canvas'); a.width = w; a.height = h; const ga = a.getContext('2d'); ga.imageSmoothingQuality = 'high'; ga.drawImage(src, 0, 0, w, h);
    const bg = ground(a), c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = bg || '#fff'; g.fillRect(0, 0, w, h); g.drawImage(a, 0, 0); mark(g, w, h, name);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/webp', .84)); if (!blob) throw new Error('Das Bild ließ sich nicht umrechnen.'); return { blob: blob.type === 'image/webp' ? blob : await new Promise(ok => c.toBlob(ok, 'image/jpeg', .86)), w, h };
  }
  const asUrl = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
  async function svg(f) {   // ohne feste Größe zeichnen manche Browser nichts, also aus der viewBox nehmen
    const d = new DOMParser().parseFromString(await f.text(), 'image/svg+xml'), e = d.documentElement; if (e.nodeName !== 'svg') throw new Error('Das ist keine gültige SVG-Datei.'); const v = (e.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), num = x => /%/.test(x || '') ? 0 : parseFloat(x) || 0; let w = v[2] || num(e.getAttribute('width')) || 1000, h = v[3] || num(e.getAttribute('height')) || 1000; const s = SIDE / Math.max(w, h); w *= s; h *= s; e.setAttribute('width', w); e.setAttribute('height', h);
    const i = new Image(); i.src = await asUrl(new Blob([new XMLSerializer().serializeToString(d)], { type: 'image/svg+xml' })); await i.decode(); return [i, w, h];
  }
  /* Bewegtes wird in Echtzeit abgespielt und mit Wasserzeichen neu aufgenommen */
  async function record(w, h, paint, name, audio, run) {
    const type = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)); if (!type) throw new Error('Dein Browser kann keine Videos umrechnen. Nimm Chrome oder Edge.');
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), wm = document.createElement('canvas'); wm.width = w; wm.height = h; mark(wm.getContext('2d'), w, h, name);
    const frame = () => { paint(g); g.drawImage(wm, 0, 0); }; frame(); const st = c.captureStream(30); if (audio) audio.getAudioTracks().forEach(t => st.addTrack(t));
    const R = new MediaRecorder(st, { mimeType: type, videoBitsPerSecond: 3.5e6 }), parts = []; R.ondataavailable = e => e.data.size && parts.push(e.data); const end = new Promise((ok, no) => { R.onstop = ok; R.onerror = () => no(new Error('Die Aufnahme ist abgebrochen.')); });
    R.start(1000); const tick = setInterval(frame, 1000 / 30); try { await run(); } finally { clearInterval(tick); if (R.state !== 'inactive') R.stop(); } await end; return { blob: new Blob(parts, { type: type.split(';')[0] }), w, h };
  }
  async function video(f, name, say) {
    const v = document.createElement('video'); v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(f);
    try {
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('Dieses Video kann der Browser nicht lesen. Speichere es als MP4 (H.264).')); }); const [w, h] = fit(v.videoWidth, v.videoHeight, VSIDE), A = new AudioContext(), out = A.createMediaStreamDestination(); A.createMediaElementSource(v).connect(out); await A.resume();
      const r = await record(w, h, g => g.drawImage(v, 0, 0, w, h), name, out.stream, () => new Promise((ok, no) => { v.onended = ok; v.onerror = () => no(new Error('Das Video brach beim Abspielen ab.')); v.ontimeupdate = () => say('Vorschau wird aufgenommen, lass den Tab offen', v.currentTime / v.duration); v.play().catch(no); })); A.close(); return r;
    } finally { URL.revokeObjectURL(v.src); }
  }
  async function gif(f, name, say) {
    if (!window.ImageDecoder) return null; const D = new ImageDecoder({ data: await f.arrayBuffer(), type: 'image/gif' }); await D.tracks.ready; await D.completed; const n = D.tracks.selectedTrack.frameCount; if (n < 2) return null;
    const F = []; for (let i = 0; i < Math.min(n, 600); i++) { const { image } = await D.decode({ frameIndex: i }); F.push([await createImageBitmap(image), (image.duration || 1e5) / 1e3]); image.close(); } const [w, h] = fit(F[0][0].width, F[0][0].height, VSIDE), bg = ground(F[0][0]) || '#fff', one = F.reduce((a, x) => a + x[1], 0), total = one * Math.max(1, Math.ceil(2000 / one)), t0 = performance.now();
    return record(w, h, g => { let t = (performance.now() - t0) % one, i = 0; while (i < F.length - 1 && t >= F[i][1]) t -= F[i++][1]; g.fillStyle = bg; g.fillRect(0, 0, w, h); g.drawImage(F[i][0], 0, 0, w, h); }, name, null, () => new Promise(ok => { const s = performance.now(), T = setInterval(() => { const p = (performance.now() - s) / total; say('Vorschau wird aufgenommen, lass den Tab offen', p); if (p >= 1) { clearInterval(T); ok(); } }, 50); }));
  }
  const script = u => new Promise((ok, no) => { const s = document.createElement('script'); s.src = u; s.onload = ok; s.onerror = () => no(new Error('Das PDF-Modul lädt nicht.')); document.head.append(s); });
  async function* previews(f, name, say) {
    const x = f.name.split('.').pop().toLowerCase(), t = f.type;
    if (x === 'pdf' || t === 'application/pdf') { if (!window.pdfjsLib) { await script('/admin/pdf.min.js'); window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/admin/pdf.worker.min.js'; } const d = await window.pdfjsLib.getDocument({ data: await f.arrayBuffer(), isEvalSupported: false }).promise, n = Math.min(d.numPages, 40); for (let i = 1; i <= n; i++) { say('Seite ' + i + ' von ' + n, i / n); const p = await d.getPage(i), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: SIDE / Math.max(v0.width, v0.height) }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; yield { ...await still(c, c.width, c.height, name), page: n > 1 ? i : 0 }; } return; }
    if (x === 'svg' || t === 'image/svg+xml') { const [i, w, h] = await svg(f); yield await still(i, w, h, name); return; }
    if (x === 'gif') { const g = await gif(f, name, say); if (g) { yield g; return; } }
    if (/^video\//.test(t) || /^(mp4|mov|webm|m4v)$/.test(x)) { yield await video(f, name, say); return; }
    if (/^image\//.test(t) && !/photoshop/.test(t)) { let b; try { b = await createImageBitmap(f); } catch { throw new Error('Dieses Bildformat kann der Browser nicht lesen. Speichere es als JPG oder PNG.'); } yield await still(b, b.width, b.height, name); b.close(); }
  }

  /* ---------- Hochladen, eins nach dem anderen ---------- */
  const send = (k, art, blob, o, say) => new Promise((ok, no) => {
    const x = new XMLHttpRequest(), q = new URLSearchParams({ art, ...o }); x.open('PUT', '/api/kunden/' + k + '/datei?' + q); x.setRequestHeader('X-Dsue', '1'); x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream'); x.upload.onprogress = e => say(art === 'vorschau' ? 'Vorschau wird hochgeladen' : 'Original wird hochgeladen', e.loaded / e.total);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { } if (x.status === 200) { put(j.kunde); ok(j); } else no(new Error(j.error || (x.status === 401 ? 'Du bist abgemeldet. Melde dich im Admin neu an.' : 'Hochladen fehlgeschlagen (' + x.status + ').'))); }; x.onerror = () => no(new Error('Die Verbindung ist abgebrochen.')); x.send(blob);
  });
  function queue() { const e = $('#q'); if (e) e.innerHTML = S.q.filter(j => j.k === S.id).map((j, n) => `<div class="${j.bad ? 'bad' : ''}"><b>${esc(j.f.name)}</b> ${esc(j.t)}${j.bad ? ` <button type="button" class="b" data-a="ack" data-n="${S.q.indexOf(j)}" style="min-height:32px;padding:4px 12px;margin-left:8px">Ok</button>` : `<i style="width:${Math.round((j.p || 0) * 100)}%"></i>`}</div>`).join(''); }
  const JUNK = /^(\.|~\$|thumbs\.db$|desktop\.ini$|__macosx$)/i;
  /* L: Dateien oder { f, on }, on = Ordner auf dem PC von oben nach unten, zum Beispiel ['Deutsch', 'Posts']. o: Ordner, in den alles kommt. */
  function take(L, o) { const k = cur(); if (!k) return; L = L.map(x => x instanceof File ? { f: x, on: x.webkitRelativePath ? x.webkitRelativePath.split('/').slice(0, -1) : [] } : x).filter(x => !JUNK.test(x.f.name) && !(x.f.webkitRelativePath || '').split('/').some(p => JUNK.test(p))); if (!L.length) return; for (const { f, on } of L) S.q.push({ k: k.id, name: k.name, f, on, o: o || '', t: 'wartet', orig: S.orig }); queue(); work(); }
  async function walk(e, on) {   // gezogene Ordner mit allem darin
    if (JUNK.test(e.name)) return []; if (e.isFile) return [{ f: await new Promise((ok, no) => e.file(ok, no)), on }];
    const R = e.createReader(), all = []; for (;;) { const part = await new Promise((ok, no) => R.readEntries(ok, no)); if (!part.length) break; all.push(...part); } all.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
    const out = []; for (const x of all) out.push(...await walk(x, [...on, e.name])); return out;
  }
  async function work() {
    if (S.busy) return; S.busy = true; let j;
    while ((j = S.q.find(x => !x.bad))) {
      const say = (t, p) => { j.t = t; j.p = p; queue(); }, base = j.f.name.replace(/\.[^.]+$/, ''); let first = '', n = 0;
      try {
        if (j.f.size > 500e6) throw new Error('ist größer als 500 MB.'); say('wird vorbereitet', 0);
        if (j.on.length) { const r = await call('/' + j.k + '/ordner', { pfad: j.on, up: j.o }); j.o = r.ordner; j.on = []; }
        for await (const v of previews(j.f, j.name, say)) { const r = await send(j.k, 'vorschau', v.blob, { w: v.w, h: v.h, ordner: j.o, title: base + (v.page ? ', Seite ' + v.page : '') }, say); first = first || r.item; n++; }
        if (j.orig || !n) await send(j.k, 'original', j.f, { name: j.f.name, ordner: j.o, title: base, ...(first ? { item: first } : {}) }, say); S.q.splice(S.q.indexOf(j), 1);
      } catch (e) { console.error(e); j.bad = true; j.t = e.message + (n ? ' Die Vorschau ist aber da.' : ''); }
      draw();
    } S.busy = false;
  }
  addEventListener('beforeunload', e => { if (S.busy) e.preventDefault(); });

  /* ---------- Bedienung ---------- */
  const A = {
    new: () => { S.make = true; draw(); $('[name=name]').focus(); }, cancel: () => { S.make = false; draw(); }, open: b => { S.id = b.dataset.id; S.make = false; S.sel.clear(); S.sub = ''; draw(); scrollTo(0, 0); }, pick: b => { S.to = dirAt(b); $('#file').click(); }, pickdir: () => $('#dir').click(),
    mk: async b => { await call('/' + S.id + '/ordner', { name: b.dataset.n, up: dirAt(b) }); draw(); note('Ordner „' + b.dataset.n + '“ ist angelegt.'); }, sub: b => { const d = dirAt(b); S.sub = S.sub === d ? '' : d; draw(); const i = S.sub && $(`[data-dir="${d}"] > .mk input`); if (i) i.focus({ preventScroll: true }); }, dup: b => edit(b, { move: -1 }), ddown: b => edit(b, { move: 1 }), ddel: b => edit(b, { weg: true }),
    mv: async b => { const r = await call('/' + S.id + '/verschieben', { items: [...S.sel], ordner: b.dataset.o }); S.sel.clear(); draw(); note(count(r.n) + ' verschoben.'); }, unsel: () => { S.sel.clear(); draw(); }, ack: b => { S.q.splice(+b.dataset.n, 1); queue(); },
    copy: async () => { const t = $('#mail'); try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); } note('Kopiert.'); },
    lang: async b => { await call('/' + S.id, { lang: b.dataset.l }); draw(); note(b.dataset.l === 'en' ? 'Text und Kundenseite sind jetzt auf Englisch.' : 'Text und Kundenseite sind jetzt auf Deutsch.'); },
    pw: async () => { const r = await call('/' + S.id + '/passwort', {}); S.pw[S.id] = r.pw; draw(); note('Neues Passwort. Das alte gilt nicht mehr.'); },
    unlock: async () => { await call('/' + S.id + '/freischalten', { frei: true }); draw(); note('Freigeschaltet. Schick dem Kunden jetzt den Text.'); }, lock: async () => { await call('/' + S.id + '/freischalten', { frei: false }); draw(); note('Wieder gesperrt.'); },
    up: b => item(b, { move: -1 }), down: b => item(b, { move: 1 }), del: b => item(b, { weg: true }),
    kill: async () => { const id = S.id; await call('/' + id + '/loeschen', {}); S.q = S.q.filter(j => j.k !== id); S.list = S.list.filter(k => k.id !== id); S.id = ''; draw(); note('Kunde und Dateien sind gelöscht.'); }
  };
  const dirAt = e => { const d = e.closest && e.closest('[data-dir]'); return d ? d.dataset.dir : ''; }, edit = async (b, o) => { await call('/' + S.id + '/ordner/' + dirAt(b), o); draw(); };
  const item = async (b, o) => { await call('/' + S.id + '/item/' + b.closest('[data-item]').dataset.item, o); draw(); };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
    if (b.dataset.sure && !b.dataset.on) { const t = b.textContent; b.dataset.on = '1'; b.textContent = b.dataset.sure; b.classList.add('red'); setTimeout(() => { if (b.isConnected) { delete b.dataset.on; b.textContent = t; b.classList.remove('red'); } }, 5000); return; }
    try { await A[b.dataset.a](b); } catch (x) { note(x.message, true); }
  });
  document.addEventListener('submit', async e => { e.preventDefault(); const f = e.target, d = Object.fromEntries(new FormData(f)); try { if (f.dataset.f === 'make') { const r = await call('', d); S.id = r.kunde.id; S.pw[S.id] = r.pw; S.make = false; note('Angelegt. Zieh jetzt deine Dateien rein.'); } else if (f.dataset.f === 'ordner') { await call('/' + S.id + '/ordner', { name: d.name, up: dirAt(f) }); note('Ordner ist angelegt.'); } else { await call('/' + S.id, d); note('Gespeichert.'); } draw(); } catch (x) { note(x.message, true); } });
  document.addEventListener('change', async e => { const t = e.target; if (t.id === 'file') { take([...t.files], S.to); t.value = ''; } else if (t.id === 'dir') { take([...t.files].sort((a, b) => a.webkitRelativePath.localeCompare(b.webkitRelativePath, 'de', { numeric: true }))); t.value = ''; } else if ('sel' in t.dataset) { S.sel[t.checked ? 'add' : 'delete'](t.closest('[data-item]').dataset.item); bar(); } else if ('up' in t.dataset) { if (t.value !== '-') try { await call('/' + S.id + '/ordner/' + dirAt(t), { up: t.value }); note('Ordner verschoben.'); } catch (x) { note(x.message, true); } draw(); } else if ('dirname' in t.dataset) { try { await call('/' + S.id + '/ordner/' + dirAt(t), { name: t.value }); note('Ordner umbenannt.'); } catch (x) { note(x.message, true); } draw(); } else if (t.id === 'orig') S.orig = t.checked; else if (t.id === 'mark') S.mark = t.value; else if ('title' in t.dataset) { try { await call('/' + S.id + '/item/' + t.closest('[data-item]').dataset.item, { title: t.value }); note('Titel gespeichert.'); } catch (x) { note(x.message, true); } } });
  const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files'), lit = t => document.querySelectorAll('.over').forEach(x => x !== t && x.classList.remove('over'));
  addEventListener('dragover', e => { if (!files(e)) return; e.preventDefault(); const t = (e.target.closest && e.target.closest('[data-dir]')) || $('#drop'); lit(t); t && t.classList.add('over'); }); addEventListener('dragleave', e => { if (!e.relatedTarget) lit(); });
  addEventListener('drop', async e => {
    if (!files(e)) return; e.preventDefault(); lit(); const o = dirAt(e.target), E = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()), L = [...e.dataTransfer.files];   // Einträge sofort holen, danach sind sie weg
    if (!E.some(x => x && x.isDirectory)) return take(L, o);
    try { const all = []; for (const x of E) if (x) all.push(...await walk(x, [])); if (!all.length) return note('In dem Ordner sind keine Dateien.', true); take(all, o); } catch { note('Der Ordner ließ sich nicht lesen. Nimm „Ganzen Ordner auswählen“.', true); }
  });
  call('').then(r => { S.list = r.kunden; S.ok = r.ok; S.free = r.free; draw(); }).catch(e => { $('#main').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
})();
