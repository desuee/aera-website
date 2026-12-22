/* Menü der AERA-Unterseiten auf schmalen Bildschirmen */
(function () {
  var t = document.querySelector('header.top'), b = t && t.querySelector('.mnu'); if (!b) return;
  function en() { return document.documentElement.lang === 'en'; }
  function set(on) { t.classList.toggle('open', on); b.setAttribute('aria-expanded', on); b.textContent = on ? (en() ? 'Close' : 'Schließen') : (en() ? 'Menu' : 'Menü'); document.body.style.overflow = on ? 'hidden' : ''; }
  b.addEventListener('click', function () { set(!t.classList.contains('open')); });
  t.querySelector('nav').addEventListener('click', function () { set(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && t.classList.contains('open')) { set(false); b.focus(); } });
  document.addEventListener('click', function (e) { if (e.target.closest('[data-lang]')) setTimeout(function () { set(t.classList.contains('open')); }, 0); });
  addEventListener('resize', function () { if (innerWidth > 1080 && t.classList.contains('open')) set(false); });
  set(false);
})();
