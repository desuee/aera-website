// /admin/aktiv – who of the beta testers (Discord role) still plays AERA. Data: /api/beta/activity (admin login only).
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dt = t => t ? new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '–';
  const ago = d => d == null ? '–' : d === 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} T.`;
  let D = null, filter = 'all', sort = { k: 'lastAny', dir: 1 };
  const lim = () => +$('lim').value || 14;
  // never = nothing at all since tracking started; old = last activity older than the limit; ok = active
  const grace = () => +$('grace').value || 7;
  // beta since: audit log time, else "known since" (first time this page saw the role) – that is only a lower bound
  const gotT = r => r.got || null, gotDays = r => r.got ? r.gotDays : null;
  const isNew = r => { const d = gotDays(r); return d != null ? d < grace() : !D.grantOk && r.firstSeen != null && Math.floor((Date.now() - r.firstSeen) / 864e5) < grace(); };
  const status0 = r => r.lastAny != null && r.lastDays < lim() ? 'ok' : isNew(r) ? 'new' : r.lastAny == null ? 'never' : 'old';
  // "behalten" (note + tick, e.g. holiday or exams): never a kick candidate
  const status = r => { const s = status0(r); return r.keep && (s === 'never' || s === 'old') ? 'keep' : s; };
  const ST = { never: 'nie aktiv', old: 'inaktiv', ok: 'aktiv', new: 'neu (Schonfrist)', keep: 'behalten' };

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
    const all = D.list, n = s => all.filter(r => status(r) === s).length, out = all.filter(r => (status(r) === 'never' || status(r) === 'old') && !r.team).length;
    const card = (k, label, val, cls) => `<button class="card ${cls || ''} ${filter === k ? 'on' : ''}" data-f="${k}">${label}<b>${val}</b></button>`;
    $('cards').innerHTML = card('all', 'Beta-Tester', all.length) + card('ok', `Aktiv (< ${lim()} Tage)`, n('ok'), 'grn') + card('old', `Inaktiv (≥ ${lim()} Tage)`, n('old'), 'amb')
      + card('never', 'Nie aktiv', n('never'), 'red') + card('new', `Neu (< ${grace()} Tage Beta)`, n('new'), 'blu') + card('keep', 'Mit Notiz / behalten', all.filter(r => r.keep || r.note).length, 'blu') + card('out', 'Rauswurf-Kandidaten', out, 'red');
    const L = rows();
    $('t').querySelector('tbody').innerHTML = L.map(r => { const s = status(r);
      return `<tr><td class="nm">${r.avatar ? `<img src="${esc(r.avatar)}" alt="">` : '<i></i>'}<span><b>${esc(r.name)}</b>${r.online ? ' ●' : ''} <span class="u">@${esc(r.user)}</span>${r.team ? ' <span class="tag">TEAM</span>' : ''}</span></td>`
        + `<td><span class="st ${s}">${ST[s]}</span></td><td class="nt"><label title="Behalten – nie Rauswurf-Kandidat"><input type="checkbox" data-keep="${esc(r.id)}" ${r.keep ? 'checked' : ''}>🛡</label><input type="text" data-note="${esc(r.id)}" value="${esc(r.note || '')}" placeholder="Notiz (z. B. Urlaub bis 15.12.)" maxlength="300"></td><td class="n" title="${r.got ? 'aus dem Discord-Audit-Log' : 'Audit-Log kennt es nicht – Rolle bekannt seit'}">${r.got ? dt(r.got) + ' <span class=u>(' + ago(r.gotDays) + ')</span>' : '<span class=u>≤ ' + dt(r.firstSeen) + '</span>'}</td><td class="n">${ago(r.lastDays)}</td><td class="n">${r.played ? dt(r.played) : '–'}</td><td class="n">${r.opened ? dt(r.opened) : '–'}</td>`
        + `<td class="n">${r.min}</td><td class="n">${r.shifts}</td><td class="n">${r.mp}</td><td class="n">${r.ranked || 0}</td><td>${esc(r.ver || '–')}</td><td class="n">${dt(r.joined)}</td></tr>`; }).join('')
      || '<tr><td colspan="13" style="opacity:.6">Niemand in dieser Auswahl.</td></tr>';
    $('t').querySelectorAll('th').forEach(th => th.textContent = th.textContent.replace(/ [▲▼]$/, '') + (th.dataset.s === sort.k ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''));
  }
  async function load(fresh) {
    $('sub').textContent = 'Lade die Beta-Rolle von Discord …';
    try {
      const r = await fetch('/api/beta/activity' + (fresh ? '?fresh=1' : ''), { credentials: 'same-origin', cache: 'no-store' });
      if (r.status === 401) { location.href = '/admin/'; return; }
      const j = await r.json();
      if (!r.ok) { $('sub').innerHTML = `<span class="err">${esc(j.error || 'Fehler')}</span>` + (j.code === 'nobot' ? '<br>Railway → Variables → <b>DISCORD_BOT_TOKEN</b> anlegen (Token deines AERA-Bots, selbst eintragen).' : j.code === 'intent' ? '<br>Discord Developer Portal → deine Bot-App → Bot → <b>Server Members Intent</b> einschalten.' : ''); return; }
      D = j; D.grantOk = !j.grantErr;
      const since = Math.min(...[j.since, j.seenSince].filter(Boolean));
      $('sub').innerHTML = `${j.list.length} Tester mit der Beta-Rolle. Aktiv heißt: gespielt, das Spiel geöffnet oder auf /beta angemeldet.`;
      $('note').innerHTML = `Rückblick: Schichten seit <b>${dt(j.since)}</b> (Live-Karte, ab Spielversion 0.16.44 und nur mit Discord-Login im Spiel), Ranked seit <b>${dt(j.rankedSince)}</b>, „Spiel geöffnet“ und /beta-Login seit <b>${dt(j.seenSince)}</b>. ` +
        'Was davor war, wurde nirgends gespeichert. „Nie aktiv“ heißt also: in diesem Zeitraum nichts. Die Rolle wird hier nicht entfernt.' +
        '<br>„Beta seit“ kommt aus dem Discord-Audit-Log (45 Tage) und wird ab jetzt gespeichert. Wer in der Schonfrist ist, steht nie bei den Rauswurf-Kandidaten.' + (j.grantErr ? `<br><span class="err">Beta seit fehlt: ${esc(j.grantErr)} – Server-Einstellungen → Rollen → Bot-Rolle → „Audit-Log anzeigen“ an.</span>` : '');
      render();
    } catch (e) { $('sub').innerHTML = `<span class="err">Laden fehlgeschlagen: ${esc(e.message)}</span>`; }
  }
  function csv() {
    const L = rows(), q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const head = ['Discord-ID', 'Name', 'Discord-Name', 'Team', 'Status', 'Notiz', 'Behalten', 'Beta seit', 'Tage seit aktiv', 'Zuletzt gespielt', 'Spiel geöffnet', 'Minuten', 'Schichten', 'MP', 'Ranked', 'Version', 'Auf Discord seit'];
    const body = L.map(r => [r.id, r.name, r.user, r.team ? 'ja' : '', ST[status(r)], r.note || '', r.keep ? 'ja' : '', r.got ? dt(r.got) : '', r.lastDays == null ? '' : r.lastDays, r.played ? dt(r.played) : '', r.opened ? dt(r.opened) : '', r.min, r.shifts, r.mp, r.ranked || 0, r.ver, dt(r.joined)].map(q).join(';'));
    const b = new Blob(['﻿' + [head.map(q).join(';'), ...body].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `aera-beta-aktivitaet-${filter}-${new Date().toISOString().slice(0, 10)}.csv`; document.body.appendChild(a); a.click(); a.remove();
  }
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; render(); return; }
    const th = e.target.closest('th[data-s]'); if (th) { sort = { k: th.dataset.s, dir: sort.k === th.dataset.s ? -sort.dir : (['name', 'st', 'ver'].includes(th.dataset.s) ? 1 : -1) }; if (th.dataset.s === 'lastAny' && sort.k === 'lastAny') { /* toggled above */ } render(); }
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
  $('copy').addEventListener('click', async () => { if (!D) return; const t = rows().map(r => '@' + r.user).join('\n'); try { await navigator.clipboard.writeText(t); $('copy').textContent = `${rows().length} kopiert ✓`; setTimeout(() => $('copy').textContent = 'Namen kopieren', 1800); } catch { } });
  try { $('team').checked = true; } catch { }
  load(false);
})();
