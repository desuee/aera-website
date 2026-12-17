// aerastudios.de – AERA 0.19.0 access: who may use the online features, what is unlocked, which game builds are allowed.
//
// 1) Roles are checked again on the server. The game token carries the Discord roles from sign-in; every ROLE_HOURS the
//    server asks Discord again (bot token, one member). A beta role taken away ends online access within hours, not days.
//    Without DISCORD_BOT_TOKEN (or when Discord does not answer) the token's values count, as before.
// 2) Unlocks ("ent"): Discord roles → unlocks, e.g. a Ko-fi membership gives a role (Ko-fi's own Discord integration),
//    the role gives "pack:…" / "apt:…" in the game. Ko-fi add-ons bought one by one count as "addon:<ICAO>".
//      AERA_ENT_ROLES   roleId=unlock,roleId=unlock   e.g. 1234=pack:europe,1234=apt:LIRF,5678=feat:replays
//      AERA_GATED       JSON: content that needs an unlock and where to get it, shown as a lock in the game, e.g.
//                       {"apt:LIRF":{"label":"Rome pack","url":"https://ko-fi.com/…"}}
// 3) Builds: the game sends X-AERA-Ver and X-AERA-Build (sha256 of its game page). Every game release on GitHub carries
//    aera-build.json {version, buildId}. Known build ids are read from the releases (cached 10 minutes).
//      AERA_BUILD_LOCK=1   online features (multiplayer, ranked, live map, replays) only for known release builds and,
//                          with AERA_MIN_VER, only from that version on. Without it unknown builds are only counted
//                          (/api/aera/studio/builds), so the lock can be switched on after the release is out.
//      AERA_MIN_VER       e.g. 0.19.0
//    The AERA team (TEAM_ROLE_IDS) is never locked out (developer builds).
'use strict';
const beta = require('./beta');

