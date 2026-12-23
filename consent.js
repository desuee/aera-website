/* aerastudios.de – cookie / storage consent.
   Necessary: login session cookies (/beta, /admin) and this choice itself – always on.
   Optional ("Einstellungen merken"): language + light/dark choice in localStorage – only after "Akzeptieren". */
(function () {
  var KEY = 'consent', OPT = ['theme', 'lang'];
  var ls; try { ls = window.localStorage; } catch (e) { return; }
  function get() { try { return ls.getItem(KEY); } catch (e) { return null; } }
  var raw = Storage.prototype.setItem;
  // block optional keys until the visitor has accepted
  Storage.prototype.setItem = function (k, v) {
    if (this === ls && OPT.indexOf(k) >= 0 && get() !== 'all') return;
    return raw.call(this, k, v);
  };
  function set(v) {
    try { raw.call(ls, KEY, v); } catch (e) {}
    if (v !== 'all') OPT.forEach(function (k) { try { ls.removeItem(k); } catch (e) {} });
    else {
      // keep what the visitor already chose on this page
      try { raw.call(ls, 'theme', document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'); } catch (e) {}
      try { var a = document.querySelector('[data-lang].on,[data-lang].active,[data-lang][aria-pressed="true"]'); if (a) raw.call(ls, 'lang', a.dataset.lang); } catch (e) {}
    }
  }
  var en = (function () { try { var l = ls.getItem('lang'); if (l) return l === 'en'; } catch (e) {} return !/^de/i.test(navigator.language || ''); })();
  var T = en ? {
    t: 'Cookies & storage', p: 'This site uses no tracking or advertising. Necessary cookies are only set when you sign in (client and beta area). With your consent your browser also remembers your language.',
    a: 'Accept', r: 'Decline', more: 'Privacy policy', link: 'Cookie settings'
  } : {
    t: 'Cookies & Speicher', p: 'Diese Seite nutzt kein Tracking und keine Werbung. Notwendige Cookies werden nur beim Anmelden (Kunden- und Beta-Bereich) gesetzt. Mit deiner Zustimmung merkt sich dein Browser außerdem deine Sprache.',
    a: 'Akzeptieren', r: 'Ablehnen', more: 'Datenschutz', link: 'Cookie-Einstellungen'
  };
  var css = '#cc{position:fixed;left:0;right:0;bottom:0;z-index:99999;padding:22px clamp(20px,4.4vw,72px);background:#1669b8;color:#fff;font:400 17px/1.45 Arial,Helvetica,sans-serif;display:grid;gap:14px 40px;grid-template-columns:minmax(0,1fr) auto;align-items:center}' +
    '#cc b{display:block;font-size:20px;letter-spacing:-.02em;margin-bottom:4px}#cc p{margin:0;color:#fff;max-width:52em;font-size:16px}#cc a{color:#fff;text-decoration:underline;text-underline-offset:4px}' +
    '#cc .cc-r{display:flex;gap:10px 14px;align-items:center;flex-wrap:wrap}#cc .cc-r a{order:3;font-size:16px;font-weight:700}' +
    '#cc button{font:700 17px Arial,Helvetica,sans-serif;min-height:50px;padding:10px 24px;cursor:pointer;border:0;border-radius:0;background:#fff;color:#07111f}#cc button:hover{background:#07111f;color:#fff}' +
    '@media(max-width:800px){#cc{grid-template-columns:1fr}#cc .cc-r button{flex:1}}' +
    '.cc-open{background:none;border:0;padding:0;font:inherit;color:inherit;opacity:.85;cursor:pointer;text-decoration:none}.cc-open:hover{opacity:1;text-decoration:underline}' +
    '@media(max-width:520px){#cc .cc-r button{flex:1}#cc .cc-r a{width:100%}}';
  function show() {
    if (document.getElementById('cc')) return;
    var d = document.createElement('div'); d.id = 'cc'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', T.t);
    d.innerHTML = '<div><b>' + T.t + '</b><p>' + T.p + '</p></div><div class="cc-r"><a href="/datenschutz.html">' + T.more + '</a>' +
      '<button type="button" class="n">' + T.r + '</button><button type="button" class="y">' + T.a + '</button></div>';
    d.querySelector('.y').onclick = function () { set('all'); d.remove(); };
    d.querySelector('.n').onclick = function () { set('necessary'); d.remove(); };
    document.body.appendChild(d);
  }
  function init() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    // "Cookie settings" link in every footer
    var f = document.querySelector('footer .in') || document.querySelector('footer');
    if (f) { var b = document.createElement('button'); b.type = 'button'; b.className = 'cc-open'; b.textContent = T.link; b.onclick = show; f.appendChild(b); }
    if (!get()) show();
  }
  window.dsueConsent = show;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
