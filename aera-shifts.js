// aerastudios.de – AERA shift statistics (for AERA Wrapped): the game sends one small record per finished shift, the server
// checks it and adds it to the player's totals of that calendar year. The record itself is not kept: only sums, best values,
// short top lists and the ids of the last weeks (so that a record sent twice counts once).
//
//   DATA_DIR/shifts/<user id>.json   { v, ids, day, y: { "2026": totals } }   read when needed, written a few seconds later
//   DATA_DIR/shifts/_all.json        sums over all players per year, so that no request has to read every file
//
// Routes and room members: aera-online.js. Format of the record: AERA.shift in the game (version 1).
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');

const DATA_DIR = process.env.AERA_DATA_DIR || '';
const DIR = DATA_DIR ? path.join(DATA_DIR, 'shifts') : path.join(os.tmpdir(), 'aera-shifts');
const MAX_BYTES = 8192;            // size of one record
const PER_DAY = 40;                // records per player and day
const SPEED = 3, SLOW = 0.5;       // fastest / slowest simulation speed in the game
const MAX_AGE = 62 * 864e5;        // a shift played offline may arrive later; ids are remembered just as long
const SKEW = 10 * 60e3;            // the clock of the player's PC may be a little ahead
const IN_MEMORY = 200;             // players kept in memory at once (active in the last minutes)

// ---------------- checking a record ----------------
// Two kinds of numbers: sums also go into the totals of all players and have to be possible in the time of the shift. Best
// values only stand on the player's own page; there an odd value is left out instead of losing the whole shift.
const CMD = ['clr', 'push', 'taxi', 'cross', 'luw', 'to', 'land', 'hdg', 'alt', 'spd', 'dct', 'app', 'hold', 'ga', 'ho', 'oth'];
const GRADES = ['A+', 'A', 'B', 'C', 'D', 'E'];
const EMG = ['med', 'engine', 'press', 'hyd', 'rcf', 'hij', 'bird'];
const RE = {
  id: /^[0-9a-f]{12}$/, ver: /^\d{1,3}(?:\.\d{1,4}){2,3}$/, icao: /^[A-Z]{4}$/, station: /^[A-Z]{4}(?:_[A-Z0-9]{1,6}){1,3}$/, sector: /^[A-Z0-9_+-]{1,12}$/,
  seat: /^[A-Z][A-Z0-9]{1,5}$/, room: /^[A-Z0-9]{5}$/, call: /^(?=.*[A-Z])[A-Z0-9]{2,8}$/, rwy: /^(?:0[1-9]|[12]\d|3[0-6])[LCR]?$/, airline: /^[A-Z]{3}$/, type: /^[A-Z][A-Z0-9]{1,3}$/,
};
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== null ? o[k] : undefined;

// highest believable count in d simulated seconds – generous, one player can have a whole tower at three times the traffic
const PLANES = d => 60 + d / 12, MOVES = d => 10 + d / 25, SLIPS = d => 20 + d / 20;
const LIMIT = { ac: PLANES, arr: PLANES, dep: PLANES, ovr: PLANES, hvy: PLANES, sup: PLANES, land: MOVES, to: MOVES, ho: d => 40 + d / 10, ga: MOVES,
  sep: SLIPS, lost: SLIPS, mva: SLIPS, edr: SLIPS, tel: d => 10 + d / 10, emg: d => 3 + d / 60, emgOk: d => 3 + d / 60 };
const RADIO = { tx: 1, v: 1, ty: 1, cl: 1, again: .5, rbBad: .5, rbFix: .5 };   // most per simulated second

