// aerastudios.de – AERA beta area (/beta): sign in with Discord, download the newest beta build – by Desue
//
// Who gets in: everybody who is on the AERA Discord server and has one of the roles in BETA_ROLE_IDS.
// Take the role away and the next sign-in fails; a session lasts at most SESSION_DAYS.
// The installers live in a PRIVATE GitHub repository (releases). This server streams them to signed-in testers only,
// so the files have no public link.
//
// Environment (Railway → Variables):
//   DISCORD_CLIENT_ID      Discord application → OAuth2 → Client ID
//   DISCORD_CLIENT_SECRET  Discord application → OAuth2 → Client Secret
//   DISCORD_GUILD_ID       ID of the AERA Discord server
//   BETA_ROLE_IDS          comma separated role IDs that may download (Beta Tester, Developer, …)
//   TEAM_ROLE_IDS          comma separated role IDs of the AERA team – only they get the online speech recognition (and always get in)
//   PUBLIC_URL             default https://www.dev-dsue.de   (redirect: PUBLIC_URL/beta/callback)
//   BETA_REPO              default desuee/aera-beta          (private repository with the releases)
//   BETA_GITHUB_TOKEN      fine-grained token with Contents: Read for BETA_REPO (falls back to GITHUB_TOKEN)
//   BETA_SECRET            optional, signs the session cookie (default: derived from the client secret)
//   SESSION_DAYS           default 7
//   RAMP_ROLE_IDS          comma separated role IDs for the AERA Ramp Control beta (own role, separate from BETA_ROLE_IDS; the team always gets in)
//   RAMP_REPO              default desuee/aera-ramp-beta     (private repository with the Ramp Control releases)
//   RAMP_GITHUB_TOKEN      optional token for RAMP_REPO (falls back to BETA_GITHUB_TOKEN / GITHUB_TOKEN – that token then needs access to both repositories)
const crypto = require('crypto');
const { Readable } = require('stream');

