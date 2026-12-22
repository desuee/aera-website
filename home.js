/* Startseite: bedienbares Radar, Stationen, Changelog, Kontakt */
(function () {
  var D = document, $ = function (i) { return D.getElementById(i); }, en = function () { return AS.lang() === 'en'; }, still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---- Radar: zwei Flieger auf Gegenkurs. Der Abstand wird wirklich gerechnet, nicht vorher festgelegt. ---- */
  var cv = $('scope'), task = $('task'), cmd = $('cmd'), hero = D.querySelector('.hero');
  if (cv) (function () {
    var x = cv.getContext('2d'), W = 0, H = 0, S = 24, A, B, min, state, said, timer = null, seen = true, STEP = .5, wait = 0;
    var MONO = '13px Consolas,"DejaVu Sans Mono",Menlo,monospace';
    var FIX = [['TAU', -13, -5], ['MTR', 5, -9], ['GED', 13, -7], ['CHA', 9, 9], ['SPESA', 15, 5], ['KERAX', 1, -14], ['CINDY', 5, 14]];
    var SEC = [[-19, -9], [-3, -16], [14, -13], [21, 1], [15, 13], [-3, 17], [-17, 12]];
    function mk(cs, type, hdg, gs) { var r = hdg * Math.PI / 180; return { cs: cs, type: type, h: hdg, want: hdg, gs: gs, x: -Math.sin(r) * 8.6, y: Math.cos(r) * 8.6, old: [] }; }
    function reset() { A = mk('EWG5TK', 'A320', 228, 263); B = mk('DLH124B', 'A346', 48, 272); min = 99; state = 'ask'; said = 0; wait = 0; ui(); draw(); }
    function dist() { return Math.hypot(A.x - B.x, A.y - B.y); }
    function fly(p) {
      p.old.unshift([p.x, p.y]); p.old.length = Math.min(p.old.length, 6);
      var d = ((p.want - p.h + 540) % 360) - 180, t = Math.min(Math.abs(d), 12); p.h = (p.h + Math.sign(d) * t + 360) % 360;
      var r = p.h * Math.PI / 180, k = p.gs / 3600 * 8 * STEP; p.x += Math.sin(r) * k; p.y -= Math.cos(r) * k;
    }
    function step() {
      if (!seen || D.hidden) return; var before = dist();
      if (state === 'done') { wait += STEP; if (wait < 9 && Math.abs(A.x) < 26) { fly(A); fly(B); draw(); } return; }
      fly(A); fly(B); for (var i = 0; i < 5; i++) min = Math.min(min, dist());
      /* zwischen zwei Schritten kann der kleinste Abstand liegen: linear nachrechnen */
      var ax = A.old[0][0] - B.old[0][0], ay = A.old[0][1] - B.old[0][1], bx = A.x - B.x - ax, by = A.y - B.y - ay, q = Math.max(0, Math.min(1, -(ax * bx + ay * by) / (bx * bx + by * by || 1))); min = Math.min(min, Math.hypot(ax + bx * q, ay + by * q));
      if (dist() > before && dist() > 3) { if (state === 'said') { state = 'done'; ui(); } else if (dist() > 15) reset(); }
      draw();
    }
    function say(h) { if (state !== 'ask') return; state = 'said'; said = h; if (h) B.want = h; ui(); if (still && !timer) timer = setInterval(step, STEP * 1000); }
    function ui() {
      var E = en(), t = '', b = '';
      if (state === 'ask') { t = E ? '<b>Two aircraft, same level, head-on.</b> What do you tell Lufthansa 124 Bravo?' : '<b>Zwei Flieger, gleiche Höhe, Gegenkurs.</b> Was sagst du Lufthansa 124 Bravo?'; b = [[330, 'Turn left heading 330'], [110, 'Turn right heading 110'], [0, E ? 'Say nothing' : 'Nichts sagen']].map(function (c) { return '<button type="button" data-h="' + c[0] + '">' + c[1] + '</button>'; }).join(''); }
      else if (state === 'said') t = said ? '<b>' + (said === 110 ? 'Right' : 'Left') + ' heading ' + said + ', Lufthansa 124 Bravo.</b>' : (E ? '<b>Silence on frequency.</b> Let us see.' : '<b>Funkstille.</b> Mal sehen.');
      else { var n = min.toFixed(1); if (!E) n = n.replace('.', ','); t = '<b>' + (E ? 'Closest point: ' + n + ' NM. ' : 'Kleinster Abstand: ' + n + ' NM. ') + '</b>' + (min >= 5 ? (E ? 'Clean. In the game there are twenty of them.' : 'Sauber. Im Spiel sind es zwanzig auf einmal.') : min >= 3 ? (E ? 'Tight, but legal near the airport.' : 'Knapp, aber in Flughafennähe erlaubt.') : (E ? 'At least 3 are required. That costs points.' : 'Mindestens 3 müssen es sein. Das kostet Punkte.')); b = '<button type="button" data-h="again">' + (E ? 'Try again' : 'Noch mal') + '</button>'; }
      task.innerHTML = t; cmd.innerHTML = b;
    }
    function size() {
      var r = cv.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 2); W = r.width; H = r.height; cv.width = W * k; cv.height = H * k; x.setTransform(k, 0, 0, k, 0, 0); S = innerWidth <= 900 ? Math.max(11, Math.min(17, W / 34)) : Math.max(15, Math.min(27, W / 46)); draw();
    }
    function draw() {
      if (!W || !A) return; var small = innerWidth <= 900, cx = small ? W * .6 : W * .455, cy = small ? H * .44 : H * .42, P = function (a, b) { return [cx + a * S, cy + b * S]; }, p, i;
      x.clearRect(0, 0, W, H); x.lineWidth = 1; x.strokeStyle = '#173a63'; x.beginPath(); SEC.forEach(function (s, k) { p = P(s[0], s[1]); k ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }); x.closePath(); x.stroke();
      x.strokeStyle = '#2c5688'; x.lineWidth = 2; [[-2.4, 1.5, 1, .1], [-1.8, 2.2, 1.6, .8]].forEach(function (r) { var a = P(r[0], r[1]), b = P(r[2], r[3]); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); });
      x.lineWidth = 1; x.setLineDash([S * .6, S * .6]); x.strokeStyle = '#1b426f'; var a = P(1.6, .8), b = P(12, -3.4); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); x.setLineDash([]);
      x.font = MONO; x.textBaseline = 'middle'; x.fillStyle = '#3d6796'; x.strokeStyle = '#3d6796'; FIX.forEach(function (f) { p = P(f[1], f[2]); x.beginPath(); x.moveTo(p[0], p[1] - 4); x.lineTo(p[0] + 4, p[1] + 3); x.lineTo(p[0] - 4, p[1] + 3); x.closePath(); x.stroke(); if (!small) x.fillText(f[0], p[0] + 9, p[1]); });
      var d = dist(), hot = d < 3 ? '#ff6b5e' : (state === 'ask' && d < 12) || d < 5 ? '#ffc04a' : '#dcebfa';
      [A, B].forEach(function (q) {
        p = P(q.x, q.y); var r = q.h * Math.PI / 180, l = q.gs / 60 * S * .55; x.fillStyle = '#5d86b3'; q.old.forEach(function (o, k) { var z = P(o[0], o[1]); x.globalAlpha = .9 - k * .14; x.fillRect(z[0] - 1.5, z[1] - 1.5, 3, 3); }); x.globalAlpha = 1;
        x.strokeStyle = x.fillStyle = hot; x.lineWidth = 1.5; x.strokeRect(p[0] - 5, p[1] - 5, 10, 10); x.beginPath(); x.moveTo(p[0], p[1]); x.lineTo(p[0] + Math.sin(r) * l * .5, p[1] - Math.cos(r) * l * .5); x.stroke();
        var up = q === A ? -1 : 1, lx = p[0] + 24, ly = small ? p[1] - (q === A ? 18 : 14) : p[1] + up * 30 - (q === A ? 34 : 0); if (small) lx = p[0] + 16; x.lineWidth = 1; if (!small) { x.beginPath(); x.moveTo(p[0] + 6, p[1] + up * 6); x.lineTo(lx - 5, ly + (q === A ? 36 : -2)); x.stroke(); }
        var hd = ('00' + Math.round(q.h || 360)).slice(-3); x.font = 'bold ' + MONO; x.fillText(q.cs, lx, ly); x.font = MONO; x.fillText('090  G' + q.gs, lx, ly + 16); x.fillText(hd + '  ' + q.type, lx, ly + 32);
      });
      if (d < 12) { var m = P((A.x + B.x) / 2, (A.y + B.y) / 2); if (state !== 'done') { x.setLineDash([3, 4]); x.strokeStyle = hot; var u = P(A.x, A.y), v = P(B.x, B.y); x.beginPath(); x.moveTo(u[0], u[1]); x.lineTo(v[0], v[1]); x.stroke(); x.setLineDash([]); var s = d.toFixed(1); x.fillStyle = '#040b15'; x.fillRect(m[0] - 30, m[1] - 10, 60, 20); x.fillStyle = hot; x.textAlign = 'center'; x.fillText((en() ? s : s.replace('.', ',')) + ' NM', m[0], m[1]); x.textAlign = 'left'; } }
    }
    cmd.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.h === 'again') { reset(); var f = cmd.querySelector('button'); if (f) f.focus({ preventScroll: true }); } else say(+b.dataset.h); });
    if (window.IntersectionObserver) new IntersectionObserver(function (z) { seen = z[0].isIntersecting; }).observe(cv);
    reset(); size(); addEventListener('resize', size); AS.onLang(function () { ui(); draw(); });
    if (!still) timer = setInterval(step, STEP * 1000);
    /* zum Prüfen */ window.__scope = { say: say, reset: reset, step: step, get: function () { return { state: state, min: min, d: dist() }; } };
  })();

  /* Der Schrägstrich wischt beim ersten Aufruf herein und rückt zu der Seite, für die man sich interessiert. */
  if (hero) {
    var first = document.referrer.indexOf(location.origin) !== 0;   /* nicht, wenn man von einer eigenen Seite zurückkommt; ohne etwas zu speichern */
    if (first && !still && !/intro=off/.test(location.search)) hero.classList.add('go');
    var lean = function (v) { hero.style.setProperty('--cut', v); };
    if (matchMedia('(hover:hover)').matches) { var r = hero.querySelector('.tr'); r.addEventListener('mouseenter', function () { lean('54%'); }); r.addEventListener('mouseleave', function () { lean('60%'); }); }
  }

  /* ---- Stationen ---- */
  var ST = {
    egll: ['st-egll-twr', 'Zwei Bahnen, vier Terminals, durchgehend Verkehr. Du gibst Rollwege, Start und Landung frei.', 'Two runways, four terminals, traffic all day. You clear taxi routes, take-offs and landings.'],
    eddft: ['st-eddf-twr', 'Freigabe, Rollkontrolle und Tower. Von der Parkposition bis zum Abheben gehört dir jeder Flug.', 'Delivery, ground and tower. From the stand to take-off, every flight is yours.'],
    eddfa: ['st-eddf-app', 'Du holst die Anflüge aus den Transitions und reihst sie auf die Parallelbahnen ein.', 'You take the arrivals off the transitions and line them up for the parallel runways.'],
    eddk: ['aera-eddk-de', 'Das Frachtdrehkreuz. Viele schwere Flieger, und jeder braucht seinen Abstand.', 'The cargo hub. Plenty of heavies, and each of them needs its spacing.'],
    langen: ['st-langen', 'Unterer Luftraum bis Flugfläche 245. Steigen, sinken und rechtzeitig an den Nachbarn übergeben.', 'Lower airspace up to flight level 245. Climb, descend and hand over to the next sector in time.'],
    rhein: ['aera-rhein-de', 'Oberer Luftraum ab Flugfläche 245. Kreuzende Überflüge quer durch Deutschland.', 'Upper airspace from flight level 245. Crossing overflights right across Germany.']
  }, cur = 'egll', im = $('stImg'), cap = $('stCap');
  function station(k) {
    cur = k; var s = ST[k]; if (im.getAttribute('src') !== '/img/' + s[0] + '.webp') im.src = '/img/' + s[0] + '.webp'; cap.textContent = en() ? s[2] : s[1];
    D.querySelectorAll('[data-st]').forEach(function (b) { var on = b.dataset.st === k; b.setAttribute('aria-pressed', on); if (on) im.alt = 'AERA: ' + b.textContent; });
  }
  if (im) { D.querySelector('.st ul').addEventListener('click', function (e) { var b = e.target.closest('[data-st]'); if (b) station(b.dataset.st); }); AS.onLang(function () { station(cur); }); }

  /* ---- Zuletzt im Spiel: kommt aus dem Changelog im Studio ---- */
  AS.onLang(function (L) {
    var C = window.AERA_CHANGELOG || [], box = $('news'); if (!box || !C.length) return;
    box.innerHTML = C.slice(0, 4).map(function (c) { var t = c.title ? c.title[L] || c.title.de || '' : '', d = c.date ? (L === 'en' ? c.date : c.date.split('-').reverse().join('.')) : ''; return '<li><a href="/aera/changelog"><span>' + AS.esc(d) + '</span><b>' + AS.esc(t || 'AERA ' + c.version) + '</b><span>Version ' + AS.esc(c.version) + '</span></a></li>'; }).join('');
    $('newsBox').hidden = false;
  });

  /* ---- Kontakt ---- */
  var F = AS.form('cf', '/api/contact', function (f, l) { return AS.contact(f, f.topic.value, l); }, AS.sent), q = new URLSearchParams(location.search).get('topic');
  if (F && q) {
    if (q === 'beta') { var s = D.createElement('span'); s.innerHTML = en() ? 'Beta applications run through <a href="https://discord.gg/aera" target="_blank" rel="noopener">our Discord</a> only: join, open <b>beta-apply</b> and click Apply.' : 'Beta-Bewerbungen laufen nur über <a href="https://discord.gg/aera" target="_blank" rel="noopener">unseren Discord</a>: beitreten, Kanal <b>beta-apply</b> öffnen und auf Bewerben klicken.'; F.say(s, 'ok'); }
    if (q === 'feedback') { F.form.topic.value = 'AERA (Spiel)'; if (!F.form.msg.value) F.form.msg.value = en() ? 'Feedback on AERA: ' : 'Feedback zu AERA: '; }
    if (q === 'beta' || q === 'feedback') setTimeout(function () { $('kontakt').scrollIntoView(); }, 60);
  }
})();
