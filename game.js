/* Spielseiten: Funkverlauf, Neuigkeiten aus dem Changelog, Bilder groß ansehen, Discord-Zahl */
(function () {
  var D = document, $ = function (i) { return D.getElementById(i); }, esc = AS.esc, en = function () { return AS.lang() === 'en'; };
  var log = $('rlog'), go = $('rgo');
  if (log) (function () {
    var R = [['Ryanair 5RG', 'Hello Langen Radar, Ryanair 5RG, descending flight level 100, KOPAG transition, information M.'], ['', 'Ryanair 5RG, identified, descend 5000 feet.'], ['Eurowings 8JB', 'Langen Radar, moin, Eurowings 8JB, descending flight level 100, information M.'], ['', 'Eurowings 8JB, turn left heading 250.'], ['Eurowings 8JB', 'Left heading 250, Eurowings 8JB.'], ['Eurowings 1YF', 'End of transition, entering the hold at DK654, request vectors.'], ['!', ['Staffelung 5RG und 8JB: 3,0 NM. Minus 20.', 'Separation 5RG and 8JB: 3.0 NM. Minus 20.']], ['', 'Ryanair 5RG, cleared ILS 31R.'], ['Ryanair 5RG', 'Cleared ILS 31R, Ryanair 5RG.'], ['+', ['Ryanair 5RG an den Tower übergeben. Plus 5.', 'Ryanair 5RG handed to tower. Plus 5.']]], n = 4, T = null;
    function draw() {
      log.innerHTML = R.slice(0, n).slice(-5).map(function (r) { var s = r[0] === '!' || r[0] === '+', t = s ? r[1][en() ? 1 : 0] : r[1]; return '<li class="' + (s ? (r[0] === '!' ? 'warn' : 'good') : r[0] ? '' : 'me') + '">' + (s ? '' : '<span>' + (r[0] ? esc(r[0]) : en() ? 'You' : 'Du') + '</span>') + '<b>' + esc(t) + '</b></li>'; }).join('');
      go.textContent = T ? (en() ? 'Stop' : 'Anhalten') : n >= R.length ? (en() ? 'Play again' : 'Noch mal') : (en() ? 'Continue the shift' : 'Schicht weiterlaufen lassen');
    }
    function stop() { clearInterval(T); T = null; }
    go.addEventListener('click', function () { if (T) stop(); else { if (n >= R.length) n = 0; n++; T = setInterval(function () { n++; if (n >= R.length) stop(); draw(); }, 1700); } draw(); });
    AS.onLang(draw);
  })();
  var C = window.AERA_CHANGELOG || (typeof AERA_CHANGELOG !== 'undefined' ? AERA_CHANGELOG : null), T0 = $('wnT');
  if (T0) AS.onLang(function (L) {
    if (!C || !C.length) { $('whatsnew').hidden = true; return; }
    var v = C[0], g = function (x) { return x ? x[L] || x.en || x.de || '' : ''; }, I = [];
    v.sections.forEach(function (s) { s.items.forEach(function (i) { I.push(g(i)); }); }); I = I.filter(function (x) { return x && !/:$/.test(x); }).slice(0, 5);
    T0.textContent = (L === 'en' ? 'New in ' : 'Neu in ') + v.version; $('wnS').textContent = g(v.title); $('wnL').innerHTML = I.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
  });
  var dl = $('lightbox');
  if (dl) { var im = dl.querySelector('img'); D.addEventListener('click', function (e) { var b = e.target.closest('[data-full]'); if (b) { im.src = b.dataset.full; im.alt = b.querySelector('img').alt; dl.showModal(); } else if (e.target === dl || e.target.closest('.lbx') || e.target === im && dl.open) dl.close(); }); }
  var dc = $('dcn');
  if (dc) fetch('/aera/discord.json').then(function (r) { return r.json(); }).then(function (d) { if (d && d.members) AS.onLang(function (L) { dc.textContent = L === 'en' ? d.members.toLocaleString('en-GB') + ' members' + (d.online ? ', ' + d.online.toLocaleString('en-GB') + ' online now.' : '.') : d.members.toLocaleString('de-DE') + ' Mitglieder' + (d.online ? ', ' + d.online.toLocaleString('de-DE') + ' gerade online.' : '.'); }); }).catch(function () {});
})();