// → { r } the record cut to the known fields, or { why: [fields that cannot be right] }
function check(b, now, aptOk) {
  const why = [], r = {};
  if (!isObj(b) || own(b, 'v') !== 1) return { why: ['format'] };
  const bad = k => { why.push(k); return undefined; };
  const num = (o, k, lo, hi, must, name) => { const v = own(o, k); if (v === undefined) return must ? bad(name || k) : undefined;
    return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : bad(name || k); };
  // a text that is needed has to fit, any other one is left out when it does not look right
  const word = (o, k, re, must) => { const v = own(o, k); if (v === undefined) return must ? bad(k) : undefined; if (typeof v !== 'string') return bad(k); return re.test(v) ? v : must ? bad(k) : undefined; };
  const oneOf = (o, k, list, must) => { const v = own(o, k); if (v === undefined) return must ? bad(k) : undefined; return list.includes(v) ? v : bad(k); };
  // list with fixed places, numbers [from, to] or patterns; an unknown kind of callsign or runway leaves the entry out
  const tuple = (k, spec) => { const v = own(b, k); if (v === undefined) return undefined; if (!Array.isArray(v) || v.length < spec.length) return bad(k);
    const o = []; for (let i = 0; i < spec.length; i++) { const s = spec[i], x = v[i];
      if (s instanceof RegExp) { if (typeof x !== 'string') return bad(k); if (!s.test(x)) return undefined; o.push(x); }
      else { if (typeof x !== 'number' || !(x >= s[0] && x <= s[1])) return bad(k); o.push(Math.round(x)); } }
    return o; };
  const counts = (k, re, sum) => { const v = own(b, k); if (v === undefined) return undefined; if (!isObj(v) || Object.keys(v).length > 40) return bad(k);
    const o = {}; let n = 0; for (const [x, c] of Object.entries(v)) { if (!re.test(x)) continue; if (typeof c !== 'number' || !(c >= 0)) return bad(k); if (c >= 1) { o[x] = Math.round(c); n += o[x]; } }
    return n <= sum ? o : bad(k); };

  r.id = word(b, 'id', RE.id, true); r.part = num(b, 'part', 1, 99) || 1; r.ver = word(b, 'ver', RE.ver);
  r.t0 = num(b, 't0', now - MAX_AGE - 7 * 864e5, now + SKEW, true); r.t1 = num(b, 't1', now - MAX_AGE, now + SKEW, true); r.tz = num(b, 'tz', -720, 840, true);
  r.mode = oneOf(b, 'mode', ['twr', 'app', 'ctr'], true); r.apt = word(b, 'apt', RE.icao, true); r.cs = word(b, 'cs', RE.station);
  r.kind = oneOf(b, 'kind', ['solo', 'all', 'mp', 'ranked'], true); r.why = oneOf(b, 'why', ['time', 'early', 'menu']);
  if (r.mode === 'ctr') r.sec = word(b, 'sec', RE.sector);
  if (r.kind === 'mp') r.room = word(b, 'room', RE.room);
  if (r.apt && r.mode && aptOk && !aptOk(r)) bad('apt');
  { const v = own(b, 'pos'); if (v !== undefined) { if (!Array.isArray(v) || v.length > 20) bad('pos'); else r.pos = [...new Set(v.filter(x => typeof x === 'string' && RE.seat.test(x)))]; } }
  r.dur = num(b, 'dur', r.part > 1 ? 1 : 180, 86400, true); r.real = num(b, 'real', 1, 7 * 86400, true);
  if (why.length) return { why };

  // times have to fit together: not over before it began, and no faster than the simulation can run
  const wall = (r.t1 - r.t0) / 1000, d = r.dur;
  if (!(r.t1 > r.t0)) return { why: ['time'] };
  if (r.real > wall + 60 || d > wall * SPEED + 60 || d > r.real * SPEED + 60) return { why: ['dur'] };

  r.score = num(b, 'score', -2000 - d * 2, 2000 + d / 2); r.grade = oneOf(b, 'grade', GRADES); r.best = own(b, 'best') === 1 ? 1 : undefined;
  for (const k of Object.keys(LIMIT)) r[k] = num(b, k, 0, LIMIT[k](d));
  const ac = r.ac === undefined ? PLANES(d) : r.ac, over = r.part > 1;   // overtime: something that began in part 1 may end here
  for (const k of ['arr', 'dep', 'ovr']) if ((r[k] || 0) > ac) bad(k);
  if ((r.hvy || 0) + (r.sup || 0) > ac) bad('hvy');
  if (over) r.old = num(b, 'old', 0, ac);   // aircraft of this part that part 1 has already counted
  if (!over && (r.emgOk || 0) > (r.emg || 0)) bad('emgOk');
  { const v = own(b, 'em'); if (v !== undefined) { if (!Array.isArray(v) || v.length > LIMIT.emg(d)) bad('em');
    else { r.em = []; for (const e of v) { if (!Array.isArray(e) || typeof e[0] !== 'string' || (e[1] !== 0 && e[1] !== 1)) { bad('em'); break; }
      r.em.push([EMG.includes(e[0]) ? e[0] : 'oth', e[1], typeof e[2] === 'number' && e[2] >= 0 && e[2] <= 86400 ? Math.round(e[2]) : null]); } } } }
  { const v = own(b, 'rd'); if (v !== undefined) { if (!isObj(v)) bad('rd'); else { const q = r.rd = {};
    for (const k of Object.keys(RADIO)) q[k] = num(v, k, 0, 20 + d * RADIO[k], false, 'rd.' + k);
    q.sec = num(v, 'sec', 0, r.real + 60, false, 'rd.sec'); q.long = num(v, 'long', 0, 86400, false, 'rd.long');
    if ((q.v || 0) + (q.ty || 0) + (q.cl || 0) > (q.tx || 0) * 1.1 + 5) bad('rd.tx'); if (!over && (q.rbFix || 0) > (q.rbBad || 0)) bad('rd.rbFix'); } } }
  { const v = own(b, 'cmd'); if (v !== undefined) { if (!isObj(v)) bad('cmd'); else { r.cmd = {}; for (const k of CMD) { const x = num(v, k, 0, 40 + d, false, 'cmd.' + k); if (x) r.cmd[k] = x; }
    if (Object.values(r.cmd).reduce((s, n) => s + n, 0) > 40 + d * 2) bad('cmd'); } } }
  r.peak = tuple('peak', [[0, 1000], [0, 86400]]); if (r.peak) r.peak[0] = Math.min(r.peak[0], ac, 200);   // several windows of one player are added up in the game
  { const v = own(b, 'hr'); if (v !== undefined) { if (!isObj(v)) bad('hr'); else { r.hr = {}; for (const k of ['land', 'to', 'ho']) r.hr[k] = num(v, k, 0, r[k] || 0, false, 'hr.' + k) || 0; } } }
  r.near = tuple('near', [[0, 5000], [0, 60000], RE.call, RE.call]); r.fin = tuple('fin', [[0, 5000], RE.call, RE.call, RE.rwy]);
  r.clean = num(b, 'clean', 0, 86400); r.stay = tuple('stay', [[0, 86400], RE.call]); r.gsx = tuple('gsx', [[0, 800], RE.call]);
  // distances: at most 700 kt in the air and 40 kt on the ground, for every aircraft and the whole time
  r.nm = num(b, 'nm', 0, 50 + ac * d / 3600 * 700); r.twy = num(b, 'twy', 0, 10 + ac * d / 3600 * 75);
  { const n = Math.max(ac, (r.cmd && r.cmd.dct) || 0) * 300 + 5; r.cut = num(b, 'cut', -n, n); }
  r.hpw = tuple('hpw', [[0, ac * (d + (over ? 3600 : 0))], [0, ac]]);
  { const v = own(b, 'rwy'); if (v !== undefined) { if (!isObj(v) || Object.keys(v).length > 16) bad('rwy'); else { r.rwy = {}; let l = 0, t = 0;
    for (const [k, x] of Object.entries(v)) { if (!RE.rwy.test(k)) continue; if (!Array.isArray(x) || x.length < 2 || !x.slice(0, 2).every(n => typeof n === 'number' && n >= 0)) { bad('rwy'); break; }
      r.rwy[k] = [Math.round(x[0]), Math.round(x[1])]; l += r.rwy[k][0]; t += r.rwy[k][1]; }
    if (l > (r.land || 0) || t > (r.to || 0)) bad('rwy'); } } }
  r.al = counts('al', RE.airline, ac); r.ty = counts('ty', RE.type, ac); r.ap = counts('ap', RE.icao, 2 * ac);   // an overflight has two other ends
  { const v = own(b, 'csn'); if (v !== undefined) { if (!Array.isArray(v) || v.length > 300 || v.length > PLANES(d)) bad('csn'); else r.csn = [...new Set(v.filter(x => typeof x === 'string' && RE.call.test(x)))]; } }
  { const v = own(b, 'wx'); if (v !== undefined) { if (!isObj(v)) bad('wx'); else { const w = r.wx = {}; for (const [k, hi] of [['wd', 360], ['ws', 150], ['gu', 200], ['xw', 150], ['vis', 100000], ['ceil', 60000]]) w[k] = num(v, k, 0, hi, false, 'wx.' + k);
    for (const k of ['ts', 'ra', 'sn', 'ngt']) if (own(v, k)) w[k] = 1; } } }
  return why.length ? { why: [...new Set(why)] } : { r };
}