const ROLE_HOURS = +process.env.AERA_ROLE_HOURS || 6;
const GUILD = process.env.DISCORD_GUILD_ID || '';
const BETA_ROLES = (process.env.BETA_ROLE_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const TEAM_ROLES = (process.env.TEAM_ROLE_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const DAPI = () => (process.env.DISCORD_API_URL || 'https://discord.com/api/v10').replace(/\/$/, '');
const LOCK = () => process.env.AERA_BUILD_LOCK === '1';
const ENT_OK = /^[a-z]+:[A-Za-z0-9_.-]{1,40}$/;

function entRoles() {
  const m = new Map();
  for (const part of String(process.env.AERA_ENT_ROLES || '').split(',')) {
    const i = part.indexOf('='); if (i < 1) continue;
    const role = part.slice(0, i).trim(), ent = part.slice(i + 1).trim();
    if (!/^\d+$/.test(role) || !ENT_OK.test(ent)) continue;
    (m.get(role) || m.set(role, []).get(role)).push(ent);
  }
  return m;
}
function gated() {
  try { const o = JSON.parse(process.env.AERA_GATED || '{}'), out = {};
    for (const [k, v] of Object.entries(o || {})) if (ENT_OK.test(k)) out[k] = { label: String(v && v.label || k).slice(0, 60), url: /^https:\/\/(www\.)?ko-fi\.com\//.test(String(v && v.url || '')) ? String(v.url) : '' };
    return out; } catch (_) { return {}; }
}

// ---------------- roles (bot token, one member, cached) ----------------
const ROLES = new Map();   // uid → { t, ok, member, roles }
async function memberLive(uid) {
  const bot = process.env.DISCORD_BOT_TOKEN || '';
  if (!bot || !GUILD || !/^\d+$/.test(String(uid))) return null;
  const c = ROLES.get(String(uid));
  if (c && Date.now() - c.t < ROLE_HOURS * 3600e3) return c;
  try {
    const r = await fetch(`${DAPI()}/guilds/${GUILD}/members/${uid}`, { headers: { Authorization: 'Bot ' + bot }, signal: AbortSignal.timeout(8000) });
    let v;
    if (r.status === 404) v = { t: Date.now(), ok: true, member: false, roles: [] };
    else if (r.ok) v = { t: Date.now(), ok: true, member: true, roles: ((await r.json()).roles || []).map(String) };
    else return c || null;   // rate limit / Discord trouble: keep what we had (or the token)
    ROLES.set(String(uid), v);
    if (ROLES.size > 20000) for (const k of [...ROLES.keys()].slice(0, 5000)) ROLES.delete(k);
    return v;
  } catch (_) { return c || null; }
}
// → { ok, me, beta, team, roles, reason }
async function who(me) {
  if (!me) return { ok: false, reason: 'login' };
  const live = await memberLive(me.id);
  if (!live) return { ok: true, me, beta: !!me.beta, team: me.team === 1, roles: [], live: false };
  const team = live.roles.some(r => TEAM_ROLES.includes(r));
  const isBeta = team || live.roles.some(r => BETA_ROLES.includes(r));
  return { ok: true, me, beta: isBeta, team, roles: live.roles, live: true, reason: isBeta ? '' : (live.member ? 'norole' : 'notmember') };
}
function entOf(w, addons) {
  const out = new Set(), map = entRoles();
  for (const r of w.roles || []) for (const e of map.get(r) || []) out.add(e);
  for (const a of addons || []) out.add('addon:' + String(a).toUpperCase());
  return [...out].filter(e => ENT_OK.test(e)).sort();
}

// ---------------- builds ----------------
const verOf = t => { const m = String(t || '').match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/); return m ? [+m[1], +m[2], +m[3], +(m[4] || 0)] : null; };
const verCmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
let BUILDS = { t: 0, map: new Map(), err: '' };   // buildId → version
async function builds() {
  if (process.env.AERA_DEV_AUTH === '1' && process.env.AERA_BUILDS_MOCK) return new Map(process.env.AERA_BUILDS_MOCK.split(',').map(x => [x.trim(), { version: 'mock' }]));   // local tests only
  if (BUILDS.t && Date.now() - BUILDS.t < 600000) return BUILDS.map;
  try {
    const rel = await beta.releases();
    const map = new Map(BUILDS.map);
    for (const r of rel) for (const a of r.assets || []) {
      if (a.name !== 'aera-build.json' || [...map.values()].some(x => x.asset === a.id)) continue;
      try { const j = JSON.parse(await beta.assetText(a.id)); if (/^[0-9a-f]{64}$/.test(j.buildId || '')) map.set(j.buildId, { version: String(j.version || r.tag), asset: a.id }); }
      catch (e) { console.warn('aera build list', a.id, e.message); }
    }
    BUILDS = { t: Date.now(), map, err: '' };
  } catch (e) { BUILDS = Object.assign({}, BUILDS, { t: Date.now() - 540000, err: e.message }); console.warn('aera build list', e.message); }
  return BUILDS.map;
}
const SEEN = new Map();   // unknown builds (for the studio, before the lock is switched on)
// → null when this client may use online features, else { code, error, reason }
async function clientCheck(c, w) {
  const ver = String(c.ver || ''), build = String(c.build || '').toLowerCase();
  const known = await builds();
  const ok = /^[0-9a-f]{64}$/.test(build) && known.has(build);
  if (!ok) { const k = (ver || '?') + ' ' + (build ? build.slice(0, 12) : 'none'); const s = SEEN.get(k) || { n: 0, last: 0, users: new Set() }; s.n++; s.last = Date.now(); if (w && w.me) s.users.add(String(w.me.id)); SEEN.set(k, s); }
  if (!LOCK() || (w && w.team)) return null;
  const min = verOf(process.env.AERA_MIN_VER || '');
  if (!ok || (min && (!verOf(ver) || verCmp(verOf(ver), min) < 0))) return { code: 426, error: 'This AERA version is not allowed online any more – please update AERA.', reason: 'update' };
  return null;
}
const clientOf = req => ({ ver: req.headers['x-aera-ver'] || '', build: req.headers['x-aera-build'] || '' });
function studio() {
  return { lock: LOCK(), minVer: process.env.AERA_MIN_VER || '', known: [...BUILDS.map].map(([id, v]) => ({ id: id.slice(0, 12), version: v.version })), listError: BUILDS.err,
    unknown: [...SEEN].map(([k, s]) => ({ client: k, hits: s.n, users: s.users.size, last: s.last })).sort((a, b) => b.last - a.last).slice(0, 100),
    roleCache: ROLES.size, roleHours: ROLE_HOURS, entRoles: entRoles().size, gated: Object.keys(gated()) };
}
module.exports = { who, entOf, gated, clientCheck, clientOf, builds, studio, ENT_OK, _reset: () => { ROLES.clear(); BUILDS = { t: 0, map: new Map(), err: '' }; SEEN.clear(); } };
