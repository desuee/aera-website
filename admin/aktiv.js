// /admin/aktiv – who of the beta testers (Discord role) still plays AERA. Data: /api/beta/activity (admin login only).
// German / English: switch at the top (localStorage "lang", shared with the website and /admin/event).
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let LANG = (navigator.language || 'de').slice(0, 2) === 'de' ? 'de' : 'en';
  try { const v = localStorage.getItem('lang'); if (v === 'de' || v === 'en') LANG = v; } catch { }
  const T = (de, en) => LANG === 'en' ? en : de;
  const dt = t => t ? new Date(t).toLocaleDateString(LANG === 'en' ? 'en-GB' : 'de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–';
  const ago = d => d == null ? '–' : d === 0 ? T('heute', 'today') : d === 1 ? T('gestern', 'yesterday') : T(`vor ${d} T.`, `${d} d ago`);
  let D = null, J = null, filter = 'all', sort = { k: 'lastAny', dir: 1 };
  const lim = () => +$('lim').value || 14;
  // never = nothing at all since tracking started; old = last activity older than the limit; ok = active
  const grace = () => +$('grace').value || 7;
  // beta since: audit log time, else "known since" (first time this page saw the role) – that is only a lower bound
  const gotT = r => r.got || null, gotDays = r => r.got ? r.gotDays : null;
  const isNew = r => { const d = gotDays(r); return d != null ? d < grace() : !D.grantOk && r.firstSeen != null && Math.floor((Date.now() - r.firstSeen) / 864e5) < grace(); };
  const status0 = r => r.lastAny != null && r.lastDays < lim() ? 'ok' : isNew(r) ? 'new' : r.lastAny == null ? 'never' : 'old';
  // "keep" (note + tick, e.g. holiday or exams): never a kick candidate
  const status = r => { const s = status0(r); return r.keep && (s === 'never' || s === 'old') ? 'keep' : s; };
  const ST = () => ({ never: T('nie aktiv', 'never active'), old: T('inaktiv', 'inactive'), ok: T('aktiv', 'active'), new: T('neu (Schonfrist)', 'new (grace period)'), keep: T('behalten', 'keep') });

  function applyLang() {
    document.documentElement.lang = LANG;
    document.querySelectorAll('[data-lang]').forEach(b => b.classList.toggle('on', b.dataset.lang === LANG));
    document.querySelectorAll('[data-de]').forEach(el => { el.textContent = el.dataset[LANG] || el.dataset.de; });
    document.querySelectorAll('[data-ph-de]').forEach(el => { el.placeholder = LANG === 'en' ? el.dataset.phEn : el.dataset.phDe; });
    if (J) head(J); render();
  }
  function rows() {
    const q = $('q').value.trim().toLowerCase(), noTeam = $('team').checked;
    let L = D.list.filter(r => !(noTeam && r.team) && (!q || (r.name + ' ' + r.user).toLowerCase().includes(q)));
    if (filter === 'never') L = L.filter(r => status(r) === 'never');
    else if (filter === 'old') L = L.filter(r => status(r) === 'old');
    else if (filter === 'out') L = L.filter(r => (status(r) === 'never' || status(r) === 'old') && !r.team);
    else if (filter === 'new') L = L.filter(r => status(r) === 'new');
    else if (filter === 'ok') L = L.filter(r => status(r) === 'ok');
    else if (filter === 'keep') L = L.filter(r => r.keep || r.note);
    const k = sort.k, v = r => k === 'got' ? (gotT(r) || 0) : k === 'st' ? ['never', 'old', 'new', 'ok'].indexOf(status(r)) : k === 'name' ? String(r.name).toLowerCase() : k === 'ver' ? r.ver : k === 'note' ? String(r.note || (r.keep ? ' ' : '')).toLowerCase() : (r[k] == null ? -1 : r[k]);
    return L.slice().sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }
  function render() {
    if (!D) return;
    const S = ST();
    const all = D.list, n = s => all.filter(r => status(r) === s).length, out = all.filter(r => (status(r) === 'never' || status(r) === 'old') && !r.team).length;
    const card = (k, label, val, cls) => `<button class="card ${cls || ''} ${filter === k ? 'on' : ''}" data-f="${k}">${label}<b>${val}</b></button>`;
    $('cards').innerHTML = card('all', T('Beta-Tester', 'Beta testers'), all.length) + card('ok', T(`Aktiv (< ${lim()} Tage)`, `Active (< ${lim()} days)`), n('ok'), 'grn') + card('old', T(`Inaktiv (≥ ${lim()} Tage)`, `Inactive (≥ ${lim()} days)`), n('old'), 'amb')
      + card('never', T('Nie aktiv', 'Never active'), n('never'), 'red') + card('new', T(`Neu (< ${grace()} Tage Beta)`, `New (< ${grace()} days beta)`), n('new'), 'blu')
      + card('keep', T('Mit Notiz / behalten', 'With note / kept'), all.filter(r => r.keep || r.note).length, 'blu') + card('out', T('Rauswurf-Kandidaten', 'Kick candidates'), out, 'red');
    const L = rows();
    $('t').querySelector('tbody').innerHTML = L.map(r => { const s = status(r);
      return `<tr><td class="nm">${r.avatar ? `<img src="${esc(r.avatar)}" alt="">` : '<i></i>'}<span><b>${esc(r.name)}</b>${r.online ? ' ●' : ''} <span class="u">@${esc(r.user)}</span>${r.team ? ' <span class="tag">TEAM</span>' : ''}</span></td>`
        + `<td><span class="st ${s}">${S[s]}</span></td><td class="nt"><label title="${T('Behalten – nie Rauswurf-Kandidat', 'Keep – never a kick candidate')}"><input type="checkbox" data-keep="${esc(r.id)}" ${r.keep ? 'checked' : ''}>🛡</label><input type="text" data-note="${esc(r.id)}" value="${esc(r.note || '')}" placeholder="${T('Notiz (z. B. Urlaub bis 15.12.)', 'Note (e.g. on holiday until 15 Dec)')}" maxlength="300"></td>`
        + `<td class="n" title="${r.got ? T('aus dem Discord-Audit-Log', 'from the Discord audit log') : T('Audit-Log kennt es nicht – Rolle bekannt seit', 'not in the audit log – role known since')}">${r.got ? dt(r.got) + ' <span class=u>(' + ago(r.gotDays) + ')</span>' : '<span class=u>≤ ' + dt(r.firstSeen) + '</span>'}</td><td class="n">${ago(r.lastDays)}</td><td class="n">${r.played ? dt(r.played) : '–'}</td><td class="n">${r.opened ? dt(r.opened) : '–'}</td>`
        + `<td class="n">${r.min}</td><td class="n">${r.shifts}</td><td class="n">${r.mp}</td><td class="n">${r.ranked || 0}</td><td>${esc(r.ver || '–')}</td><td class="n">${dt(r.joined)}</td></tr>`; }).join('')
      || `<tr><td colspan="13" style="opacity:.6">${T('Niemand in dieser Auswahl.', 'Nobody in this selection.')}</td></tr>`;
    $('t').querySelectorAll('th').forEach(th => th.textContent = th.textContent.replace(/ [▲▼]$/, '') + (th.dataset.s === sort.k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''));
  }
  function head(j) {
    $('sub').innerHTML = T(`${j.list.length} Tester mit der Beta-Rolle. Aktiv heißt: gespielt, das Spiel geöffnet oder auf /beta angemeldet.`,
      `${j.list.length} testers with the beta role. Active means: played, opened the game or signed in on /beta.`);
    $('note').innerHTML = T(`Rückblick: Schichten seit <b>${dt(j.since)}</b> (Live-Karte, ab Spielversion 0.16.44 und nur mit Discord-Login im Spiel), Ranked seit <b>${dt(j.rankedSince)}</b>, „Spiel geöffnet“ und /beta-Login seit <b>${dt(j.seenSince)}</b>. ` +
        'Was davor war, wurde nirgends gespeichert. „Nie aktiv“ heißt also: in diesem Zeitraum nichts. Die Rolle wird hier nicht entfernt.' +
        '<br>„Beta seit“ kommt aus dem Discord-Audit-Log (45 Tage) und wird ab jetzt gespeichert. Wer in der Schonfrist ist oder den 🛡-Haken hat, steht nie bei den Rauswurf-Kandidaten.',
      `Looking back: shifts since <b>${dt(j.since)}</b> (live map, from game version 0.16.44 and only with Discord sign-in in the game), ranked since <b>${dt(j.rankedSince)}</b>, "game opened" and /beta sign-in since <b>${dt(j.seenSince)}</b>. ` +
        'Nothing before that was stored anywhere, so "never active" means: nothing in this period. The role is not removed here.' +
        '<br>"Beta since" comes from the Discord audit log (45 days) and is stored from now on. Anyone in the grace period or with the 🛡 tick is never a kick candidate.')
      + (j.grantErr ? `<br><span class="err">${T('Beta seit fehlt', '"Beta since" missing')}: ${esc(j.grantErr)} – ${T('Server-Einstellungen → Rollen → Bot-Rolle → „Audit-Log anzeigen“ an.', 'Server settings → Roles → bot role → turn on "View Audit Log".')}</span>` : '');
  }
  async function load(fresh) {
    $('sub').textContent = T('Lade die Beta-Rolle von Discord …', 'Loading the beta role from Discord …');
    try {
      const r = await fetch('/api/beta/activity' + (fresh ? '?fresh=1' : ''), { credentials: 'same-origin', cache: 'no-store' });
      if (r.status === 401) { location.href = '/admin/'; return; }
      const j = await r.json();
      if (!r.ok) { $('sub').innerHTML = `<span class="err">${esc(j.error || T('Fehler', 'Error'))}</span>` + (j.code === 'nobot' ? T('<br>Railway → Variables → <b>DISCORD_BOT_TOKEN</b> anlegen (Token deines AERA-Bots, selbst eintragen).', '<br>Railway → Variables → add <b>DISCORD_BOT_TOKEN</b> (token of the AERA bot, enter it yourself).') : j.code === 'intent' ? T('<br>Discord Developer Portal → deine Bot-App → Bot → <b>Server Members Intent</b> einschalten.', '<br>Discord Developer Portal → the bot app → Bot → turn on <b>Server Members Intent</b>.') : ''); return; }
      D = j; J = j; D.grantOk = !j.grantErr;
      head(j); render();
    } catch (e) { $('sub').innerHTML = `<span class="err">${T('Laden fehlgeschlagen', 'Loading failed')}: ${esc(e.message)}</span>`; }
  }
  function csv() {
    const S = ST(), L = rows(), q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`, yes = T('ja', 'yes');
    const headRow = LANG === 'en'
      ? ['Discord ID', 'Name', 'Discord name', 'Team', 'Status', 'Note', 'Keep', 'Beta since', 'Days since active', 'Last played', 'Game opened', 'Minutes', 'Shifts', 'MP', 'Ranked', 'Version', 'On Discord since']
      : ['Discord-ID', 'Name', 'Discord-Name', 'Team', 'Status', 'Notiz', 'Behalten', 'Beta seit', 'Tage seit aktiv', 'Zuletzt gespielt', 'Spiel geöffnet', 'Minuten', 'Schichten', 'MP', 'Ranked', 'Version', 'Auf Discord seit'];
    const body = L.map(r => [r.id, r.name, r.user, r.team ? yes : '', S[status(r)], r.note || '', r.keep ? yes : '', r.got ? dt(r.got) : '', r.lastDays == null ? '' : r.lastDays, r.played ? dt(r.played) : '', r.opened ? dt(r.opened) : '', r.min, r.shifts, r.mp, r.ranked || 0, r.ver, dt(r.joined)].map(q).join(';'));
    const b = new Blob(['﻿' + [headRow.map(q).join(';'), ...body].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `aera-beta-${T('aktivitaet', 'activity')}-${filter}-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove();
  }
  document.addEventListener('click', e => {
    const lb = e.target.closest('[data-lang]'); if (lb) { LANG = lb.dataset.lang; try { localStorage.setItem('lang', LANG); } catch { } applyLang(); return; }
    const c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; render(); return; }
    const th = e.target.closest('th[data-s]'); if (th) { sort = { k: th.dataset.s, dir: sort.k === th.dataset.s ? -sort.dir : (['name', 'st', 'ver'].includes(th.dataset.s) ? 1 : -1) }; render(); }
  });
  // notes: saved on the server (admin login), right away
  async function saveNote(id) {
    const r = D && D.list.find(x => String(x.id) === String(id)); if (!r) return;
    const box = document.querySelector(`[data-note="${CSS.escape(id)}"]`), chk = document.querySelector(`[data-keep="${CSS.escape(id)}"]`);
    r.note = box ? box.value.trim() : r.note; r.keep = chk ? chk.checked : r.keep;
    try { const res = await fetch('/api/beta/note', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Dsue': '1' }, body: JSON.stringify({ id, note: r.note, keep: r.keep }) });
      if (box) { box.style.borderColor = res.ok ? '#3ecf8e' : '#ff6b6b'; setTimeout(() => { box.style.borderColor = ''; }, 1200); } } catch { if (box) box.style.borderColor = '#ff6b6b'; }
  }
  document.addEventListener('change', e => { const t = e.target; if (t.dataset.keep) { saveNote(t.dataset.keep).then(render); } else if (t.dataset.note) saveNote(t.dataset.note); });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset && e.target.dataset.note) e.target.blur(); });
  $('q').addEventListener('input', render); $('team').addEventListener('change', render); $('lim').addEventListener('change', render); $('grace').addEventListener('change', render);
  $('reload').addEventListener('click', () => load(true)); $('csv').addEventListener('click', () => { if (D) csv(); });
  $('copy').addEventListener('click', async () => { if (!D) return; const t = rows().map(r => '@' + r.user).join('\n'); try { await navigator.clipboard.writeText(t); $('copy').textContent = T(`${rows().length} kopiert ✓`, `${rows().length} copied ✓`); setTimeout(() => $('copy').textContent = T('Namen kopieren', 'Copy names'), 1800); } catch { } });
  try { $('team').checked = true; } catch { }
  applyLang();
  load(false);
})();