// ---------------- files ----------------
const USERS = new Map(), LOADING = new Map();   // user id → { d: content of his file, used, dirty }: only players who are active right now
let ALL = null, allDirty = false, allLoad = null;
const fileOf = uid => path.join(DIR, String(uid).replace(/[^\w-]/g, '') + '.json'), ALLFILE = path.join(DIR, '_all.json');
const write = (file, o) => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(o)); fs.renameSync(file + '.tmp', file); };
const usable = d => isObj(d) && d.v === 1 && isObj(d.y);
const files = async () => { try { return (await fs.promises.readdir(DIR)).filter(f => /^[\w-]+\.json$/.test(f) && f !== '_all.json'); } catch (_) { return []; } };

async function load(uid) {
  uid = String(uid); const u = USERS.get(uid); if (u) { u.used = Date.now(); return u; }
  if (LOADING.has(uid)) return LOADING.get(uid);
  const p = (async () => { let d = null;
    try { d = JSON.parse(await fs.promises.readFile(fileOf(uid), 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') { console.warn('aera-shifts: cannot read', uid, e.message); if (!(e instanceof SyntaxError)) throw e; } }   // a disk error must not end in an empty file
    const x = { d: usable(d) ? d : { v: 1, ids: [], day: [0, 0], y: {} }, used: Date.now(), dirty: false }; USERS.set(uid, x); return x; })().finally(() => LOADING.delete(uid));
  LOADING.set(uid, p); return p;
}
function loadAll() {
  if (ALL) return Promise.resolve(ALL);
  return allLoad || (allLoad = (async () => { let d = null; try { d = JSON.parse(await fs.promises.readFile(ALLFILE, 'utf8')); } catch (_) {}
    if (!usable(d)) d = await rebuild();   // first start or damaged file: add all players up once
    ALL = d; allLoad = null; return ALL; })());
}
async function rebuild() {
  const d = { v: 1, y: {} }, L = await files();
  for (const f of L) { try { const o = JSON.parse(await fs.promises.readFile(path.join(DIR, f), 'utf8')); if (usable(o)) for (const y of Object.keys(o.y)) into(allYear(d, y), f.slice(0, -5), o.y[y], 1); } catch (e) { console.warn('aera-shifts rebuild', f, e.message); } }
  if (L.length) allDirty = true; return d;
}
function flush() {
  for (const [uid, u] of USERS) if (u.dirty) { try { write(fileOf(uid), u.d); u.dirty = false; } catch (e) { console.warn('aera-shifts save', e.message); } }
  if (allDirty && ALL) { try { write(ALLFILE, ALL); allDirty = false; } catch (e) { console.warn('aera-shifts save', e.message); } }
  const old = [...USERS].filter(([, u]) => !u.dirty).sort((a, b) => a[1].used - b[1].used), now = Date.now();
  for (const [uid, u] of old) if (USERS.size > IN_MEMORY || now - u.used > 10 * 60e3) USERS.delete(uid);
}
setInterval(flush, 5000).unref();

// ---------------- totals ----------------
// adds (s = 1) or takes away (s = -1) every number of b in a, same shape on both sides
function merge(a, b, s) {
  for (const k of Object.keys(b)) { const v = b[k]; if (typeof v === 'number') { a[k] = (a[k] || 0) + s * v; if (!a[k]) delete a[k]; } else if (isObj(v)) merge(a[k] || (a[k] = {}), v, s); }
  return a;
}
const SHARED = ['mode', 'cmd', 'gr', 'kind', 'apt'];   // the part of a player's year that also counts for all players together
const allYear = (d, y) => d.y[y] || (d.y[y] = { p: {}, mode: {}, cmd: {}, gr: {}, kind: {}, apt: {} });
const sumOf = (Y, k) => Object.values(Y.mode).reduce((n, m) => n + (m[k] || 0), 0);
const line = Y => [Math.round(sumOf(Y, 'r') / 60), sumOf(Y, 'n')];   // minutes and shifts of one player
function into(A, uid, Y, s) { for (const k of SHARED) merge(A[k], Y[k] || {}, s); if (s < 0) delete A.p[uid]; else A.p[uid] = line(Y); }
const top = (o, n) => Object.entries(o || {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
const trim = (o, n) => { if (Object.keys(o).length <= n * 1.5) return; const keep = new Set(top(o, n).map(x => x[0])); for (const k of Object.keys(o)) if (!keep.has(k)) delete o[k]; };
// callsign → the days it was there; the ones that came least and longest ago go first
const trimCalls = (o, n) => { const k = Object.keys(o); if (k.length <= n * 1.3) return; const lastDay = x => o[x][o[x].length - 1];
  for (const x of k.sort((a, b) => o[a].length - o[b].length || lastDay(a) - lastDay(b)).slice(0, k.length - n)) delete o[x]; };

const localDay = ms => { const d = new Date(ms), y = d.getUTCFullYear(); return [y, Math.floor((ms - Date.UTC(y, 0, 1)) / 864e5) + 1]; };   // [year, day of the year]
// what falls into each local hour: [year, day of the year, weekday (0 = Monday), hour, minutes]
function hours(t, sec) {
  const out = []; let a = t; const e = a + sec * 1000;
  while (a < e) { const d = new Date(a), n = Math.min(e, Math.floor(a / 36e5 + 1) * 36e5); out.push([...localDay(a), (d.getUTCDay() + 6) % 7, d.getUTCHours(), (n - a) / 6e4]); a = n; }
  return out;
}
const yearOf = r => localDay(r.t0 + r.tz * 60e3)[0];
const SUMS = ['ac', 'arr', 'dep', 'ovr', 'hvy', 'sup', 'land', 'to', 'ho', 'ga', 'sep', 'lost', 'mva', 'edr', 'tel', 'emg', 'emgOk', 'cut', 'nm', 'twy'];
const newYear = t => ({ from: t, to: t, mode: {}, cmd: {}, gr: {}, kind: {}, apt: {}, gl: [], gm: {}, best: {}, em: {}, rwy: {}, al: {}, ty: {}, ap: {}, cs: {}, wk: Array(168).fill(0), days: {}, pos: {}, sec: {}, wx: {}, mates: {} });

function addTo(Y, A, uid, r, mates) {
  const first = r.part === 1 ? 1 : 0, t = r.t0, loc = t + r.tz * 60e3, [yr, day] = localDay(loc), station = r.cs || r.apt + '_' + r.mode.toUpperCase();
  const act = Math.min(r.real, r.dur / SLOW + 60), min = Math.round(act / 60), hrs = hours(loc, act);   // a pause overnight is not time on frequency
  Y.from = Math.min(Y.from, t); Y.to = Math.max(Y.to, t);

  // sums, the same for the player and for everybody together
  const m = { n: first, s: r.dur, r: Math.round(act) }, d = { mode: { [r.mode]: m }, cmd: r.cmd || {}, gr: {}, kind: { [r.kind]: first }, apt: {} }, rd = r.rd || {};
  for (const k of SUMS) if (r[k]) m[k] = r[k];
  if (r.old) { m.ac -= r.old; if (!m.ac) delete m.ac; }
  for (const k of ['tx', 'v', 'ty', 'cl', 'again', 'rbBad', 'rbFix']) if (rd[k]) m[k] = rd[k];
  if (rd.sec) m.ptt = Math.min(rd.sec, m.r);
  if (r.hpw) { m.hpw = r.hpw[0]; m.hpn = r.hpw[1]; }
  // the game lets 0.02 NM pass: 2.98 counts as the 3 NM it was meant to be. Less than 2.5 NM is never legal.
  const legal = x => { const v = x && ([250, 300, 500].find(n => n - x[0] > 0 && n - x[0] <= 2) || x[0]); return v >= 250 ? [v, ...x.slice(1)] : null; };
  const fin = legal(r.fin), near = legal(r.near);
  if (fin) { m.fs = fin[0]; m.fn = 1; }
  m.nt = Math.round(hrs.reduce((n, h) => n + (h[3] >= 22 || h[3] < 5 ? h[4] : 0), 0));   // minutes between 22 and 5 o'clock
  if (r.mode !== 'ctr') d.apt[r.apt] = first; else { const x = Y.sec[station] || (Y.sec[station] = [0, 0]); x[0] += first; x[1] += min; }
  if (first && r.grade && r.why !== 'menu') { const g = GRADES.indexOf(r.grade), mo = new Date(loc).getUTCMonth() + 1, x = Y.gm[mo] || (Y.gm[mo] = [0, 0]); d.gr[r.grade] = 1; x[0] += g; x[1]++; Y.gl.push([g, day]); if (Y.gl.length > 60) Y.gl.shift(); }
  merge(Y, d, 1); merge(A, d, 1); A.p[uid] = line(Y);

  // best values with who, where and when
  const best = (k, v, rest, low) => { const o = Y.best[k]; if (v !== undefined && v !== null && (!o || (low ? v < o[0] : v > o[0]))) Y.best[k] = [v, ...rest, t]; };
  if (r.score > 0) best('score', r.score, [r.grade || '', station]);
  if (r.ac) best('ac', r.ac, [station]);
  best('dur', r.dur, [station]);
  if (r.peak && r.peak[0] > 1) best('peak', r.peak[0], [Math.min(r.peak[1], r.dur), station]);
  if (r.hr) { const n = r.hr.land + r.hr.to, s = Math.min(3600, r.dur); if (n && r.mode === 'twr') best('mv', n, [r.hr.land, r.hr.to, r.apt, s]); if (r.hr.ho) best('ho', r.hr.ho, [station, s]); }
  if (near) best('near', near[0], [near[1], near[2], near[3], station], true);
  if (fin) best('fin', fin[0], [fin[1], fin[2], fin[3], r.apt], true);
  if (r.clean) best('clean', Math.min(r.clean, r.dur), [station]);
  if (r.stay) best('stay', r.stay[0], [r.stay[1], station]);
  if (rd.long && rd.long <= 120) best('long', rd.long, [station]);   // longer = the key got stuck
  if (r.gsx) best('gsx', r.gsx[0], [r.gsx[1], station]);
  if (r.wx && r.mode !== 'ctr') { if (r.wx.xw) best('xw', r.wx.xw, [r.apt]); if (r.wx.gu) best('gu', r.wx.gu, [r.apt]); best('vis', r.wx.vis, [r.apt], true); best('ceil', r.wx.ceil, [r.apt], true); }
  for (const [k, ok, s] of r.em || []) { const e = Y.em[k] || (Y.em[k] = [0, 0]); e[0]++; e[1] += ok; if (ok && s !== null) best('emq', s, [k, station], true); }

  // lists
  if (r.mode !== 'ctr') for (const [k, v] of Object.entries(r.rwy || {})) { const x = Y.rwy[r.apt + ' ' + k] || (Y.rwy[r.apt + ' ' + k] = [0, 0]); x[0] += v[0]; x[1] += v[1]; }
  for (const [k, n] of [['al', 80], ['ty', 80], ['ap', 160]]) if (r[k]) { merge(Y[k], r[k], 1); trim(Y[k], n); }
  for (const c of r.csn || []) { const x = Y.cs[c] || (Y.cs[c] = []); if (first || x[x.length - 1] !== day) x.push(day); }
  trimCalls(Y.cs, 1500);
  const tenth = x => Math.round(x * 10) / 10;
  for (const [y, dy, wd, h, n] of hrs) { Y.wk[wd * 24 + h] = tenth(Y.wk[wd * 24 + h] + n); if (y === yr && (dy === day || n >= 3)) Y.days[dy] = tenth((Y.days[dy] || 0) + n); }   // a minute after midnight is not another day
  for (const p of r.pos && r.pos.length ? r.pos : [r.mode === 'twr' ? 'ALL' : r.mode.toUpperCase()]) { const x = Y.pos[p] || (Y.pos[p] = [0, 0]); x[0] += first; x[1] += min; }
  if (first && r.wx) for (const k of ['ts', 'ra', 'sn', 'ngt']) if (r.wx[k]) Y.wx[k] = (Y.wx[k] || 0) + 1;
  for (const [id, n] of mates || []) { const x = Y.mates[id] || (Y.mates[id] = [0, 0]); if (first || !x[0]) x[0]++; x[1] += Math.round(n); }
}

// → 'ok' | 'known' (same id again) | 'limit'     mates: [[user id, minutes together]]
async function add(uid, r, mates, now) {
  uid = String(uid); const A = await loadAll(); let U; do U = await load(uid); while (USERS.get(uid) !== U);   // deleted in the meantime: read again
  const D = U.d, today = Math.floor(now / 864e5), y = yearOf(r);
  if (D.ids.some(x => x[0] === r.id)) return 'known';
  if (D.day[0] !== today) D.day = [today, 0];
  if (D.day[1] >= PER_DAY) return 'limit';
  D.day[1]++; D.ids = D.ids.filter(x => (today - x[1]) * 864e5 <= MAX_AGE + 2 * 864e5); D.ids.push([r.id, today]);
  addTo(D.y[y] || (D.y[y] = newYear(r.t0)), allYear(A, y), uid, r, mates); U.dirty = allDirty = true; return 'ok';
}

// everything of one player: his file, his part of the sums and his id in the lists of the people he worked with
async function remove(uid) {
  uid = String(uid); const A = await loadAll(); let U; do U = await load(uid); while (USERS.get(uid) !== U);
  fs.rmSync(fileOf(uid), { force: true }); USERS.delete(uid);
  for (const y of Object.keys(U.d.y)) if (A.y[y]) { into(A.y[y], uid, U.d.y[y], -1); if (!Object.keys(A.y[y].p).length) delete A.y[y]; }
  allDirty = true;
  const drop = u => { for (const Y of Object.values(u.d.y)) if (Y.mates && own(Y.mates, uid)) { delete Y.mates[uid]; u.dirty = true; } };
  for (const u of USERS.values()) drop(u);
  for (const f of await files()) { const id = f.slice(0, -5), m = USERS.get(id); if (m) { drop(m); continue; } let s = '';   // m: read by somebody else in the meantime
     try { s = await fs.promises.readFile(path.join(DIR, f), 'utf8'); } catch (_) { continue; } if (s.includes('"' + uid + '"')) drop(await load(id)); }
  flush();
}

// ---------------- for the page ----------------
const has = uid => { const u = USERS.get(String(uid)); return u ? Object.keys(u.d.y).length > 0 : fs.existsSync(fileOf(uid)); };
const years = async uid => Object.keys((await load(uid)).d.y).map(Number).sort((a, b) => a - b);
function streak(days) {   // longest run of days in a row: [days, first, last]
  let b = [0, 0, 0], n = 0, p = -9; for (const d of Object.keys(days).map(Number).sort((x, y) => x - y)) { n = d === p + 1 ? n + 1 : 1; p = d; if (n > b[0]) b = [n, d - n + 1, d]; } return b;
}
// one year of a player; mates: [[user id, shifts, minutes]], aera-online.js turns the ids into names
async function view(uid, y) {
  const Y = (await load(uid)).d.y[y]; if (!Y) return null;
  const list = (o, by, n) => Object.entries(o).sort((a, b) => by(b[1]) - by(a[1])).slice(0, n).map(([k, v]) => [k, ...v]), days = {};
  for (const [k, v] of Object.entries(Y.days)) days[k] = Math.max(1, Math.round(v));
  return { y: +y, from: Y.from, to: Y.to, mode: Y.mode, kind: Y.kind, cmd: Y.cmd, gr: Y.gr, gm: Y.gm, gl: [...Y.gl].sort((a, b) => a[1] - b[1]), best: Y.best, em: Y.em, wx: Y.wx, wk: Y.wk.map(Math.round), days, streak: streak(Y.days),
    apt: top(Y.apt, 12), sec: list(Y.sec, v => v[0], 12), pos: list(Y.pos, v => v[1], 12), rwy: list(Y.rwy, v => v[0] + v[1], 8).map(([k, ...v]) => [...k.split(' '), ...v]),
    calls: Object.entries(Y.cs).sort((a, b) => b[1].length - a[1].length || b[1][b[1].length - 1] - a[1][a[1].length - 1]).slice(0, 5).map(([c, d]) => [c, d.length, [...d].sort((a, b) => a - b).slice(-12)]),
    al: top(Y.al, 8), ty: top(Y.ty, 8), ap: top(Y.ap, 8), n: { al: Object.keys(Y.al).length, ty: Object.keys(Y.ty).length, ap: Object.keys(Y.ap).length }, mates: list(Y.mates, v => v[0] + v[1] / 1e5, 20) };
}
// all players together in one year; p: user id → [minutes, shifts]
async function community(y) { return (await loadAll()).y[y] || null; }

module.exports = { MAX_BYTES, check, add, remove, has, years, view, community, flush };