const CID = process.env.DISCORD_CLIENT_ID || '';
const CSECRET = process.env.DISCORD_CLIENT_SECRET || '';
const GUILD = process.env.DISCORD_GUILD_ID || '';
const ROLES = (process.env.BETA_ROLE_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
// TEAM_ROLE_IDS: comma separated role IDs of the AERA team (online speech recognition is only for them)
const TEAM = (process.env.TEAM_ROLE_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://www.dev-dsue.de').replace(/\/$/, '');
const REPO = process.env.BETA_REPO || 'desuee/aera-beta';
const TOKEN = process.env.BETA_GITHUB_TOKEN || process.env.GITHUB_TOKEN || '';
// AERA Ramp Control: own private release repository and own Discord role
const RAMP_ROLES = (process.env.RAMP_ROLE_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const RAMP_REPO = process.env.RAMP_REPO || 'desuee/aera-ramp-beta';
const RAMP_TOKEN = process.env.RAMP_GITHUB_TOKEN || TOKEN;
const tokOf = repo => repo === RAMP_REPO ? RAMP_TOKEN : TOKEN;
const SECRET = crypto.createHash('sha256').update(process.env.BETA_SECRET || ('aera-beta:' + CSECRET)).digest();
const DAYS = +process.env.SESSION_DAYS || 7;
const REDIRECT = PUBLIC_URL + '/beta/callback';
const configured = () => !!(CID && CSECRET && GUILD && ROLES.length);

if (!configured()) console.warn('Beta area: DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET / DISCORD_GUILD_ID / BETA_ROLE_IDS not set – /beta sign-in is off.');

// ---------------- signed cookie (survives restarts, nothing stored on the server) ----------------
const b64 = b => Buffer.from(b).toString('base64url');
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
function makeToken(o) { const p = b64(JSON.stringify(o)); return p + '.' + sign(p); }
function readToken(t) {
  if (!t || t.indexOf('.') < 0) return null;
  const [p, s] = t.split('.');
  const a = Buffer.from(sign(p)), b = Buffer.from(s || '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
}
const cookie = (req, n) => { const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : ''; };
const secure = req => (req.headers['x-forwarded-proto'] === 'https' || PUBLIC_URL.startsWith('https')) ? '; Secure' : '';
const user = req => readToken(cookie(req, 'aera_beta'));

// ---------------- GitHub (private releases) ----------------
async function gh(path, tok) {
  tok = tok || TOKEN;
  if (!tok) { const e = new Error('Beta downloads are not set up yet (token missing)'); e.status = 503; throw e; }
  const r = await fetch('https://api.github.com' + path, { headers: { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json', 'User-Agent': 'aera-beta' } });
  if (!r.ok) { const e = new Error(r.status === 404 ? 'No beta release found' : 'GitHub error ' + r.status); e.status = r.status === 404 ? 404 : 502; throw e; }
  return r.json();
}
const caches = {};
async function releases(repo) {
  repo = repo || REPO; const cache = caches[repo] || (caches[repo] = { t: 0, data: null });
  if (cache.data && Date.now() - cache.t < 60000) return cache.data;
  const list = (await gh(`/repos/${repo}/releases?per_page=30`, tokOf(repo))).filter(r => !r.draft);
  Object.assign(cache, { t: Date.now(), data: list.map(r => ({
    tag: r.tag_name, name: r.name || r.tag_name, notes: (r.body || '').slice(0, 6000), date: r.published_at, pre: r.prerelease,
    assets: (r.assets || []).map(a => ({ id: a.id, name: a.name, size: a.size, downloads: a.download_count || 0, sha256: /^sha256:[0-9a-f]{64}$/.test(a.digest || '') ? a.digest.slice(7) : '' })) })) });
  return cache.data;
}

// ---------------- routes ----------------
// returns true when the request was handled
async function handle(req, res, u, p, send, serveFile, pagePath) {
  if (p === '/beta/' ) { res.writeHead(301, { Location: '/beta' }); res.end(); return true; }
  if (p === '/beta') { serveFile(res, pagePath); return true; }

  if (p === '/beta/login') {
    // the sign-in cookies must live on the host Discord sends the user back to (PUBLIC_URL) – start there
    { const want = new URL(PUBLIC_URL).host, here = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim(); if (/(dev-dsue|aerastudios)\.de$/i.test(here) && here !== want) { res.writeHead(302, { Location: PUBLIC_URL + req.url, 'Cache-Control': 'no-store' }); res.end(); return true; } }
    if (!configured()) { res.writeHead(302, { Location: '/beta?e=setup' }); res.end(); return true; }
    const state = crypto.randomBytes(16).toString('hex');
    const q = new URLSearchParams({ client_id: CID, redirect_uri: REDIRECT, response_type: 'code', scope: 'identify guilds.members.read', state, prompt: 'none' });
    res.writeHead(302, { Location: 'https://discord.com/oauth2/authorize?' + q, 'Set-Cookie': `aera_state=${state}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/beta${secure(req)}`, 'Cache-Control': 'no-store' });
    res.end(); return true;
  }

  if (p === '/beta/callback') {
    const fail = code => { res.writeHead(302, { Location: '/beta?e=' + code, 'Set-Cookie': `aera_state=; Max-Age=0; Path=/beta` }); res.end(); return true; };
    const code = u.searchParams.get('code'), state = u.searchParams.get('state');
    if (!code || !state || state !== cookie(req, 'aera_state')) return fail('state');
    try {
      const tok = await fetch('https://discord.com/api/v10/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: CID, client_secret: CSECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT }) }).then(r => r.json());
      if (!tok.access_token) return fail('discord');
      const H = { Authorization: 'Bearer ' + tok.access_token };
      const mr = await fetch(`https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`, { headers: H });
      if (mr.status === 404) return fail('notmember');
      if (!mr.ok) return fail('discord');
      const m = await mr.json();
      const rl = m.roles || [], team = rl.some(r => TEAM.includes(r));
      const aera = team || rl.some(r => ROLES.includes(r)), ramp = team || rl.some(r => RAMP_ROLES.includes(r));
      if (!aera && !ramp) return fail('norole');
      const du = m.user || {};
      const t = makeToken({ id: du.id, name: m.nick || du.global_name || du.username, avatar: du.avatar ? `https://cdn.discordapp.com/avatars/${du.id}/${du.avatar}.png?size=64` : '', exp: Date.now() + DAYS * 864e5, aera: aera ? 1 : 0, ramp: ramp ? 1 : 0 });
      res.writeHead(302, { Location: '/beta', 'Set-Cookie': [`aera_beta=${encodeURIComponent(t)}; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}; Path=/${secure(req)}`, 'aera_state=; Max-Age=0; Path=/beta'], 'Cache-Control': 'no-store' });
      res.end(); console.log('beta sign-in', du.username); try { if (module.exports.onSeen) module.exports.onSeen(du.id, m.nick || du.global_name || du.username); } catch {} return true;
    } catch (e) { console.warn('beta callback', e.message); return fail('discord'); }
  }

  if (p === '/beta/logout') { res.writeHead(302, { Location: '/beta', 'Set-Cookie': 'aera_beta=; Max-Age=0; Path=/' }); res.end(); return true; }

  // cookies from before Ramp Control carry neither flag: they were AERA testers
  const may = (s, app) => !!s && (app === 'ramp' ? s.ramp === 1 : s.aera !== 0);
  if (p === '/api/beta/me') { const s = user(req); send(res, 200, { user: s ? { name: s.name, avatar: s.avatar } : null, aera: may(s, 'aera'), ramp: may(s, 'ramp'), ready: configured() }); return true; }

  if (p === '/api/beta/releases' || p === '/api/beta/ramp/releases') {
    const s = user(req), app = p.includes('/ramp/') ? 'ramp' : 'aera';
    if (!s) { send(res, 401, { error: 'Not signed in' }); return true; }
    if (!may(s, app)) { send(res, 403, { error: 'No beta role for this program' }); return true; }
    try { send(res, 200, { releases: await releases(app === 'ramp' ? RAMP_REPO : REPO) }); } catch (e) { send(res, e.status || 500, { error: e.message }); }
    return true;
  }

  const m = p.match(/^\/beta\/download\/(?:(ramp)\/)?(\d+)$/);
  if (m) {
    const s = user(req), app = m[1] ? 'ramp' : 'aera', repo = app === 'ramp' ? RAMP_REPO : REPO, id = m[2];
    if (!s || !may(s, app)) { res.writeHead(302, { Location: '/beta' }); res.end(); return true; }
    try {
      const rel = await releases(repo), a = rel.flatMap(r => r.assets).find(x => String(x.id) === id);
      if (!a) { send(res, 404, { error: 'File not found' }); return true; }
      // the file itself comes from GitHub (short-lived signed link) – it does not go through this server (Railway bills every byte)
      const loc = await signedUrl(a.id, repo);
      if (loc) { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end();
        console.log('beta download (redirect)', a.name, 'by', s.name); LOG.unshift({ t: Date.now(), file: a.name, user: s.name }); if (LOG.length > 1000) LOG.length = 1000; return true; }
      const r = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${a.id}`, { headers: { Authorization: 'Bearer ' + tokOf(repo), Accept: 'application/octet-stream', 'User-Agent': 'aera-beta' }, redirect: 'follow' });
      if (!r.ok || !r.body) { send(res, 502, { error: 'Download failed (' + r.status + ')' }); return true; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': r.headers.get('content-length') || a.size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
      Readable.fromWeb(r.body).pipe(res);
      console.log('beta download', a.name, 'by', s.name);
      LOG.unshift({ t: Date.now(), file: a.name, user: s.name }); if (LOG.length > 1000) LOG.length = 1000;
    } catch (e) { send(res, e.status || 500, { error: e.message }); }
    return true;
  }
  return false;
}

// GitHub answers an asset request with a redirect to a signed, short-lived storage link (a few minutes): hand that to the
// player instead of streaming 145 MB through this server. Returns null if GitHub did not redirect (then we stream as before).
async function signedUrl(id, repo) {
  repo = repo || REPO;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${id}`, { headers: { Authorization: 'Bearer ' + tokOf(repo), Accept: 'application/octet-stream', 'User-Agent': 'aera-beta' }, redirect: 'manual' });
    const loc = r.headers.get('location');
    try { if (r.body) await r.body.cancel(); } catch (_) {}
    return (r.status >= 300 && r.status < 400 && loc && /^https:\/\//.test(loc)) ? loc : null;
  } catch (e) { console.warn('signedUrl', e.message); return null; }
}
// small text asset of a release (aera-build.json: the build id of a game release), for the online build check
async function assetText(id, repo) {
  repo = repo || REPO;
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${id}`, { headers: { Authorization: 'Bearer ' + tokOf(repo), Accept: 'application/octet-stream', 'User-Agent': 'aera-beta' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('asset ' + id + ': ' + r.status);
  const t = await r.text(); return t.slice(0, 4000);
}
// download statistics for /admin/downloads: counts from GitHub (kept forever) + who downloaded since the last restart
const LOG = [];
async function stats() {
  for (const k in caches) caches[k].t = 0;   // fresh numbers
  const rel = await releases();
  return { since: STARTED, releases: rel.map(r => ({ tag: r.tag, name: r.name, date: r.date, assets: r.assets.map(a => ({ name: a.name, size: a.size, downloads: a.downloads })) })),
    log: LOG.slice(0, 300), users: Object.entries(LOG.reduce((m, x) => (m[x.user] = (m[x.user] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]) };
}
const STARTED = Date.now();
// ---------------- shared with aera-online.js (in-game beta gate + auto-update) ----------------
// roles of a user on the AERA server, from a Discord user access token with scope guilds.members.read
// → { ok, beta, reason }   reason: 'notmember' | 'norole' | 'discord' | 'off'
async function memberCheck(accessToken) {
  if (!GUILD || !ROLES.length) return { ok: false, beta: false, reason: 'off' };
  const mr = await fetch(`https://discord.com/api/v10/users/@me/guilds/${GUILD}/member`, { headers: { Authorization: 'Bearer ' + accessToken } });
  if (mr.status === 404) return { ok: true, beta: false, reason: 'notmember' };
  if (!mr.ok) return { ok: false, beta: false, reason: 'discord' };
  const m = await mr.json();
  const team = (m.roles || []).some(r => TEAM.includes(r));
  const beta = team || (m.roles || []).some(r => ROLES.includes(r));   // the team always gets in
  const ramp = team || (m.roles || []).some(r => RAMP_ROLES.includes(r));   // AERA Ramp Control beta (own role)
  return { ok: true, beta, ramp, team, reason: beta ? '' : 'norole', nick: m.nick || '' };
}
// stream one release asset (by id) to the response; returns false when the asset is unknown
async function pipeAsset(res, id, who, repo) {
  repo = repo || REPO;
  const rel = await releases(repo), a = rel.flatMap(r => r.assets).find(x => String(x.id) === String(id));
  if (!a) return false;
  const loc = await signedUrl(a.id, repo);
  if (loc) { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); res.end();
    console.log('aera update download (redirect)', a.name, 'by', who); LOG.unshift({ t: Date.now(), file: a.name, user: who + ' (in-game)' }); if (LOG.length > 1000) LOG.length = 1000; return true; }
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${a.id}`, { headers: { Authorization: 'Bearer ' + tokOf(repo), Accept: 'application/octet-stream', 'User-Agent': 'aera-beta' }, redirect: 'follow' });
  if (!r.ok || !r.body) { const e = new Error('Download failed (' + r.status + ')'); e.status = 502; throw e; }
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': r.headers.get('content-length') || a.size,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  Readable.fromWeb(r.body).pipe(res);
  console.log('aera update download', a.name, 'by', who);
  LOG.unshift({ t: Date.now(), file: a.name, user: who + ' (in-game)' }); if (LOG.length > 1000) LOG.length = 1000;
  return true;
}
const gateReady = () => !!(GUILD && ROLES.length);
// all members with a beta role (admin: who is inactive). Needs DISCORD_BOT_TOKEN (the bot is on the AERA server) and
// "Server Members Intent" switched on for the bot in the Discord Developer Portal. Cached 5 minutes.
const BOT = process.env.DISCORD_BOT_TOKEN || '';
const DAPI = (process.env.DISCORD_API_URL || 'https://discord.com/api/v10').replace(/\/$/, '');   // only for local tests
let memCache = { t: 0, data: null };
async function betaMembers(force) {
  if (!BOT) { const e = new Error('DISCORD_BOT_TOKEN fehlt auf dem Server'); e.status = 503; e.code = 'nobot'; throw e; }
  if (!GUILD || !ROLES.length) { const e = new Error('DISCORD_GUILD_ID / BETA_ROLE_IDS fehlen'); e.status = 503; e.code = 'noroles'; throw e; }
  if (!force && memCache.data && Date.now() - memCache.t < 300000) return memCache.data;
  const out = []; let after = '0';
  for (let page = 0; page < 50; page++) {
    const r = await fetch(`${DAPI}/guilds/${GUILD}/members?limit=1000&after=${after}`, { headers: { Authorization: 'Bot ' + BOT }, signal: AbortSignal.timeout(15000) });
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(z => setTimeout(z, Math.min(5000, (j.retry_after || 1) * 1000))); page--; continue; }
    if (!r.ok) { const j = await r.json().catch(() => ({})); const e = new Error(r.status === 403 ? 'Discord verweigert die Mitgliederliste – beim Bot „Server Members Intent“ einschalten' : r.status === 401 ? 'DISCORD_BOT_TOKEN ist ungültig' : 'Discord: ' + (j.message || r.status)); e.status = 502; e.code = r.status === 403 ? 'intent' : 'discord'; throw e; }
    const L = await r.json(); if (!Array.isArray(L) || !L.length) break;
    for (const m of L) { const u = m.user || {}; if (u.bot) continue; const roles = m.roles || [];
      if (!roles.some(x => ROLES.includes(x))) continue;
      out.push({ id: u.id, name: m.nick || u.global_name || u.username, user: u.username, avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : '', joined: m.joined_at ? Date.parse(m.joined_at) : null, team: roles.some(x => TEAM.includes(x)) }); }
    after = L[L.length - 1].user.id; if (L.length < 1000) break;
  }
  memCache = { t: Date.now(), data: out }; return out;
}
// admin (/admin/aktiv): take the beta role(s) away from several testers at once. Only the roles from BETA_ROLE_IDS are
// removed; team members are never touched. Needs "Manage Roles" for the bot, and the bot role must be above the beta role.
async function betaRevoke(ids, by) {
  if (!BOT) { const e = new Error('DISCORD_BOT_TOKEN fehlt auf dem Server'); e.status = 503; throw e; }
  if (!GUILD || !ROLES.length) { const e = new Error('DISCORD_GUILD_ID / BETA_ROLE_IDS fehlen'); e.status = 503; throw e; }
  const H = { Authorization: 'Bot ' + BOT };
  const call = async (url, opt) => { for (let i = 0; i < 6; i++) {
    const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(15000) }, opt));
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(z => setTimeout(z, Math.min(10000, (j.retry_after || 1) * 1000 + 100))); continue; }
    return r; } throw new Error('Discord rate limit'); };
  const done = [], skipped = [], failed = [];
  for (const id of [...new Set(ids.map(String))].filter(x => /^\d{5,25}$/.test(x))) {
    try {
      const mr = await call(`${DAPI}/guilds/${GUILD}/members/${id}`, { headers: H });
      if (mr.status === 404) { skipped.push({ id, why: 'not on the server' }); continue; }
      if (!mr.ok) { failed.push({ id, why: 'Discord ' + mr.status }); continue; }
      const m = await mr.json(); const roles = m.roles || [], name = m.nick || (m.user && (m.user.global_name || m.user.username)) || id;
      if (roles.some(x => TEAM.includes(x))) { skipped.push({ id, name, why: 'team' }); continue; }
      const take = roles.filter(x => ROLES.includes(x));
      if (!take.length) { skipped.push({ id, name, why: 'no beta role' }); continue; }
      let ok = true, why = '';
      for (const rid of take) {
        const r = await call(`${DAPI}/guilds/${GUILD}/members/${id}/roles/${rid}`, { method: 'DELETE', headers: Object.assign({ 'X-Audit-Log-Reason': encodeURIComponent('AERA beta removed by ' + (by || 'admin')) }, H) });
        if (!(r.ok || r.status === 204)) { ok = false; why = r.status === 403 ? 'bot may not remove the role (Manage Roles / role order)' : 'Discord ' + r.status; break; }
      }
      (ok ? done : failed).push(ok ? { id, name } : { id, name, why });
    } catch (e) { failed.push({ id, why: e.message }); }
  }
  memCache = { t: 0, data: null };
  console.log('beta revoke by', by, 'done', done.length, 'skipped', skipped.length, 'failed', failed.length);
  return { ok: true, done, skipped, failed };
}
// when somebody got a beta role: Discord keeps the audit log for 45 days ("member role update", type 25).
// Needs "View Audit Log" for the bot. Returns { userId: { t, by } } with the LATEST time a beta role was added.
let grCache = { t: 0, data: null };
const snowT = id => Number((BigInt(id) >> 22n) + 1420070400000n);
async function betaGrants(force) {
  if (!BOT || !GUILD || !ROLES.length) return {};
  if (!force && grCache.data && Date.now() - grCache.t < 300000) return grCache.data;
  const out = {}; let before = '';
  for (let page = 0; page < 60; page++) {
    const r = await fetch(`${DAPI}/guilds/${GUILD}/audit-logs?action_type=25&limit=100${before ? '&before=' + before : ''}`, { headers: { Authorization: 'Bot ' + BOT }, signal: AbortSignal.timeout(15000) });
    if (r.status === 429) { const j = await r.json().catch(() => ({})); await new Promise(z => setTimeout(z, Math.min(5000, (j.retry_after || 1) * 1000))); page--; continue; }
    if (!r.ok) { const e = new Error(r.status === 403 ? 'Bot darf das Audit-Log nicht lesen („Audit-Log anzeigen“ fehlt)' : 'Discord Audit-Log: ' + r.status); e.status = r.status; e.code = r.status === 403 ? 'audit' : 'discord'; throw e; }
    const j = await r.json(); const L = (j && j.audit_log_entries) || []; if (!L.length) break;
    for (const e of L) { if (!e.target_id) continue;
      const add = (e.changes || []).some(c => c.key === '$add' && (c.new_value || []).some(x => ROLES.includes(String(x.id))));
      if (!add) continue; const t = snowT(e.id); if (!out[e.target_id] || out[e.target_id].t < t) out[e.target_id] = { t, by: e.user_id || '' }; }
    before = L[L.length - 1].id; if (L.length < 100) break;
  }
  grCache = { t: Date.now(), data: out }; return out;
}
module.exports = { assetText, RAMP_REPO, rampReady: () => RAMP_ROLES.length > 0, handle, stats, releases, memberCheck, pipeAsset, gateReady, DAYS, betaMembers, betaGrants, betaRevoke, teamReady: () => TEAM.length > 0 };
