/* AERA Studios Germany: Sprache, Menü und Formulare der Studio-Seiten */
(function () {
  var D = document, L = 'de', hooks = [];
  try { L = localStorage.getItem('lang') || ((navigator.language || 'de').slice(0, 2) === 'de' ? 'de' : 'en'); } catch (e) {}
  if (L !== 'en') L = 'de';
  function set(l) {
    L = l === 'en' ? 'en' : 'de'; D.documentElement.lang = L;
    D.querySelectorAll('[data-de]').forEach(function (n) { var t = n.getAttribute('data-' + L); if (t != null) n.innerHTML = t; });
    D.querySelectorAll('[data-ph-de]').forEach(function (n) { n.placeholder = n.getAttribute('data-ph-' + L); });
    D.querySelectorAll('[data-lang]').forEach(function (b) { var on = b.getAttribute('data-lang') === L; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    try { localStorage.setItem('lang', L); } catch (e) {}
    hooks.forEach(function (f) { f(L); });
  }
  var top = D.querySelector('.top'), mnu = D.querySelector('.mnu');
  function menu(on) { top.classList.toggle('open', on); mnu.setAttribute('aria-expanded', on); mnu.textContent = on ? (L === 'en' ? 'Close' : 'Schließen') : (L === 'en' ? 'Menu' : 'Menü'); D.body.style.overflow = on ? 'hidden' : ''; }
  D.addEventListener('click', function (e) {
    var b = e.target.closest('[data-lang]'); if (b) set(b.getAttribute('data-lang'));
    if (mnu && e.target.closest('.mnu')) menu(!top.classList.contains('open')); else if (mnu && top.classList.contains('open') && e.target.closest('nav a')) menu(false);
  });
  D.addEventListener('keydown', function (e) { if (e.key === 'Escape' && mnu && top.classList.contains('open')) { menu(false); mnu.focus(); } });
  addEventListener('resize', function () { if (innerWidth > 900 && mnu && top.classList.contains('open')) menu(false); });
  if (mnu) hooks.push(function () { if (!top.classList.contains('open')) menu(false); });

  /* Formular senden: read() liefert die Daten oder einen Fehlertext. */
  function form(id, url, read, done) {
    var f = D.getElementById(id); if (!f) return null; var m = f.querySelector('.msg'), b = f.querySelector('[type=submit]');
    var say = function (t, cls) { m.className = 'msg' + (cls ? ' ' + cls : ''); if (typeof t === 'string') m.textContent = t; else { m.textContent = ''; m.appendChild(t); } };
    f.addEventListener('submit', function (e) {
      e.preventDefault(); var d = read(f, L); if (typeof d === 'string') { say(d, 'err'); return; }
      d.lang = L; d.website = f.website ? f.website.value : ''; b.disabled = true; say(L === 'en' ? 'Sending …' : 'Wird gesendet …');
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dsue': '1' }, body: JSON.stringify(d) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (x) { b.disabled = false; if (x.ok) done(f, x.j, say, L, d); else say(x.j.error || (L === 'en' ? 'That did not work. Please write to kontakt@aerastudios.de.' : 'Das hat nicht geklappt. Schreib bitte an kontakt@aerastudios.de.'), 'err'); })
        .catch(function () { b.disabled = false; say(L === 'en' ? 'No connection. Please try again or write to kontakt@aerastudios.de.' : 'Keine Verbindung. Versuch es noch mal oder schreib an kontakt@aerastudios.de.', 'err'); });
    });
    return { form: f, say: say };
  }
  var mailOk = function (v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim()); };
  function contact(f, topic, l) {
    if (!f.name.value.trim() || !f.msg.value.trim() || !mailOk(f.email.value)) return l === 'en' ? 'Please fill in your name, a valid email address and your message.' : 'Bitte trag Name, gültige E-Mail und Nachricht ein.';
    if (!f.privacy.checked) return l === 'en' ? 'Please confirm the privacy notice.' : 'Bitte bestätige den Datenschutzhinweis.';
    return { name: f.name.value, email: f.email.value, topic: topic, msg: f.msg.value, privacy: true };
  }
  function sent(f, j, say, l) {
    if (j.beta) { var s = D.createElement('span'); s.innerHTML = l === 'en' ? 'Beta applications run through <a href="https://discord.gg/aera" target="_blank" rel="noopener">our Discord</a> only. We sent you the steps by email.' : 'Beta-Bewerbungen laufen nur über <a href="https://discord.gg/aera" target="_blank" rel="noopener">unseren Discord</a>. Die Schritte haben wir dir per E-Mail geschickt.'; f.reset(); say(s, 'ok'); return; }
    f.reset(); say(l === 'en' ? 'Your message has arrived. We will reply by email.' : 'Deine Nachricht ist da. Wir antworten per E-Mail.', 'ok');
  }
  window.AS = { lang: function () { return L; }, onLang: function (f) { hooks.push(f); f(L); }, set: set, form: form, contact: contact, sent: sent, mailOk: mailOk,
    esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); } };
  set(L);
})();
