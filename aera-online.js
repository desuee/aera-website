// aerastudios.de – AERA online: sign in with Discord from the game, ranked shifts + leaderboard, multiplayer rooms – by Desue
//
// Environment (Railway → Variables):
//   DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET   same Discord application as the beta area
//                                               redirect to add in the portal: PUBLIC_URL/aera/auth/callback
//   PUBLIC_URL        default https://www.dev-dsue.de
//   AERA_SECRET       signs the game tokens – set it (long random value). Without it the key is derived from the client
//                     secret (old behaviour, a warning is logged). Setting / changing it signs everybody out once.
//   0.19.0 access (roles re-checked, unlocks, build lock): see aera-access.js
//   AERA_DATA_DIR     folder for ranked data – a Railway Volume (e.g. mounted at /data). Without it ranked data lives
//                     in memory only and is lost on every restart / deploy.
//   AERA_DEV_AUTH=1   TESTS ONLY: /aera/auth/dev?name=X hands out a token without Discord. Never set this on Railway.
//
// The game is a desktop app, so it opens /aera/auth/login in a small window. After Discord the server sends it to
// /aera/auth/done#t=<token>; the app reads the token from that address and closes the window.
// Calls from the game send "Authorization: Bearer <token>".
const crypto = require('crypto'), fs = require('fs'), path = require('path'), zlib = require('zlib'), os = require('os');

const CID = process.env.DISCORD_CLIENT_ID || '';
const CSECRET = process.env.DISCORD_CLIENT_SECRET || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://www.dev-dsue.de').replace(/\/$/, '');
const REDIRECT = PUBLIC_URL + '/aera/auth/callback';
const SECRET = crypto.createHash('sha256').update(process.env.AERA_SECRET || ('aera-online:' + CSECRET + ':' + CID)).digest();
if (!process.env.AERA_SECRET) console.warn('AERA online: AERA_SECRET is not set – game tokens are signed with a key derived from the Discord client secret. Set AERA_SECRET on the server.');
const DEV = process.env.AERA_DEV_AUTH === '1';
const ACC = require('./aera-access');   // 0.19.0: roles re-checked, unlocks, build lock
const SHIFTS = require('./aera-shifts');   // 0.20.0: shift statistics for AERA Wrapped
const DATA_DIR = process.env.AERA_DATA_DIR || '';
const TOKEN_DAYS = 60;
const beta = require('./beta');   // beta role check + private releases (in-game gate and auto-update)
const GATE = process.env.AERA_BETA_GATE !== '0';   // AERA_BETA_GATE=0 → the game starts for everybody (no beta role needed)
// AERA_UPDATE_HOLD=<Discord user IDs, comma separated> → new releases are offered only to these people (test an update yourself first, then remove it)
const HOLD = (process.env.AERA_UPDATE_HOLD || '').split(',').map(x => x.trim()).filter(Boolean);
const MOCK_UPD = DEV ? (process.env.AERA_UPDATE_MOCK || '') : '';   // local tests only: folder with releases.json + files

// ---------------- tokens ----------------
const b64 = b => Buffer.from(b).toString('base64url');
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const makeToken = o => { const p = b64(JSON.stringify(o)); return p + '.' + sign(p); };
function readToken(t) {
  if (!t || t.indexOf('.') < 0) return null;
  const [p, s] = t.split('.');
  const a = Buffer.from(sign(p)), b = Buffer.from(s || '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
}
const bearer = req => readToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
const cookie = (req, n) => { const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : ''; };
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();   // as in server.js
const secure = req => (req.headers['x-forwarded-proto'] === 'https' || PUBLIC_URL.startsWith('https')) ? '; Secure' : '';

// ---------------- storage ----------------
let DB = { users: {}, runs: {} };
const FILE = DATA_DIR ? path.join(DATA_DIR, 'aera-online.json') : '';
if (FILE) { try { DB = Object.assign(DB, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') console.warn('aera-online: cannot read', FILE, e.message); } }
else console.warn('AERA online: AERA_DATA_DIR is not set – ranked data is kept in memory only (lost on restart).');
if (!DB.seenSince) DB.seenSince = Date.now();
let dirty = false;
setInterval(() => { if (!dirty || !FILE) return; dirty = false; try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(DB)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.warn('aera-online save', e.message); dirty = true; } }, 5000).unref();
const save = () => { dirty = true; };

// ---------------- ranked ----------------
// Queues: Köln Approach (app), Köln Tower (twr), Frankfurt Approach (fra), Heathrow Approach (lhr), Heathrow Tower (lht). A ranked shift is 30 minutes in
// real time on the scenario of the week. The game asks /api/aera/status and shows the queues it knows: older versions keep their three.
const QUEUES = { app: 'Köln/Bonn Approach', twr: 'Köln/Bonn Tower', fra: 'Frankfurt Approach', lhr: 'Heathrow Approach', lht: 'Heathrow Tower' };
// points per hour of a solid shift. Heathrow Approach works arrivals only as long as they land to the west, so fewer points are possible there than in Köln
const SOLID = { app: 80, twr: 70, fra: 95, lhr: 55, lht: 85 };
// keeps the scenarios of the queues apart (added to the number made from the week)
const SEED = { app: 3, twr: 17, fra: 29, lhr: 43, lht: 54 };
const SHIFT = 1800, PLACEMENT = 3;
// [min rating, level, code, name]
const RANKS = [[0, 1, 'ACR', 'Airspace Recruit'], [800, 2, 'JCO', 'Junior Control Officer'], [950, 3, 'COT', 'Control Operator'], [1100, 4, 'FCO', 'Flight Control Officer'],
  [1250, 5, 'SCO', 'Senior Control Officer'], [1400, 6, 'LCO', 'Lead Control Officer'], [1550, 7, 'PCO', 'Principal Control Officer'], [1700, 8, 'CSE', 'Chief Sector Expert'],
  [1850, 9, 'ACD', 'Airspace Command Director'], [2000, 10, 'DCA', 'Director of Control Authority']];
const rankOf = r => { let x = RANKS[0]; for (const k of RANKS) if (r >= k[0]) x = k; return { lvl: x[1], code: x[2], name: x[3] }; };
const week = (d = new Date()) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = t.getUTCFullYear(); return y * 100 + Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7); };
// performance of one shift on the rating scale (about 1000 = solid, 1500 = very good)
function perf(q, s) {
  const hrs = Math.max(s.t / 3600, 0.25), sph = s.score / hrs;
  let p = 1000 + (sph - (SOLID[q] || 80)) * 7 - 110 * s.sep - 55 * ((s.lost || 0) + (s.mva || 0) + (s.edr || 0)) - 20 * Math.max(0, (s.ga || 0) - 1);
  if (s.emg) p += 40 * (s.emgOk || 0) - 60 * Math.max(0, s.emg - (s.emgOk || 0));
  return Math.round(Math.max(200, Math.min(2400, p)));
}
function userEntry(u) {
  const e = DB.users[u.id] || (DB.users[u.id] = { name: u.name, avatar: u.avatar || '', q: {} });
  e.name = u.name; e.avatar = u.avatar || e.avatar; return e;
}
function qPub(q) { if (!q) return null; const placed = q.n >= PLACEMENT; const rk = placed ? rankOf(q.r) : null;
  return { rating: placed ? Math.round(q.r) : null, rank: rk ? rk.name : null, code: rk ? rk.code : null, lvl: rk ? rk.lvl : null, placement: placed ? null : `${q.n}/${PLACEMENT}`, shifts: q.n, best: q.best || 0, last: (q.hist || []).slice(-10) }; }
function check(run, s, now) {
  const why = [];
  const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  if (!num(s.t, SHIFT - 30, SHIFT + 120)) why.push('shift length');
  if ((now - run.at) / 1000 < s.t * 0.9 - 30 && !(DEV && process.env.AERA_DEV_FAST === '1')) why.push('time');   // ranked runs in real time (no time acceleration)
  if (!num(s.score, -2000, s.t / 3600 * 420)) why.push('score');
  if (!num(s.land || 0, 0, s.t / 45) || !num(s.ho || 0, 0, s.t / 35)) why.push('traffic');
  for (const k of ['sep', 'lost', 'mva', 'edr', 'ga', 'emg', 'emgOk']) if (s[k] != null && !num(s[k], 0, 500)) why.push(k);
  if (s.seed !== run.seed || s.q !== run.q) why.push('scenario');
  return why;
}

// ---------------- beta gate + auto-update ----------------
// token from /aera/auth/callback carries beta (1/0), br (why not) and bt (when the role was checked)
// online speech recognition: only for the Discord team role (TEAM_ROLE_IDS), stored in the token at sign-in.
// AERA_STT_ALL=1 opens it for every beta tester.
const sttTeam = me => process.env.AERA_STT_ALL === '1' || (me && me.team === 1);
// 0.19.0 online features (multiplayer, ranked, live map, replays): beta role (re-checked, see aera-access.js) and a known
// release build (only when AERA_BUILD_LOCK=1). → null or { code, error, reason }  reason: login | access | update
async function onlineGate(me, client) {
  if (!me) return { code: 401, error: 'Not signed in', reason: 'login' };
  const w = await ACC.who(me);
  if (GATE && !w.beta) return { code: 403, error: 'Online features need the beta tester role on the AERA Discord.', reason: 'access' };
  return ACC.clientCheck(client, w);
}
function gateCheck(req) {
  const me = bearer(req);
  if (!me) return { ok: false, code: 401, error: 'Not signed in', reason: 'login' };
  if (!GATE) return { ok: true, me };
  if (!('beta' in me) || Date.now() - (me.bt || 0) > beta.DAYS * 864e5) return { ok: false, code: 403, error: 'Please sign in again', reason: 'relogin' };
  if (!me.beta) return { ok: false, code: 403, error: me.br === 'notmember' ? 'Not on the AERA Discord' : me.br === 'off' ? 'Beta check is not set up on the server' : me.br === 'discord' ? 'Discord did not answer' : 'No beta tester role', reason: me.br || 'norole' };
  return { ok: true, me };
}
const verOf = t => { const m = String(t || '').match(/(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/); return m ? (m[4] != null ? [+m[1], +m[2], +m[3], +m[4]] : [+m[1], +m[2], +m[3]]) : null; };   // 0.13.11 or 0.13.0.4
const verCmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || (a[3] || 0) - (b[3] || 0);
const SETUP = /^AERA-Setup-\d+\.\d+\.\d+.*\.exe$/i;
const SETUP_RAMP = /^AERA-RampControl-Setup-\d+\.\d+\.\d+.*\.exe$/i;   // AERA Ramp Control: same private releases, own installer name
// release text: the first ``` block if there is one (the Discord part below it is left out), else the whole text
const notesOf = b => { const m = String(b || '').match(/```[a-z]*\r?\n([\s\S]*?)```/); return (m ? m[1] : String(b || '')).trim().slice(0, 4000); };
async function updateInfo(v, re, repo) {
  re = re || SETUP;
  const cur = verOf(v);
  if (!cur) { const e = new Error('version missing'); e.status = 400; throw e; }
  const rel = MOCK_UPD ? JSON.parse(fs.readFileSync(path.join(MOCK_UPD, 'releases.json'), 'utf8')) : await beta.releases(repo);
  const newer = rel.map(r => ({ r, v: verOf(r.tag) || verOf(r.name), a: (r.assets || []).find(a => re.test(a.name)) }))
    .filter(x => x.v && x.a && verCmp(x.v, cur) > 0).sort((a, b) => verCmp(b.v, a.v));
  if (!newer.length) return { update: false, current: v };
  const top = newer[0];
  return { update: true, current: v, version: top.v.join('.'), name: top.r.name, date: top.r.date || '',
    notes: newer.slice(0, 5).map(x => ({ version: x.v.join('.'), date: x.r.date || '', text: notesOf(x.r.notes) })),
    asset: { id: top.a.id, name: top.a.name, size: top.a.size, sha256: top.a.sha256 || '' } };
}
function mockPipe(res, id) {
  const rel = JSON.parse(fs.readFileSync(path.join(MOCK_UPD, 'releases.json'), 'utf8')), a = rel.flatMap(r => r.assets).find(x => String(x.id) === String(id));
  if (!a) return false;
  const f = path.join(MOCK_UPD, path.basename(a.name)), st = fs.statSync(f);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res); return true;
}

// ---------------- online speech recognition (opt-in in the game, beta testers only) ----------------
// The game sends the recorded transmission (16 kHz WAV) here; the server forwards it to the speech API with its own key.
// The key never leaves the server.  Environment (Railway):
//   OPENAI_API_KEY      (or AERA_STT_KEY)  key for the speech API – without it the online recognition is off
//   AERA_STT_MODEL      default gpt-4o-mini-transcribe
//   AERA_STT_URL        default https://api.openai.com/v1/audio/transcriptions  (any OpenAI-compatible endpoint, e.g. Groq)
//   AERA_STT_PER_MIN / AERA_STT_PER_DAY   limits per player, default 30 / 1500
const STT_KEY = process.env.AERA_STT_KEY || process.env.OPENAI_API_KEY || '';
const STT_URL = process.env.AERA_STT_URL || 'https://api.openai.com/v1/audio/transcriptions';
const STT_MODEL = process.env.AERA_STT_MODEL || 'gpt-4o-mini-transcribe';
const STT_MOCK = DEV && process.env.AERA_STT_MOCK === '1';   // local tests only
const STT_PER_MIN = +process.env.AERA_STT_PER_MIN || 30, STT_PER_DAY = +process.env.AERA_STT_PER_DAY || 1500;
const STT_USE = new Map();
const STT_STATS = { n: 0, sec: 0, fail: 0, since: Date.now() };
const sttOn = () => !!(STT_KEY || STT_MOCK);
function sttLimit(id) {
  const now = Date.now(), day = new Date().toISOString().slice(0, 10);
  const u = STT_USE.get(id) || { m: [], day, n: 0 };
  if (u.day !== day) { u.day = day; u.n = 0; }
  u.m = u.m.filter(t => now - t < 60000);
  if (u.m.length >= STT_PER_MIN || u.n >= STT_PER_DAY) { STT_USE.set(id, u); return false; }
  u.m.push(now); u.n++; STT_USE.set(id, u); return true;
}
function readRaw(req, max) {
  return new Promise((res, rej) => { const ch = []; let n = 0;
    let over = false;
    req.on('data', c => { if (over) return; n += c.length; if (n > max) { over = true; ch.length = 0; const e = new Error('transmission too long'); e.status = 413; rej(e); return; } ch.push(c); });
    req.on('end', () => { if (!over) res(Buffer.concat(ch)); }); req.on('error', rej); });
}
async function sttRun(buf, prompt) {
  if (STT_MOCK) return { text: process.env.AERA_STT_MOCK_TEXT || 'mock transcription' };
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: 'audio/wav' }), 'ptt.wav');
  fd.append('model', STT_MODEL); fd.append('language', 'en'); fd.append('response_format', 'json');
  if (prompt) fd.append('prompt', prompt);
  const r = await fetch(STT_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + STT_KEY }, body: fd, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('speech API ' + r.status)); e.status = 502; throw e; }
  return { text: String(j.text || '') };
}

// ---------------- AI understanding (team only for now) ----------------
// When the game's own phrase parser is unsure (no callsign, nothing understood, or an instruction that does not fit the
// aircraft – e.g. a route clearance for an aircraft at the holding point), it sends the transcribed text plus a short list of
// the aircraft and their state here. A language model rewrites it into the standard phrase the game understands; the game
// then runs that phrase through its normal parser (all checks and readbacks stay in the game). Environment (Railway):
//   OPENAI_API_KEY (or AERA_NLU_KEY)   without it the AI understanding is off
//   AERA_NLU_MODEL    default gpt-4.1-mini        (cheaper: gpt-4o-mini)
//   AERA_NLU_URL      default https://api.openai.com/v1/chat/completions   (any OpenAI-compatible endpoint)
//   AERA_NLU_PER_MIN / AERA_NLU_PER_DAY   limits per player, default 30 / 1500
const NLU_KEY = process.env.AERA_NLU_KEY || process.env.OPENAI_API_KEY || '';
const NLU_URL = process.env.AERA_NLU_URL || 'https://api.openai.com/v1/chat/completions';
const NLU_MODEL = process.env.AERA_NLU_MODEL || 'gpt-4.1-mini';
const NLU_PER_MIN = +process.env.AERA_NLU_PER_MIN || 30, NLU_PER_DAY = +process.env.AERA_NLU_PER_DAY || 1500;
const NLU_USE = new Map();
const NLU_STATS = { n: 0, ok: 0, fail: 0, tin: 0, tout: 0, since: Date.now() };
const nluOn = () => !!NLU_KEY;
function nluLimit(id) {
  const now = Date.now(), day = new Date().toISOString().slice(0, 10);
  const u = NLU_USE.get(id) || { m: [], day, n: 0 };
  if (u.day !== day) { u.day = day; u.n = 0; }
  u.m = u.m.filter(t => now - t < 60000);
  if (u.m.length >= NLU_PER_MIN || u.n >= NLU_PER_DAY) { NLU_USE.set(id, u); return false; }
  u.m.push(now); u.n++; NLU_USE.set(id, u); return true;
}
const NLU_VOCAB = {
  APP: [
    '<callsign>, turn left heading 270 | turn right heading 090 | fly heading 180 | continue present heading | turn left by 20 degrees',
    '<callsign>, descend altitude 5000 | climb altitude 6000 | descend flight level 120 | climb flight level 240',
    '<callsign>, speed 220 knots | reduce speed 180 knots | maintain 250 knots or greater | speed 160 knots until 5 DME | resume normal speed',
    '<callsign>, descend flight level 100 rate 1500 feet per minute or greater | resume normal rate',
    '<callsign>, proceed direct ROLIS | resume own navigation | hold over DITAM',
    '<callsign>, cleared ILS approach runway 25L | cleared visual approach runway 25C | go around',
    '<callsign>, squawk 4512 | squawk ident | confirm squawk',
    '<callsign>, contact Tower | contact Langen Radar | frequency change approved',
    '<callsign>, radar contact   (= first contact acknowledged, no instruction)',
    '<callsign>, deviation approved',
    'Several instructions in one transmission are joined with commas, e.g. "<callsign>, turn left heading 250, descend altitude 4000, speed 200 knots".',
  ],
  TWR: [
    'Delivery: <callsign>, cleared to <destination> via <SID> departure, climb flight level 70, squawk 4512 | <callsign>, read back correct | <callsign>, read back correct, report ready for push and start',
    'Ground: <callsign>, startup approved | push back approved | push and start approved, facing south | push back approved, blue line | push back approved, orange line',
    'Ground: <callsign>, taxi to holding point runway 13L via A, hold short runway 06 | taxi via A B | taxi to stand B24 via E A4 | continue taxi | hold position | hold short A | give way to <callsign> | follow <callsign> | expedite',
    'Tower: <callsign>, hold short runway 06 | cross runway 06 | cross runway 06, hold short D, contact ground',
    'Tower: <callsign>, line up and wait runway 13L | behind the landing A320, line up and wait runway 13L | cleared for takeoff runway 13L | cleared for immediate takeoff | cancel takeoff clearance',
    'Tower: <callsign>, cleared to land runway 14L | continue approach | go around | vacate via A4 | expedite vacating',
    'Handoffs: <callsign>, contact ground | contact tower | contact departure | contact delivery',
    '<callsign>, squawk 4512 | confirm squawk',
    'Several instructions in one transmission are joined with commas.',
  ],
};
NLU_VOCAB.CTR = NLU_VOCAB.APP;
function nluPrompt(mode) {
  return [
    'You turn an air traffic controller\'s radio transmission into the exact standard phrase an ATC simulator understands.',
    'The transmission was transcribed by speech recognition, so words, callsigns and waypoint names can be misheard. The controller may also use non-standard but clear wording.',
    'You get the list of aircraft with their current state. Use it to decide which aircraft is meant and what the controller wants.',
    'Rules:',
    '- Write ONLY instructions the controller actually gave. Never add, guess or complete an instruction he did not give. Information for the pilot (wind, QNH, traffic info) is dropped.',
    '- Start with the callsign exactly as written in the "say" field of the aircraft list.',
    '- Use only phrases from this list (numbers in digits, runways like 25L, waypoints exactly as in the lists):',
    ...(NLU_VOCAB[mode] || NLU_VOCAB.APP).map(l => '  ' + l),
    '- Use the state: "cleared for departure" to an aircraft at the holding point or on the runway that already has its clearance means "cleared for takeoff"; a route clearance is only for aircraft at the stand.',
    '- If the callsign is unclear, pick the aircraft whose state fits the instruction; if two fit equally, set conf below 0.5.',
    '- If nothing sensible can be understood, return an empty phrase.',
    'Answer with JSON only: {"cs": "<callsign code from the list or null>", "phrase": "<standard phrase or empty>", "conf": <0..1>}',
  ].join('\n');
}
async function nluRun(body) {
  const mode = ['APP', 'CTR', 'TWR'].includes(body.mode) ? body.mode : 'APP';
  const ctx = { airport: String(body.apt || '').slice(0, 8), runways: body.rwy || null, position: body.pos || null, aircraft: (Array.isArray(body.ac) ? body.ac : []).slice(0, 30), fixes: (Array.isArray(body.fixes) ? body.fixes : []).slice(0, 120), parser_note: String(body.why || '').slice(0, 200) };
  const user = 'Situation:\n' + JSON.stringify(ctx) + '\n\nTranscribed transmission:\n"' + String(body.text || '').slice(0, 400) + '"';
  const r = await fetch(NLU_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + NLU_KEY, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(6000),
    body: JSON.stringify({ model: NLU_MODEL, temperature: 0, max_tokens: 150, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: nluPrompt(mode) }, { role: 'user', content: user }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ('AI API ' + r.status)); e.status = 502; throw e; }
  if (j.usage) { NLU_STATS.tin += j.usage.prompt_tokens || 0; NLU_STATS.tout += j.usage.completion_tokens || 0; }
  let o = {}; try { o = JSON.parse((((j.choices || [])[0] || {}).message || {}).content || '{}'); } catch (_) { o = {}; }
  const known = new Set(ctx.aircraft.map(a => a && a.cs).filter(Boolean));
  const cs = known.has(o.cs) ? o.cs : null;
  const phrase = cs ? String(o.phrase || '').replace(/[\r\n]+/g, ' ').slice(0, 300).trim() : '';   // never a callsign that is not on the scope
  const conf = Math.max(0, Math.min(1, +o.conf || 0));
  return { cs, phrase, conf };
}

// ---------------- events (e.g. "AERA Opening Night – Friday Night Rush") ----------------
// The Discord bot takes the sign-ups and builds the groups; it pushes them here (AERA_EVENT_KEY). Every group gets its own
// room (Tower + Radar Frankfurt) with a fixed code; only the people of that group get in, each with the position the bot gave
// him. One button (admin in the game, or the bot) starts every lobby at the same moment with the same random seed – same
// airport, same runways, same live weather, same traffic plan everywhere.
const EVENT_KEY = process.env.AERA_EVENT_KEY || '';
const ADMINS = () => (process.env.AERA_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
const isAdmin = me => !!me && ADMINS().includes(String(me.id));
const EV_POS = ['DEL', 'GND', 'GNDW', 'GNDC', 'GNDE', 'GNDA1', 'GNDA2', 'GNDA3', 'TWR', 'TWRN', 'TWRS', 'APP', 'ARR', 'DEP', 'CTR', 'RHN'];   // split seats: Frankfurt N/S tower, W/E ground; Heathrow 1/2/3 GND, INT (APP), FIN (ARR), TC (CTR); München N/S tower, N/S ground, apron 1/2/3
// events can run at every airport that is playable in AERA (PLAY_APT)
const DAPI = () => (process.env.DISCORD_API_URL || 'https://discord.com/api/v10').replace(/\/$/, '');   // test override, like beta.js
const EV_TWR = ['TWR', 'TWRN', 'TWRS'], EV_GND = ['DEL', 'GND', 'GNDW', 'GNDC', 'GNDE', 'GNDA1', 'GNDA2', 'GNDA3'];
// event managers: AERA admins plus everyone with the Discord role "Event Manager" (or the roles in AERA_EVENT_ROLE_IDS)
let EVR = { t: 0, ids: [] };
async function evRoleIds() {
  const env = (process.env.AERA_EVENT_ROLE_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (Date.now() - EVR.t < 600e3) return env.concat(EVR.ids);
  const bot = process.env.DISCORD_BOT_TOKEN, g = process.env.DISCORD_GUILD_ID; EVR.t = Date.now();
  if (bot && g) { try { const r = await fetch(`${DAPI()}/guilds/${g}/roles`, { headers: { Authorization: 'Bot ' + bot }, signal: AbortSignal.timeout(8000) });
    if (r.ok) EVR.ids = (await r.json()).filter(x => /event[\s-]*manag/i.test(x.name || '')).map(x => String(x.id)); } catch (_) {} }
  return env.concat(EVR.ids);
}
const EVM = new Map();   // user id -> { t, ok }   (roles are asked at most once a minute per person)
async function evMgr(me) {
  if (!me) return false; if (isAdmin(me)) return true;
  const c = EVM.get(String(me.id)); if (c && Date.now() - c.t < 60e3) return c.ok;
  const want = await evRoleIds(); const have = want.length ? await memberRoles(me.id) : [];
  const ok = have.some(x => want.includes(String(x))); EVM.set(String(me.id), { t: Date.now(), ok }); return ok;
}
const keyOk = req => { const k = String(req.headers['x-event-key'] || ''); if (!EVENT_KEY || k.length !== EVENT_KEY.length) return false; return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(EVENT_KEY)); };
const evCode = n => { let c; do { c = 'E' + String(n).padStart(2, '0').slice(-2) + Array.from(crypto.randomBytes(2), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); } while ((ROOMS.has(c) && !(ROOMS.get(c).event)) || (DB.event && DB.event.groups.some(g => g.code === c))); return c; };
const evPub = ev => ev && { id: ev.id, name: ev.name, apt: ev.apt, start: ev.start, meet: ev.meet, end: ev.end, split: ev.split, lvl: ev.lvl, state: ev.state, t0: ev.t0 || null, seed: ev.state === 'live' ? ev.seed : null, len: ev.len, now: Date.now(), groups: ev.groups.length };
const evMine = (ev, id) => { if (!ev) return null; for (const g of ev.groups) { const m = g.members.find(x => String(x.id) === String(id)); if (m) return { n: g.n, code: g.code, lang: g.lang, pos: m.pos, host: String(g.host) === String(id), mates: g.members.map(x => ({ name: x.name, pos: x.pos })) }; } return null; };
function evClean(b, old) {
  const groups = (Array.isArray(b.groups) ? b.groups : []).slice(0, 40).map((g, i) => {
    const n = Math.max(1, Math.min(99, +g.n || i + 1));
    // a group can hold a full split crew (all EV_POS seats) – before only 6 players / 3 positions were kept and the rest fell back to "unassigned"
    const members = (Array.isArray(g.members) ? g.members : []).slice(0, EV_POS.length + 4).map(m => ({ id: String(m.id || '').replace(/[^\w-]/g, '').slice(0, 32), name: String(m.name || '?').slice(0, 40), pos: (Array.isArray(m.pos) ? m.pos : []).filter(x => EV_POS.includes(x)).slice(0, EV_POS.length) })).filter(m => m.id);
    const tw = members.find(m => m.pos.some(x => EV_TWR.includes(x))) || members.find(m => m.pos.some(x => EV_GND.includes(x))) || members[0];
    const keep = old && old.groups.find(x => x.n === n);
    return { n, lang: String(g.lang || '').slice(0, 8), code: keep ? keep.code : null, host: tw ? tw.id : null, members };
  });
  const ev = { id: String(b.id || 'event').slice(0, 40), name: String(b.name || 'AERA Event').slice(0, 80), apt: PLAY_APT.includes(String(b.apt || '').toUpperCase()) ? String(b.apt).toUpperCase() : 'EDDF', start: +b.start || 0, meet: +b.meet || 0, end: +b.end || 0,
    split: b.split !== false, lvl: Math.max(0, Math.min(3, b.lvl == null ? 1 : +b.lvl)), len: Math.max(30, Math.min(180, +b.len || 120)),
    state: old && old.id === String(b.id || 'event') ? old.state : 'scheduled', t0: old && old.id === String(b.id || 'event') ? old.t0 : null, seed: old && old.id === String(b.id || 'event') ? old.seed : null, groups,
    signups: (old && old.id === String(b.id || 'event') && old.signups) || {}, signupOpen: b.signupOpen !== false,
    rev: ((old && old.rev) || 0) + 1 };
  for (const g of ev.groups) if (!g.code) g.code = evCode(g.n);
  // people the manager moved out of a lobby (no website sign-up of their own) stay in the pool
  for (const x of (Array.isArray(b.pool) ? b.pool : []).slice(0, 400)) { const id = String(x && x.id || '').replace(/[^\w-]/g, '').slice(0, 32); if (!id || ev.signups[id]) continue;
    ev.signups[id] = { id, name: String(x.name || '?').slice(0, 40), avatar: '', pos: (Array.isArray(x.pos) ? x.pos : []).filter(y => EV_POS.includes(y)).slice(0, 8), mates: [], lang: '', note: '', t: Date.now(), byMgr: true }; }
  return ev;
}
// 0.17.6: sign-ups live on the website. A player picks the positions he can work and who he'd like to be grouped with;
// the event manager then builds the roster by hand (drag & drop on /aera/event), with full control over who goes where.
function evSignup(ev, me, b) {
  if (!ev) return { error: 'no event' };
  if (ev.signupOpen === false) return { error: 'closed' };
  const pos = (Array.isArray(b.pos) ? b.pos : []).filter(x => EV_POS.includes(x)).slice(0, 8);
  if (!pos.length) return { error: 'no position' };
  const mates = (Array.isArray(b.mates) ? b.mates : []).map(x => String(x).replace(/[^\w-]/g, '').slice(0, 32)).filter(x => x && x !== String(me.id)).slice(0, 5);
  (ev.signups || (ev.signups = {}))[String(me.id)] = { id: String(me.id), name: me.name, avatar: me.avatar || '', pos, mates, lang: String(b.lang || '').slice(0, 8), note: String(b.note || '').slice(0, 200), t: Date.now() };
  save(); evBroadcast(); return { ok: true };
}
// roster saves carry the revision the page loaded; an older one means somebody else saved in between
const evStale = b => !!(b && !b.clear && b.rev != null && DB.event && +b.rev !== (DB.event.rev || 0));
const evSaveRes = () => Object.assign({ ok: true, rev: DB.event ? DB.event.rev || 0 : 0 }, evStatus());
const evSignupPub = ev => Object.values((ev && ev.signups) || {}).map(s => {
  const g = ev.groups.find(x => x.members.some(m => String(m.id) === String(s.id)));
  return { id: s.id, name: s.name, avatar: s.avatar, pos: s.pos, mates: s.mates, lang: s.lang, note: s.note, t: s.t, group: g ? g.n : null };
}).sort((a, b) => a.t - b.t);
function evRooms() {   // one room per group; rooms of groups that are gone are closed
  const ev = DB.event; const codes = new Set(ev ? ev.groups.map(g => g.code) : []);
  for (const [c, r] of ROOMS) if (r.event && !codes.has(c)) { bcast(r, { t: 'closed', why: 'event' }); for (const m of r.members.values()) m.ws.room = null; ROOMS.delete(c); }
  if (!ev) return;
  for (const g of ev.groups) {
    let r = ROOMS.get(g.code);
    const cfg = { mode: 'MIX', apt: ev.apt || 'EDDF', lvl: ev.lvl, wxs: 'LIVE', rwy: 'AUTO', event: ev.id, evName: ev.name, evGroup: g.n, len: ev.len };
    if (!r) { r = { code: g.code, host: g.host, cfg, state: 'lobby', members: new Map(), event: true }; ROOMS.set(g.code, r); }
    else { r.cfg = Object.assign(r.cfg, cfg); if (!r.members.has(r.host) || r.state !== 'run') r.host = g.host; }
    r.allow = new Map(g.members.map(m => [m.id, m.pos]));
    for (const id of [...r.members.keys()]) if (!r.allow.has(id) && !ADMINS().includes(id)) { const m = r.members.get(id); try { m.ws.send(JSON.stringify({ t: 'closed', why: 'event' })); } catch {} m.ws.room = null; r.members.delete(id); }
    bcast(r, roomInfo(r));
  }
}
function evFixHosts() {   // at the start: whoever is really there runs the tower of his lobby
  const ev = DB.event; if (!ev) return;
  for (const g of ev.groups) {
    const r = ROOMS.get(g.code); if (!r) continue;
    const here = id => { const m = r.members.get(id); return m && !m.away && m.ws.readyState === 1; };
    if (here(r.host)) continue;
    const ids = [...r.members.keys()].filter(here); if (!ids.length) continue;
    const nh = ids.find(id => (r.members.get(id).pos || []).some(x => EV_TWR.concat(EV_GND).includes(x))) || ids[0];
    r.host = nh; const me = r.members.get(nh); const taken = new Set([...r.members.values()].filter(x => x !== me).flatMap(x => x.pos || []));
    me.pos = ['DEL', 'GND', 'TWR'].filter(x => !taken.has(x)); bcast(r, roomInfo(r));
  }
}
let WSS_ALL = null;
function evBroadcast() { const ev = DB.event; if (!ev || !WSS_ALL) return; const ids = new Set(ev.groups.flatMap(g => g.members.map(m => m.id))); for (const id of ADMINS()) ids.add(id);
  const msg = JSON.stringify({ t: 'event', ev: evPub(ev) }); for (const ws of WSS_ALL.clients) if (ws.user && ids.has(String(ws.user.id))) { try { ws.send(msg); } catch {} } }
function evStart(delay) { const ev = DB.event; if (!ev || !ev.groups.length) return { error: 'no event' };
  ev.state = 'live'; ev.t0 = Date.now() + Math.max(10, Math.min(600, delay == null ? 60 : +delay)) * 1000; ev.seed = crypto.randomBytes(4).readUInt32BE(0); save();
  evFixHosts(); evBroadcast(); setTimeout(evFixHosts, Math.max(0, ev.t0 - Date.now() - 3000)).unref(); return { ok: true, t0: ev.t0 }; }
function evStatus() { const ev = DB.event; if (!ev) return { event: null };
  return { event: evPub(ev), groups: ev.groups.map(g => { const r = ROOMS.get(g.code); return { n: g.n, code: g.code, lang: g.lang, state: r ? r.state : 'none', host: r ? String(r.host) : null,
    members: g.members.map(m => { const x = r && r.members.get(m.id); return { id: m.id, name: m.name, pos: m.pos, here: !!(x && !x.away), now: x ? x.pos : [] }; }) }; }) }; }


// ---------------- live map ----------------
// Every signed-in game sends a heartbeat every 30 s while a shift runs (airport, mode, positions, multiplayer room). The
// website shows on /aera/live where controllers are working right now (solo and multiplayer split). The name is shown unless
// the player switched "show my name on the live map" off in the game (default on since 0.17.0); then the map says "Controller". The admin view
// (website login) sees everybody plus activity per player (last played, minutes, shifts) – to see which testers still play.
const LIVE = new Map();   // user id -> { id, name, avatar, apt, mode, pos, cs, room, ver, share, foot, since, last }
const LIVE_TTL = 90 * 1000;
const POS_OK = ['DEL', 'GND', 'TWR', 'APP', 'ARR', 'DEP', 'DIR', 'CTR', 'RHN'];
const PLAY_APT = ['EDDK', 'EDDF', 'EDDL', 'EGLL', 'LFLL', 'EDDM', 'LKPR'];   // airports you can play in AERA
// ---------------- add-ons (paid airports) ----------------
// Sold in the Ko-fi shop. Ko-fi's webhook (/api/aera/kofi) tells us about every shop order; the add-on is unlocked for the
// buyer's Discord account – at once when his Ko-fi is linked to Discord, otherwise he claims it on /aera/addons with the
// transaction ID from his Ko-fi receipt. Unlocked = DB.addons[discord id]; optional Discord role on top.
//   AERA_ADDONS              LKAA:<ko-fi item code>:<discord role id>:Praha Radar,…  (role and name optional)
//                            LKAA = Prague radar (LKPR approach + Praha Radar centre); the Prague airport itself is free
//   KOFI_VERIFICATION_TOKEN  from Ko-fi → Settings → API → Webhooks → Advanced
//   AERA_KOFI_URL            link to the Ko-fi shop (shown on /aera/addons)
const ADDONS = () => (process.env.AERA_ADDONS || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const [icao, code, role, ...nm] = x.split(':');
  return { icao: String(icao || '').toUpperCase(), code: String(code || '').toLowerCase(), role: String(role || '').replace(/\D/g, ''), name: nm.join(':') || String(icao || '').toUpperCase() }; }).filter(a => /^[A-Z]{4}$/.test(a.icao));
const addonsOf = uid => (DB.addons && DB.addons[String(uid)]) || [];
const addonOwned = (me, apt) => !!me && (me.team === 1 || addonsOf(me.id).includes(String(apt || '').toUpperCase()));   // the AERA team plays every add-on
// which add-on a multiplayer seat needs: Prague (LKPR) is free as an airport (DEL / GND / TWR), its radar (approach + Praha Radar
// centre, LKAA) is the paid add-on "LKAA"
const RADAR_POS = ['CTR', 'RHN', 'APP', 'ARR', 'DEP'];
// switched off until Simon decides to charge for it: AERA_ADDON_LOCK=1 turns the seat check on
const seatAddon = (room, ps) => { if (process.env.AERA_ADDON_LOCK !== '1') return null; const apt = String(room && room.cfg && room.cfg.apt || '').toUpperCase(); return apt === 'LKPR' && RADAR_POS.includes(ps) ? 'LKAA' : null; };
const seatOk = (room, user, ps) => { const a = seatAddon(room, ps); return !a || addonOwned(user, a); };
async function addonRole(uid, icao) {
  const a = ADDONS().find(x => x.icao === icao), bot = process.env.DISCORD_BOT_TOKEN, g = process.env.DISCORD_GUILD_ID;
  if (!a || !a.role || !bot || !g || !/^\d+$/.test(String(uid))) return;
  const r = await fetch(`${DAPI()}/guilds/${g}/members/${uid}/roles/${a.role}`, { method: 'PUT', headers: { Authorization: 'Bot ' + bot, 'X-Audit-Log-Reason': 'AERA add-on ' + icao }, signal: AbortSignal.timeout(10000) });
  if (!r.ok && r.status !== 204) console.warn('add-on role', icao, uid, r.status);
}
function addonGrant(uid, icao, src) {
  uid = String(uid); icao = String(icao).toUpperCase(); const A = DB.addons || (DB.addons = {}); const L = A[uid] || (A[uid] = []);
  const fresh = !L.includes(icao); if (fresh) L.push(icao);
  const log = DB.addonLog || (DB.addonLog = []); log.unshift({ t: Date.now(), uid, icao, src: String(src || '').slice(0, 80) }); if (log.length > 1000) log.length = 1000;
  save(); addonRole(uid, icao).catch(e => console.warn('add-on role', e.message)); return fresh;
}
// Discord roles of a member (bot token) – people who got the add-on role by hand count as owners too
async function memberRoles(uid) {
  const bot = process.env.DISCORD_BOT_TOKEN, g = process.env.DISCORD_GUILD_ID; if (!bot || !g || !/^\d+$/.test(String(uid))) return [];
  try { const r = await fetch(`${DAPI()}/guilds/${g}/members/${uid}`, { headers: { Authorization: 'Bot ' + bot }, signal: AbortSignal.timeout(8000) }); if (!r.ok) return []; return (await r.json()).roles || []; } catch (_) { return []; }
}
const readForm = req => new Promise((resolve, reject) => { let n = 0; const c = []; req.on('data', d => { n += d.length; if (n > 2e5) { reject(new Error('too large')); req.destroy(); } else c.push(d); }); req.on('end', () => resolve(Buffer.concat(c).toString())); req.on('error', reject); });
const aptOk = (apt, me) => { apt = String(apt || '').toUpperCase(); if (!apt) return true; if (PLAY_APT.includes(apt)) return true; return addonOwned(me, apt); };
const CTR_FIR = /^(EDGG|EDUU|EGTT|EDWW|EDMM|EDYY|LKAA)_[A-Z0-9_]+_CTR$/;   // centre positions (Langen, Rhein, London, Bremen, München, Maastricht, Praha)
const pubId = id => crypto.createHash('sha1').update('aera-live:' + id).digest('hex').slice(0, 10);
const liveClean = () => { const now = Date.now(); for (const [k, v] of LIVE) if (now - v.last > LIVE_TTL) LIVE.delete(k); };
setInterval(liveClean, 30000).unref();
function liveBeat(me, b) {
  b = b || {}; const now = Date.now(); const id = String(me.id);
  if (b.bye || b.run === false) { LIVE.delete(id); return; }
  const apt = /^[A-Z]{4}$/.test(String(b.apt || '')) ? b.apt : null; if (!apt) return;
  const mode = ['twr', 'app', 'ctr'].includes(b.mode) ? b.mode : 'app';
  // only what can really be played in AERA (PLAY_APT; a custom airport made with the studio is not shown on the live map)
  if (mode !== 'ctr' && !PLAY_APT.includes(apt)) { LIVE.delete(id); return; }
  if (mode === 'ctr' && !(Array.isArray(b.cs) && b.cs.some(x => CTR_FIR.test(String(x))))) { LIVE.delete(id); return; }
  const pos = (Array.isArray(b.pos) ? b.pos : []).map(String).filter(x => POS_OK.includes(x)).slice(0, 4);
  const cs = (Array.isArray(b.cs) ? b.cs : []).map(x => String(x).toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 16)).filter(Boolean).slice(0, 4);
  const room = /^[A-Z0-9]{5}$/.test(String(b.room || '')) && ROOMS.has(b.room) ? b.room : null;
  const foot = (mode === 'ctr' || mode === 'app') && Array.isArray(b.foot) ? b.foot.slice(0, 80).filter(q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite)).map(q => [Math.round(q[0] * 1000) / 1000, Math.round(q[1] * 1000) / 1000]) : null;
  const old = LIVE.get(id); const shift = String(b.shift || '').slice(0, 24);
  const ac = (Array.isArray(b.ac) ? b.ac : []).slice(0, 80).filter(a => Array.isArray(a) && /^[A-Z0-9]{2,8}$/.test(String(a[0])) && Number.isFinite(+a[1]) && Number.isFinite(+a[2]) && Math.abs(+a[1]) <= 90 && Math.abs(+a[2]) <= 180)
    .map(a => [String(a[0]), Math.round(+a[1] * 1e4) / 1e4, Math.round(+a[2] * 1e4) / 1e4, Math.max(0, Math.min(700, Math.round(+a[3] || 0))), Math.round(+a[4] || 0) % 360, Math.max(0, Math.min(999, Math.round(+a[5] || 0))), (+a[6] || 0) & 7, String(a[7] || '').replace(/[^A-Z0-9]/gi, '').slice(0, 4).toUpperCase()]);
  LIVE.set(id, { id, name: me.name, avatar: me.avatar || '', apt, mode, pos, cs, room, ver: String(b.ver || '').slice(0, 16), share: !!b.share, foot, ac, acT: now,
    shift, since: old && old.shift === shift ? old.since : now, last: now });
  // activity (admin): minutes played, shifts, first / last seen
  const A = DB.act || (DB.act = {}); const a = A[id] || (A[id] = { name: me.name, first: now, last: 0, min: 0, shifts: 0, solo: 0, mp: 0, apts: {} });
  if (now >= SEASON1_END && a.first < SEASON1_END && !a.y26) a.y26 = { min: a.min, shifts: a.shifts, solo: a.solo, mp: a.mp, apts: Object.assign({}, a.apts) };   // first ping of the new year: the first season stays as it was
  a.name = me.name; if (a.last && now - a.last < 3 * 60 * 1000) a.min += Math.min(now - a.last, 60 * 1000) / 60000;
  if (!old || old.shift !== shift) { a.shifts++; if (room) a.mp++; else a.solo++; a.apts[apt] = (a.apts[apt] || 0) + 1; }
  a.last = now; a.ver = String(b.ver || '').slice(0, 16); save();
}
function livePub() {
  liveClean(); const st = []; const seen = new Set();
  // multiplayer rooms that are running: every member with his positions
  for (const r of ROOMS.values()) {
    if (r.state !== 'run' || !r.cfg) continue; const apt = String(r.cfg.apt || ''); if (!/^[A-Z]{4}$/.test(apt)) continue;
    for (const m of r.members.values()) { if (m.away) continue; const id = String(m.user.id); seen.add(id); const L = LIVE.get(id);
      for (const ps of (m.pos || [])) st.push({ apt, pos: ps, cs: (L && L.cs && L.cs.find(x => x.endsWith('_' + ps))) || `${apt}_${ps === 'RHN' ? 'CTR' : (apt === 'EGLL' ? { TWRN: 'N_TWR', TWRS: 'S_TWR', GNDE: '1_GND', GNDC: '2_GND', GNDW: '3_GND' } : apt === 'EDDM' ? { TWRN: 'N_TWR', TWRS: 'S_TWR', GNDW: 'N_GND', GNDE: 'S_GND', GNDA1: '1_GND', GNDA2: '2_GND', GNDA3: '3_GND' } : { TWRN: 'N_TWR', TWRS: 'S_TWR', GNDW: 'WA_GND', GNDE: 'EA_GND' })[ps] || ps}`, kind: r.event ? 'event' : 'mp', room: r.event ? 'Event' : r.cfg.pub ? r.code : 'private', name: L && !L.share ? null : m.user.name, since: L ? L.since : null, foot: L && ['CTR', 'RHN', 'APP', 'ARR', 'DEP'].includes(ps) ? L.foot : null }); }
  }
  for (const L of LIVE.values()) { if (seen.has(L.id)) continue; if (L.room && ROOMS.has(L.room)) continue;
    const pos = L.pos.length ? L.pos : [L.mode === 'twr' ? 'TWR' : L.mode === 'ctr' ? 'CTR' : 'APP'];
    pos.forEach((ps, i) => st.push({ apt: L.apt, pos: ps, cs: L.cs[i] || `${L.apt}_${ps}`, kind: 'solo', name: L.share ? L.name : null, since: L.since, foot: ['CTR', 'RHN', 'APP', 'ARR', 'DEP'].includes(ps) ? L.foot : null })); }
  const players = new Set([...seen, ...[...LIVE.values()].map(x => x.id)]);
  // 0.17.5: sessions – one per solo player or multiplayer room, with its traffic (aircraft of the same room only once)
  const sessions = []; const done = new Set(); const inRoom = new Map();
  for (const r of ROOMS.values()) if (r.state === 'run') for (const m of r.members.values()) if (!m.away) inRoom.set(String(m.user.id), r);
  for (const L of LIVE.values()) {
    const r = (L.room && ROOMS.get(L.room)) || inRoom.get(L.id); const key = r ? 'room:' + r.code : 'solo:' + L.id; if (done.has(key)) continue; done.add(key);
    if (r && [...r.members.values()].some(m => !m.away)) { const mem = [...r.members.values()].filter(m => !m.away); const acs = new Map(); const st2 = []; let foot = []; let since = null;
      for (const m of mem) { const X = LIVE.get(String(m.user.id)); if (X) { for (const a of X.ac || []) if (!acs.has(a[0]) || (a[6] & 1)) acs.set(a[0], a); if (X.foot && X.foot.length) foot.push({ cs: (X.cs || [])[0] || '', p: X.foot }); since = since == null ? X.since : Math.min(since, X.since); }
        st2.push({ name: X && !X.share ? null : m.user.name, pos: m.pos || [], cs: X ? X.cs : [] }); }
      sessions.push({ key: pubId(key), kind: r.event ? 'event' : 'mp', room: r.event ? 'Event' : r.cfg && r.cfg.pub ? r.code : null, apt: String((r.cfg && r.cfg.apt) || L.apt), mode: r.cfg && r.cfg.mode || 'TWR', people: st2, foot, since, ac: [...acs.values()] });
    } else sessions.push({ key: pubId(key), kind: 'solo', room: null, apt: L.mode === 'ctr' ? null : L.apt, mode: L.mode, people: [{ name: L.share ? L.name : null, pos: L.pos, cs: L.cs }], foot: L.foot ? [{ cs: (L.cs || [])[0] || '', p: L.foot }] : [], since: L.since, ac: L.ac || [] });
  }
  return { t: Date.now(), players: players.size, sessions, solo: st.filter(x => x.kind === 'solo').length, mp: st.filter(x => x.kind !== 'solo').length,
    rooms: [...ROOMS.values()].filter(r => r.state === 'run').length, stations: st };
}
// beta activity (admin): when somebody last opened the game (access / update check) or signed in on /beta
function seen(id, name, kind, ver) {
  if (!id) return; const S = DB.seen || (DB.seen = {}); const e = S[id] || (S[id] = { name: String(name || '') });
  const now = Date.now(); if (name) e.name = String(name).slice(0, 64);
  if (kind === 'game') { e.game = now; if (/^\d+\.\d+/.test(ver || '')) e.ver = String(ver).slice(0, 16); } else e.web = now;
  save();
}
// Beta role members (from Discord) joined with what the game knows: played (live pings), opened, signed in on /beta
function betaActivity(members, grants) {
  const now = Date.now(), A = DB.act || {}, S = DB.seen || {}, day = t => t ? Math.floor((now - t) / 864e5) : null;
  // when the beta role came: from the Discord audit log (45 days), kept here for good; else the first time we saw the role
  const G = DB.betaGot || (DB.betaGot = {}), F = DB.betaFirst || (DB.betaFirst = {}); let ch = false;
  for (const [id, g] of Object.entries(grants || {})) if (!G[id] || G[id].t < g.t) { G[id] = g; ch = true; }
  for (const m of members) if (!F[m.id]) { F[m.id] = now; ch = true; }
  if (ch) save();
  let since = null; for (const a of Object.values(A)) if (a.first && (!since || a.first < since)) since = a.first;
  const list = members.map(m => { const a = A[m.id] || {}, s = S[m.id] || {}, U = (DB.users || {})[m.id];
    // ranked shifts are stored since ranked exists (older than the live pings): count them too
    let rk = 0, rkLast = 0; if (U && U.q) for (const q of Object.values(U.q)) { rk += q.n || 0; for (const h of q.hist || []) { const t = Date.parse(h.d); if (t > rkLast) rkLast = t; } }
    const lastAny = Math.max(a.last || 0, s.game || 0, s.web || 0, rkLast) || null;
    return { id: m.id, name: m.name, user: m.user, avatar: m.avatar, team: !!m.team, joined: m.joined || null,
      played: a.last || null, playedDays: day(a.last), min: Math.round(a.min || 0), shifts: a.shifts || 0, mp: a.mp || 0,
      opened: s.game || null, openedDays: day(s.game), got: (G[m.id] && G[m.id].t) || null, gotDays: day(G[m.id] && G[m.id].t), gotBy: (G[m.id] && G[m.id].by) || '', firstSeen: F[m.id] || null, ranked: rk, rankedLast: rkLast || null, web: s.web || null, ver: a.ver || s.ver || '', lastAny, lastDays: day(lastAny), online: LIVE.has(m.id) };
  }).sort((x, y) => (x.lastAny || 0) - (y.lastAny || 0) || String(x.name).localeCompare(String(y.name)));
  let rkSince = null; for (const U of Object.values(DB.users || {})) for (const q of Object.values(U.q || {})) for (const h of q.hist || []) { const t = Date.parse(h.d); if (t && (!rkSince || t < rkSince)) rkSince = t; }
  return { since, seenSince: DB.seenSince || null, rankedSince: rkSince, list };
}
function liveAdmin() {
  liveClean(); const now = Date.now();
  const online = [...LIVE.values()].map(x => ({ id: x.id, name: x.name, apt: x.apt, mode: x.mode, pos: x.pos, cs: x.cs, room: x.room, ver: x.ver, share: x.share, since: x.since, last: x.last }));
  const act = Object.entries(DB.act || {}).map(([id, a]) => ({ id, name: a.name, first: a.first, last: a.last, min: Math.round(a.min), shifts: a.shifts, solo: a.solo, mp: a.mp, apts: a.apts, ver: a.ver || '', days: a.last ? Math.floor((now - a.last) / 86400000) : null, online: LIVE.has(id) }))
    .sort((a, b) => (b.last || 0) - (a.last || 0));
  return Object.assign(livePub(), { online, act });
}

// ---------------- session replays ----------------
// 0.17.5: after a shift the game sends its recording (aircraft every 5 s, radio log, score). Stored gzipped, one file per replay,
// the newest 30 per player. Private to the player (website sign-in with Discord); "share" makes the link work for everybody.
const REPLAY_DIR = DATA_DIR ? path.join(DATA_DIR, 'replays') : path.join(os.tmpdir(), 'aera-replays');
const REPLAY_KEEP = 30;
const rpIdOk = id => /^[A-Za-z0-9_-]{12,16}$/.test(String(id || ''));
const rpFile = id => path.join(REPLAY_DIR, id + '.json.gz');
const rpFind = id => { for (const [uid, L] of Object.entries(DB.replays || {})) { const r = (L || []).find(x => x.id === id); if (r) return { uid, r }; } return null; };
const num = (v, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo; };
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
function rpClean(b) {
  if (!b || typeof b !== 'object' || !b.meta || !Array.isArray(b.p) || !Array.isArray(b.ac)) return null;
  const m = b.meta; const ll = q => Array.isArray(q) && q.length >= 2 ? [num(q[0], -90, 90), num(q[1], -180, 180)] : null;
  const meta = { apt: str(m.apt, 4).replace(/[^A-Z]/g, ''), mode: ['twr', 'app', 'ctr'].includes(m.mode) ? m.mode : 'app', cs: str(m.cs, 20).replace(/[^A-Z0-9_]/g, ''), name: str(m.name, 80), ver: str(m.ver, 24),
    t0: num(m.t0, 0, 9e15), dur: num(m.dur, 0, 86400), score: Math.round(num(m.score, -1e6, 1e6)), lat0: num(m.lat0, -90, 90), lon0: num(m.lon0, -180, 180), room: m.room && /^[A-Z0-9]{5}$/.test(m.room) ? m.room : null,
    foot: (Array.isArray(m.foot) ? m.foot : []).slice(0, 300).map(ll).filter(Boolean),
    nb: (Array.isArray(m.nb) ? m.nb : []).slice(0, 30).map(n => ({ n: str(n && n.n, 12), p: (Array.isArray(n && n.p) ? n.p : []).slice(0, 100).map(ll).filter(Boolean) })),
    fix: (Array.isArray(m.fix) ? m.fix : []).slice(0, 800).filter(f => Array.isArray(f)).map(f => [str(f[0], 6).replace(/[^A-Z0-9]/g, ''), num(f[1], -90, 90), num(f[2], -180, 180), num(f[3], 0, 3)]),
    rwy: (Array.isArray(m.rwy) ? m.rwy : []).slice(0, 16).filter(r => Array.isArray(r)).map(r => [str(r[0], 4), num(r[1], -90, 90), num(r[2], -180, 180), num(r[3], -90, 90), num(r[4], -180, 180)]),
    stats: {} };
  if (m.stats && typeof m.stats === 'object') for (const k of Object.keys(m.stats).slice(0, 20)) if (Number.isFinite(+m.stats[k])) meta.stats[str(k, 16)] = +m.stats[k];
  const ac = b.ac.slice(0, 500).map(a => ({ cs: str(a && a.cs, 8).replace(/[^A-Z0-9]/g, ''), type: str(a && a.type, 4), wake: str(a && a.wake, 1), adep: str(a && a.adep, 4), ades: str(a && a.ades, 4), k: str(a && a.k, 4) }));
  const p = b.p.slice(0, 120000).filter(r => Array.isArray(r) && r.length >= 8 && +r[0] >= 0 && +r[0] < ac.length).map(r => [r[0] | 0, num(r[1], 0, 86400) | 0, num(r[2], -9e5, 9e5) | 0, num(r[3], -18e5, 18e5) | 0, num(r[4], -10, 700) | 0, num(r[5], 0, 999) | 0, num(r[6], 0, 360) | 0, num(r[7], 0, 255) | 0]);
  const ev = (Array.isArray(b.ev) ? b.ev : []).slice(0, 8000).filter(e => Array.isArray(e)).map(e => [num(e[0], 0, 86400) | 0, str(e[1], 6).replace(/[^a-z]/g, ''), str(e[2], 240), Number.isInteger(e[3]) && e[3] < ac.length ? e[3] : -1]);
  const sc = (Array.isArray(b.sc) ? b.sc : []).slice(0, 20000).filter(e => Array.isArray(e)).map(e => [num(e[0], 0, 86400) | 0, Math.round(num(e[1], -1e6, 1e6))]);
  if (!p.length) return null;
  return { v: 1, meta, ac, p, ev, sc };
}
function rpSave(me, b) {
  const R = rpClean(b); if (!R) return { error: 'bad replay' };
  const id = crypto.randomBytes(9).toString('base64url'); R.id = id;
  fs.mkdirSync(REPLAY_DIR, { recursive: true }); fs.writeFileSync(rpFile(id), zlib.gzipSync(JSON.stringify(R)));
  const A = DB.replays || (DB.replays = {}); const L = A[me.id] || (A[me.id] = []);
  L.unshift({ id, t: Date.now(), t0: R.meta.t0, apt: R.meta.apt, mode: R.meta.mode, cs: R.meta.cs, name: R.meta.name, dur: R.meta.dur, n: R.ac.length, score: R.meta.score, ver: R.meta.ver, room: R.meta.room, share: false, who: me.name });
  const drop = L.splice(REPLAY_KEEP), gone = () => { for (const old of drop) { try { fs.unlinkSync(rpFile(old.id)); } catch (_) {} } };
  // first recording of a new year: note what last year's recordings add up to (for AERA Wrapped) before they are pushed out one by one
  const y = L[1] ? rpYear(L[1]) : 0; if (y && y < rpYear(L[0])) wrapReplays(String(me.id), y, [...L, ...drop]).catch(e => console.warn('wrapped', e.message)).then(gone); else gone();
  save(); return { id, url: PUBLIC_URL + '/aera/replay#' + id };
}

// ---------------- http routes ----------------
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Dsue', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' };
const configured = () => !!(CID && CSECRET);
const RET_OK = r => /^http:\/\/127\.0\.0\.1:\d{2,5}\/aera-signin$/.test(String(r || ''));
const page = (title, body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d14;color:#e8eef7;font:16px/1.5 Inter,system-ui,sans-serif;text-align:center}b{color:#ffd23f}p{color:#9aa4b2}</style><main><h2>${title}</h2>${body}</main>`;

async function handle(req, res, u, p, send, readJson) {
  if (p.startsWith('/api/aera/') && req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
  const J = (code, body) => send(res, code, body, 'application/json', CORS);

  if (p === '/aera/auth/login') {
    // the sign-in cookies must live on the host Discord sends the user back to (PUBLIC_URL) – start there
    { const want = new URL(PUBLIC_URL).host, here = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim(); if (/(dev-dsue|aerastudios)\.de$/i.test(here) && here !== want) { res.writeHead(302, { Location: PUBLIC_URL + req.url, 'Cache-Control': 'no-store' }); res.end(); return true; } }
    if (!configured()) { send(res, 503, page('AERA', '<p>Discord sign-in is not set up yet.</p>'), 'text/html; charset=utf-8'); return true; }
    const state = crypto.randomBytes(16).toString('hex');
    const q = new URLSearchParams({ client_id: CID, redirect_uri: REDIRECT, response_type: 'code', scope: 'identify guilds.members.read', state, prompt: 'none' });
    // sign-in through the normal browser (the game's own window stays black on some PCs): the game listens on 127.0.0.1 and
    // gets the token handed back from the done page. Only a loopback address on this machine is accepted as return address.
    const ret = String(u.searchParams.get('ret') || '');
    const cookies = [`aera_ostate=${state}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/aera/auth${secure(req)}`];
    // 0.17.5: sign-in on the website (replay page): back to /aera/replay with the token
    cookies.push(['replay', 'event', 'addons', 'wrapped'].includes(u.searchParams.get('web')) ? `aera_oweb=${u.searchParams.get('web')}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/aera/auth${secure(req)}` : `aera_oweb=; Max-Age=0; Path=/aera/auth`);
    cookies.push(RET_OK(ret) ? `aera_oret=${encodeURIComponent(ret)}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/aera/auth${secure(req)}` : `aera_oret=; Max-Age=0; Path=/aera/auth`);
    res.writeHead(302, { Location: 'https://discord.com/oauth2/authorize?' + q, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' });
    res.end(); return true;
  }
  if (p === '/aera/auth/callback') {
    const fail = m => { res.writeHead(302, { Location: '/aera/auth/done#e=' + m, 'Cache-Control': 'no-store' }); res.end(); return true; };
    const code = u.searchParams.get('code'), state = u.searchParams.get('state');
    if (!code || !state || state !== cookie(req, 'aera_ostate')) return fail('state');
    try {
      const tok = await fetch('https://discord.com/api/v10/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: CID, client_secret: CSECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT }) }).then(r => r.json());
      if (!tok.access_token) return fail('discord');
      const du = await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: 'Bearer ' + tok.access_token } }).then(r => r.json());
      if (!du.id) return fail('discord');
      // beta role (AERA desktop only starts for beta testers): checked at sign-in, valid for SESSION_DAYS, then the game signs in again
      let mc = { beta: false, reason: 'off' };
      try { mc = await beta.memberCheck(tok.access_token); } catch (e) { mc = { beta: false, reason: 'discord' }; }
      const t = makeToken({ id: du.id, name: du.global_name || du.username, avatar: du.avatar ? `https://cdn.discordapp.com/avatars/${du.id}/${du.avatar}.png?size=64` : '', exp: Date.now() + TOKEN_DAYS * 864e5,
        beta: mc.beta ? 1 : 0, br: mc.beta ? '' : (mc.reason || 'norole'), bt: Date.now(), team: mc.team ? 1 : 0, ramp: mc.ramp ? 1 : 0 });
      res.writeHead(302, { Location: '/aera/auth/done#t=' + t, 'Set-Cookie': `aera_ostate=; Max-Age=0; Path=/aera/auth`, 'Cache-Control': 'no-store' }); res.end();
      console.log('aera sign-in', du.username); return true;
    } catch (e) { console.warn('aera callback', e.message); return fail('discord'); }
  }
  if (p === '/aera/auth/done') {
    if (['replay', 'event', 'addons', 'wrapped'].includes(cookie(req, 'aera_oweb'))) { const nonce = crypto.randomBytes(12).toString('base64'); const slug = cookie(req, 'aera_oweb');
      send(res, 200, page('AERA', `<p id="m">Signed in …</p><script nonce="${nonce}">(function(){var h=location.hash.slice(1);location.replace('/aera/${slug}'+(/^t=/.test(h)?'#login='+h.slice(2):'#e=1'));})();</script>`), 'text/html; charset=utf-8',
        { 'Set-Cookie': 'aera_oweb=; Max-Age=0; Path=/aera/auth', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'` }); return true; }
    let ret = ''; try { ret = decodeURIComponent(cookie(req, 'aera_oret') || ''); } catch (_) { ret = ''; }
    if (!RET_OK(ret)) ret = '';
    const nonce = crypto.randomBytes(12).toString('base64');
    const js = ret ? `<script nonce="${nonce}">(function(){var h=location.hash.slice(1);if(/^(t|e)=/.test(h)){document.getElementById('m').textContent='Signed in – going back to AERA …';location.replace(${JSON.stringify(ret)}+'?'+h);}})();</script>` : '';
    const extra = ret ? { 'Set-Cookie': 'aera_oret=; Max-Age=0; Path=/aera/auth', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'` } : {};
    send(res, 200, page('AERA', '<p id="m">Signed in – you can close this window and go back to AERA.</p>' + js), 'text/html; charset=utf-8', extra); return true; }
  if (p === '/aera/auth/dev' && DEV) { const n = (u.searchParams.get('name') || 'Tester').slice(0, 32); const id = 'dev-' + crypto.createHash('sha1').update(n).digest('hex').slice(0, 10);
    const b = u.searchParams.get('beta'), bt = Date.now() - (u.searchParams.get('stale') ? (beta.DAYS + 1) * 864e5 : 0);
    J(200, { token: makeToken(Object.assign({ id, name: n, avatar: '', exp: Date.now() + 864e5 }, b === 'none' ? {} : { beta: b === '0' ? 0 : 1, br: b === '0' ? (u.searchParams.get('why') || 'norole') : '', bt }, u.searchParams.get('team') === '1' ? { team: 1 } : {}, u.searchParams.get('ramp') != null ? { ramp: u.searchParams.get('ramp') === '1' ? 1 : 0 } : {})) }); return true; }

  if (!p.startsWith('/api/aera/')) return false;
  // ---- AERA Ramp Control: own Discord role (RAMP_ROLE_IDS) and own private releases (RAMP_REPO, see beta.js) ----
  if (p === '/api/aera/ramp/access' || p === '/api/aera/ramp/update' || p.startsWith('/api/aera/ramp/update/file/')) {
    const me = bearer(req);
    if (!me) { J(401, { error: 'Not signed in', reason: 'login' }); return true; }
    // tokens from before Ramp Control have no "ramp" flag: sign in again once
    if (!('ramp' in me) || Date.now() - (me.bt || 0) > beta.DAYS * 864e5) { J(403, { error: 'Please sign in again', reason: 'relogin' }); return true; }
    if (!(me.ramp === 1 || me.team === 1)) { J(403, { error: beta.rampReady() ? 'No AERA Ramp Control beta role' : 'Ramp Control beta is not set up on the server', reason: 'norole' }); return true; }
    if (p === '/api/aera/ramp/access') { seen(me.id, me.name, 'ramp', String(u.searchParams.get('v') || '')); J(200, { ok: true, name: me.name }); return true; }
    if (p === '/api/aera/ramp/update') { seen(me.id, me.name, 'ramp', String(u.searchParams.get('v') || ''));
      try { J(200, await updateInfo(String(u.searchParams.get('v') || ''), SETUP_RAMP, beta.RAMP_REPO)); } catch (e) { J(e.status || 500, { error: e.message }); } return true; }
    const id = p.slice('/api/aera/ramp/update/file/'.length);
    try {
      if (!/^\d+$/.test(id)) { J(404, { error: 'File not found' }); return true; }
      const ok = MOCK_UPD ? mockPipe(res, id) : await beta.pipeAsset(res, id, me.name, beta.RAMP_REPO);
      if (!ok) J(404, { error: 'File not found' });
    } catch (e) { if (!res.headersSent) J(e.status || 500, { error: e.message }); else res.destroy(); }
    return true;
  }
  // ---- beta gate + auto-update (desktop app asks this before the main menu) ----
  if (p === '/api/aera/stt' && req.method === 'POST') {
    const g = gateCheck(req);
    if (!g.ok) { J(g.code, { error: g.error, reason: g.reason }); return true; }
    if (!sttTeam(g.me)) { J(403, { error: 'online recognition is only for the AERA team (just got the role? sign out and in again)', reason: 'team' }); return true; }
    if (!sttOn()) { J(503, { error: 'online speech recognition is not set up' }); return true; }
    if (!sttLimit(String(g.me.id))) { J(429, { error: 'too many transmissions – try again in a moment' }); return true; }
    const t0 = Date.now();
    try {
      const buf = await readRaw(req, 1300000);
      if (buf.length < 1000 || buf.slice(0, 4).toString() !== 'RIFF') { J(400, { error: 'no audio' }); return true; }
      const sec = (buf.length - 44) / 32000; if (sec > 30) { J(413, { error: 'transmission too long' }); return true; }
      const out = await sttRun(buf, String(u.searchParams.get('p') || '').slice(0, 900));
      STT_STATS.n++; STT_STATS.sec += sec;
      J(200, { text: out.text, ms: Date.now() - t0 });
    } catch (e) { STT_STATS.fail++; if (!res.headersSent) J(e.status || 500, { error: e.message }); }
    return true;
  }
  if (p === '/api/aera/nlu' && req.method === 'POST') {
    const g = gateCheck(req);
    if (!g.ok) { J(g.code, { error: g.error, reason: g.reason }); return true; }
    if (!sttTeam(g.me)) { J(403, { error: 'AI understanding is only for the AERA team', reason: 'team' }); return true; }
    if (!nluOn()) { J(503, { error: 'AI understanding is not set up' }); return true; }
    if (!nluLimit(String(g.me.id))) { J(429, { error: 'too many requests – try again in a moment' }); return true; }
    const t0 = Date.now(); NLU_STATS.n++;
    try {
      const raw = await readRaw(req, 24000); let body = {};
      try { body = JSON.parse(raw.toString('utf8')); } catch (_) { J(400, { error: 'bad request' }); return true; }
      if (!body.text) { J(400, { error: 'no text' }); return true; }
      const out = await nluRun(body); NLU_STATS.ok++;
      J(200, Object.assign(out, { ms: Date.now() - t0 }));
    } catch (e) { NLU_STATS.fail++; if (!res.headersSent) J(e.status || 500, { error: e.message }); }
    return true;
  }
  if (p === '/api/aera/access' || p === '/api/aera/update' || p.startsWith('/api/aera/update/file/')) {
    const g = gateCheck(req);
    if (!g.ok) { J(g.code, { error: g.error, reason: g.reason }); return true; }
    if (p === '/api/aera/access' || p === '/api/aera/update') seen(g.me.id, g.me.name, 'game', String(u.searchParams.get('v') || ''));
    if (p === '/api/aera/access') {
      const w = await ACC.who(g.me);
      if (GATE && w.live && !w.beta) { J(403, { error: w.reason === 'notmember' ? 'Not on the AERA Discord' : 'No beta tester role', reason: w.reason }); return true; }
      const cc = await ACC.clientCheck(ACC.clientOf(req), w);
      J(200, { ok: true, name: g.me.name, gate: GATE, stt: sttOn(), sttTeam: sttTeam(g.me), nlu: nluOn(), team: w.team ? 1 : 0,
        ent: ACC.entOf(w, addonsOf(g.me.id)), gated: ACC.gated(), online: !cc, onlineWhy: cc ? cc.reason : '' }); return true; }
    if (p === '/api/aera/update') {
      try { J(200, HOLD.length && !HOLD.includes(String(g.me.id)) ? { update: false, held: true } : await updateInfo(String(u.searchParams.get('v') || ''))); } catch (e) { J(e.status || 500, { error: e.message }); }
      return true;
    }
    const id = p.slice('/api/aera/update/file/'.length);
    try {
      if (!/^\d+$/.test(id)) { J(404, { error: 'File not found' }); return true; }
      const ok = MOCK_UPD ? mockPipe(res, id) : await beta.pipeAsset(res, id, g.me.name);
      if (!ok) J(404, { error: 'File not found' });
    } catch (e) { if (!res.headersSent) J(e.status || 500, { error: e.message }); else res.destroy(); }
    return true;
  }
  if (p === '/api/aera/top') {
    const q = QUEUES[u.searchParams.get('q')] ? u.searchParams.get('q') : 'app';
    const list = Object.entries(DB.users).map(([id, e]) => ({ id, name: e.name, avatar: e.avatar, ...qPub(e.q[q]) })).filter(x => x.rating != null).sort((a, b) => b.rating - a.rating).slice(0, 100)
      .map((x, i) => ({ place: i + 1, name: x.name, avatar: x.avatar, rating: x.rating, rank: x.rank, code: x.code, lvl: x.lvl, shifts: x.shifts, best: x.best }));
    J(200, { q, name: QUEUES[q], week: week(), list }); return true;
  }
  if (p === '/api/aera/kofi' && req.method === 'POST') {   // Ko-fi webhook (form field "data" = JSON)
    let d; try { const raw = await readForm(req); d = JSON.parse(new URLSearchParams(raw).get('data') || raw || '{}'); } catch (_) { J(400, { error: 'bad body' }); return true; }
    const tok = process.env.KOFI_VERIFICATION_TOKEN || '';
    if (!tok || String(d.verification_token || '').length !== tok.length || !crypto.timingSafeEqual(Buffer.from(String(d.verification_token)), Buffer.from(tok))) { J(403, { error: 'bad token' }); return true; }
    const tx = String(d.kofi_transaction_id || '').toLowerCase().slice(0, 64); if (!tx) { J(200, { ok: true }); return true; }
    const cat = ADDONS(); const items = (Array.isArray(d.shop_items) ? d.shop_items : []).map(x => String(x && x.direct_link_code || '').toLowerCase());
    const icaos = [...new Set(items.map(c => (cat.find(a => a.code && a.code === c) || {}).icao).filter(Boolean))];
    const P = DB.purchases || (DB.purchases = {});
    if (!P[tx]) P[tx] = { t: Date.now(), type: String(d.type || '').slice(0, 20), icaos, email: String(d.email || '').toLowerCase().slice(0, 120), from: String(d.from_name || '').slice(0, 60), amount: String(d.amount || ''), cur: String(d.currency || ''), uid: null };
    const did = String(d.discord_userid || '').replace(/\D/g, '');   // only when the buyer linked Discord on Ko-fi (not documented by Ko-fi – used when present)
    if (did && icaos.length && !P[tx].uid) { P[tx].uid = did; for (const ic of icaos) addonGrant(did, ic, 'kofi ' + tx); }
    save(); console.log('ko-fi', d.type, tx.slice(0, 8), icaos.join(',') || '-', did ? 'auto' : 'claim'); J(200, { ok: true }); return true;
  }
  if (p === '/api/aera/addons/catalog') { J(200, { shop: process.env.AERA_KOFI_URL || '', list: ADDONS().map(a => ({ icao: a.icao, name: a.name })) }); return true; }
  if (p.startsWith('/api/aera/event/bot/')) {   // the Discord bot
    if (!keyOk(req)) { J(403, { error: 'bad key' }); return true; }
    if (p === '/api/aera/event/bot/sync' && req.method === 'POST') { const b = await readJson(req); DB.event = b && b.clear ? null : evClean(b || {}, DB.event); save(); evRooms(); J(200, Object.assign({ ok: true }, evStatus())); return true; }
    if (p === '/api/aera/event/bot/start' && req.method === 'POST') { const b = await readJson(req); const r = evStart(b && b.delay); J(r.error ? 409 : 200, r); return true; }
    if (p === '/api/aera/event/bot/stop' && req.method === 'POST') { if (DB.event) { DB.event.state = 'scheduled'; DB.event.t0 = null; DB.event.seed = null; save(); for (const r of ROOMS.values()) if (r.event) { r.state = 'lobby'; bcast(r, roomInfo(r)); } evBroadcast(); } J(200, { ok: true }); return true; }
    if (p === '/api/aera/event/bot/status') { J(200, evStatus()); return true; }
    J(404, { error: 'Not found' }); return true;
  }
  if (p === '/api/aera/live') { J(200, livePub()); return true; }
  { const m = p.match(/^\/api\/aera\/replay\/([A-Za-z0-9_-]{12,16})$/); if (m && req.method === 'GET') {
    const f = rpFind(m[1]); const who = bearer(req);
    if (!f || !(f.r.share || (who && String(who.id) === f.uid))) { J(404, { error: 'not found' }); return true; }
    let buf; try { buf = fs.readFileSync(rpFile(m[1])); } catch (_) { J(404, { error: 'gone' }); return true; }
    send(res, 200, buf, 'application/json', Object.assign({}, CORS, { 'Content-Encoding': 'gzip', 'X-Owner': who && String(who.id) === f.uid ? '1' : '0', 'X-Share': f.r.share ? '1' : '0' })); return true; } }
  if (p === '/api/aera/status') { J(200, { login: configured() || DEV, stt: sttOn(), nlu: nluOn(), ranked: true, storage: !!FILE, week: week(), queues: QUEUES, ranks: RANKS, rooms: ROOMS.size }); return true; }
  const me = bearer(req);
  if (!me) { J(401, { error: 'Not signed in' }); return true; }
  if (p === '/api/aera/live/beat' || ((p === '/api/aera/replay' || p === '/api/aera/shift') && req.method === 'POST') || p.startsWith('/api/aera/ranked/')) {
    const e = await onlineGate(me, ACC.clientOf(req)); if (e) { J(e.code, { error: e.error, reason: e.reason }); return true; } }
  if (p === '/api/aera/studio/builds') { if (!isAdmin(me)) { J(403, { error: 'no access' }); return true; } J(200, ACC.studio()); return true; }
  if (p === '/api/aera/live/beat' && req.method === 'POST') { const b = await readJson(req); liveBeat(me, b); J(200, { ok: true }); return true; }
  if (p === '/api/aera/replay' && req.method === 'POST') { let b; try { b = await readJson(req); } catch (_) { J(413, { error: 'too large' }); return true; }
    try { const r = rpSave(me, b); J(r.error ? 400 : 200, r); } catch (e) { console.warn('replay save', e.message); J(500, { error: 'save failed' }); } return true; }
  if (p === '/api/aera/replays') { J(200, { user: { name: me.name, avatar: me.avatar || '' }, list: (DB.replays && DB.replays[me.id]) || [] }); return true; }
  { const m = p.match(/^\/api\/aera\/replay\/([A-Za-z0-9_-]{12,16})\/(share|delete)$/); if (m && req.method === 'POST') {
    const L = (DB.replays && DB.replays[me.id]) || []; const i = L.findIndex(x => x.id === m[1]); if (i < 0) { J(404, { error: 'not found' }); return true; }
    if (m[2] === 'share') { const b = await readJson(req).catch(() => ({})); L[i].share = !!(b && b.on); save(); J(200, { share: L[i].share }); return true; }
    try { fs.unlinkSync(rpFile(m[1])); } catch (_) {} wrapForget(String(me.id), rpYear(L[i]), m[1]); L.splice(i, 1); save(); J(200, { ok: true }); return true; } }
  // shift statistics (aera-shifts.js): one record per finished shift; DELETE removes everything the player has there
  if (p === '/api/aera/shift' && req.method === 'POST') { let b; try { b = JSON.parse((await readRaw(req, SHIFTS.MAX_BYTES)).toString('utf8')); } catch (e) { J(e.status || 400, { error: e.status ? 'too large' : 'bad request' }); return true; }
    const now = Date.now(), c = SHIFTS.check(b, now, r => r.mode === 'ctr' ? !r.cs || r.cs === 'LKAA_CTR' || CTR_FIR.test(r.cs) : aptOk(r.apt, me));   // LKAA_CTR: Praha with all its sectors
    if (c.why) { console.warn('shift refused', me.name, c.why.join(',')); J(400, { error: 'The shift could not be counted (' + c.why.join(', ') + ').' }); return true; }
    try { const s = await SHIFTS.add(me.id, c.r, roomMates(String(me.id), c.r, now), now); if (s === 'limit') J(429, { error: 'Too many shifts today.' }); else J(200, { ok: true }); }
    catch (e) { console.warn('shift save', e.message); J(500, { error: 'save failed' }); } return true; }
  if (p === '/api/aera/shift' && req.method === 'DELETE') { try { await SHIFTS.remove(me.id); wrapClear(String(me.id)); for (const L of ROOMLOG.values()) for (const s of L) s.ids = s.ids.filter(x => x !== String(me.id)); J(200, { ok: true }); } catch (e) { console.warn('shift delete', e.message); J(500, { error: 'delete failed' }); } return true; }
  if (p === '/api/aera/addons' && req.method === 'GET') {   // the game and /aera/addons: what this account owns
    const cat = ADDONS(); const roles = await memberRoles(me.id);
    for (const a of cat) if (a.role && roles.includes(a.role) && !addonsOf(me.id).includes(a.icao)) addonGrant(me.id, a.icao, 'discord role');
    const own = me.team === 1 ? [...new Set([...addonsOf(me.id), ...cat.map(a => a.icao)])] : addonsOf(me.id);
    J(200, { owned: own, team: me.team === 1, admin: isAdmin(me), shop: process.env.AERA_KOFI_URL || '', list: cat.map(a => ({ icao: a.icao, name: a.name, owned: own.includes(a.icao) })) }); return true; }
  { const m = p.match(/^\/api\/aera\/addons\/data\/([A-Z]{4})$/); if (m) {   // the add-on airport itself – only for owners
    if (!addonOwned(me, m[1]) && !isAdmin(me)) { J(403, { error: 'not owned' }); return true; }
    const f = path.join(DATA_DIR || os.tmpdir(), 'addons', m[1] + '.json');
    let buf; try { buf = fs.readFileSync(f); } catch (_) { J(404, { error: 'not available yet' }); return true; }
    send(res, 200, buf, 'application/json', { 'Cache-Control': 'no-store' }); return true; } }
  if (p === '/api/aera/addons/claim' && req.method === 'POST') {   // claim a Ko-fi order with its transaction ID
    const b = await readJson(req); const tx = String(b && b.tx || '').trim().toLowerCase().replace(/^.*txid=/, '').slice(0, 64);
    const now = Date.now(), H = DB.claimHits || (DB.claimHits = {}); const h = (H[me.id] || []).filter(t => now - t < 3600e3); if (h.length >= 10) { J(429, { error: 'too many tries' }); return true; } h.push(now); H[me.id] = h;
    const P = (DB.purchases || {})[tx];
    if (!P) { J(404, { error: 'not found' }); return true; }
    if (P.uid && P.uid !== String(me.id)) { J(409, { error: 'already claimed' }); return true; }
    if (!P.icaos.length) { J(409, { error: 'no add-on in this order' }); return true; }
    P.uid = String(me.id); for (const ic of P.icaos) addonGrant(me.id, ic, 'claim ' + tx); save();
    J(200, { ok: true, owned: addonsOf(me.id) }); return true; }
  if (p === '/api/aera/addons/grant' && req.method === 'POST') { if (!isAdmin(me)) { J(403, { error: 'no access' }); return true; }   // by hand (gift, support case)
    const b = await readJson(req); const uid = String(b && b.id || '').replace(/\D/g, ''); const ic = String(b && b.icao || '').toUpperCase();
    if (!uid || !ADDONS().some(a => a.icao === ic)) { J(400, { error: 'id / icao' }); return true; }
    if (b.revoke) { const L = addonsOf(uid); const i = L.indexOf(ic); if (i >= 0) L.splice(i, 1); save(); J(200, { ok: true, owned: addonsOf(uid) }); return true; }
    addonGrant(uid, ic, 'admin ' + me.name); J(200, { ok: true, owned: addonsOf(uid) }); return true; }
  if (p === '/api/aera/event/me') { const ev = DB.event; J(200, { event: evPub(ev), mine: evMine(ev, me.id), admin: await evMgr(me), signup: ev && ev.signups && ev.signups[String(me.id)] || null, signupOpen: !!(ev && ev.signupOpen !== false) }); return true; }
  if (p === '/api/aera/event/signup' && req.method === 'POST') { const b = await readJson(req); const r = evSignup(DB.event, me, b); J(r.error ? 409 : 200, r); return true; }
  if (p === '/api/aera/event/signup' && req.method === 'DELETE') { const ev = DB.event; if (ev && ev.signups) { delete ev.signups[String(me.id)]; save(); evBroadcast(); } J(200, { ok: true }); return true; }
  // event manager: full roster control on the website (drag & drop). Admins only.
  if (p === '/api/aera/event/roster' && req.method === 'GET') { if (!(await evMgr(me))) { J(403, { error: 'no access' }); return true; }
    const ev = DB.event; J(200, { event: ev ? Object.assign(evPub(ev), { split: ev.split, signupOpen: ev.signupOpen !== false, rev: ev.rev || 0 }) : null, status: evStatus(), signups: evSignupPub(ev) }); return true; }
  if (p === '/api/aera/event/roster' && req.method === 'POST') { if (!(await evMgr(me))) { J(403, { error: 'no access' }); return true; }
    const b = await readJson(req); if (evStale(b)) { J(409, { error: 'conflict', rev: DB.event.rev || 0 }); return true; }
    DB.event = b && b.clear ? null : evClean(b || {}, DB.event); save(); evRooms(); evBroadcast(); J(200, evSaveRes()); return true; }
  if (p === '/api/aera/event/start' && req.method === 'POST') { if (!(await evMgr(me))) { J(403, { error: 'no access' }); return true; } const b = await readJson(req); const r = evStart(b && b.delay); J(r.error ? 409 : 200, r); return true; }
  if (p === '/api/aera/event/stop' && req.method === 'POST') { if (!(await evMgr(me))) { J(403, { error: 'no access' }); return true; } if (DB.event) { DB.event.state = 'scheduled'; DB.event.t0 = null; DB.event.seed = null; save(); for (const r of ROOMS.values()) if (r.event) { r.state = 'lobby'; bcast(r, roomInfo(r)); } evBroadcast(); } J(200, { ok: true }); return true; }
  if (p === '/api/aera/event/status') { if (!(await evMgr(me))) { J(403, { error: 'no access' }); return true; } J(200, evStatus()); return true; }
    if (p === '/api/aera/studio') {
    const ids = (process.env.AERA_ADMIN_IDS || '').split(',').map(x => x.trim()).filter(Boolean);
    if (!ids.includes(String(me.id))) { J(403, { error: 'no access' }); return true; }
    J(200, { ok: true, name: me.name }); return true;
  }
  // AERA Wrapped (website only): what the server already knows about a player – activity from the live pings,
  // ranked, saved replays – plus the shift statistics and the numbers of the whole community. ?y=2027 = another year, e.g. "so far".
  if (p === '/api/aera/wrapped') { try { J(200, await wrapped(me, +u.searchParams.get('y') || 0)); } catch (e) { console.warn('wrapped', e.message); J(500, { error: 'not available' }); } return true; }
  if (p === '/api/aera/me') { const e = DB.users[me.id]; J(200, { user: { id: me.id, name: me.name, avatar: me.avatar }, ranked: Object.fromEntries(Object.keys(QUEUES).map(q => [q, qPub(e && e.q[q])])) }); return true; }
  if (p === '/api/aera/ranked/start' && req.method === 'POST') {
    const b = await readJson(req); const q = String(b.q || '');
    if (!QUEUES[q]) { J(400, { error: 'unknown queue' }); return true; }
    const now = Date.now();
    for (const [id, r] of Object.entries(DB.runs)) if (now - r.at > 3 * 3600e3) delete DB.runs[id];
    if (Object.values(DB.runs).filter(r => r.user === me.id && now - r.at < 3 * 3600e3).length >= 3) { J(429, { error: 'Too many open ranked shifts – finish one first.' }); return true; }
    const id = crypto.randomBytes(9).toString('base64url'), seed = (week() * 7919 + SEED[q]) >>> 0;
    DB.runs[id] = { user: me.id, q, seed, at: now }; save();
    J(200, { run: id, seed, len: SHIFT, week: week() }); return true;
  }
  if (p === '/api/aera/ranked/submit' && req.method === 'POST') {
    const b = await readJson(req), run = DB.runs[String(b.run || '')];
    if (!run || run.user !== me.id) { J(400, { error: 'This ranked shift is unknown or already counted.' }); return true; }
    const s = b.stats || {}; s.q = b.q; s.seed = b.seed; s.t = +b.t; s.score = +b.score;
    const why = check(run, s, Date.now()); delete DB.runs[b.run];
    if (why.length) { save(); console.warn('ranked rejected', me.name, why.join(',')); J(400, { error: 'The shift could not be counted (' + why.join(', ') + ').' }); return true; }
    const e = userEntry(me), q = e.q[run.q] || (e.q[run.q] = { r: 0, n: 0, best: 0, hist: [] });
    const P = perf(run.q, s), before = q.n >= PLACEMENT ? Math.round(q.r) : null;
    q.n++; q.r = q.n <= PLACEMENT ? ((q.r * (q.n - 1)) + P) / q.n : q.r + 0.2 * (P - q.r);
    q.best = Math.max(q.best || 0, s.score); q.hist.push({ d: new Date().toISOString().slice(0, 10), p: P, s: s.score, r: Math.round(q.r) }); if (q.hist.length > 50) q.hist.shift();
    save();
    const pub = qPub(q), place = pub.rating == null ? null : Object.values(DB.users).filter(x => x.q[run.q] && x.q[run.q].n >= PLACEMENT && x.q[run.q].r > q.r).length + 1;
    J(200, { perf: P, before, ...pub, place }); return true;
  }
  J(404, { error: 'Not found' }); return true;
}

// ---------------- AERA Wrapped ----------------
// Years in German time: both the turn of the year and 1 December are in winter time (UTC+1).
// The live pings (DB.act) count without a year. That is right for 2026, the first season; every later year comes from the shift statistics.
const SEASON1 = 2026, SEASON1_END = Date.UTC(SEASON1 + 1, 0, 1) - 36e5;
const yearOf = t => new Date(t + 36e5).getUTCFullYear(), rpYear = r => yearOf(r.t0 || r.t);
// the edition on the page: from 1 December on the current year, before that the year before
const wrapYear = (now = Date.now()) => { const d = new Date(now + 36e5); return Math.max(SEASON1, d.getUTCFullYear() - (d.getUTCMonth() === 11 ? 0 : 1)); };
const actSeason1 = a => a.y26 ? Object.assign({ first: a.first }, a.y26) : a.first < SEASON1_END ? a : null;
const nameOf = id => { for (const X of [DB.act, DB.users, DB.seen]) if (X && X[id] && X[id].name) return X[id].name; return ''; };
async function wrapped(me, want) {
  const id = String(me.id), edition = wrapYear(); let has = []; try { has = await SHIFTS.years(id); } catch (_) {}
  const years = [...new Set([...(DB.act && DB.act[id] && actSeason1(DB.act[id]) ? [SEASON1] : []), ...has, edition])].filter(y => y >= SEASON1).sort();
  const y = years.includes(want) ? want : edition, old = y === SEASON1, play = has.includes(y) ? await SHIFTS.view(id, y) : null, sum = await SHIFTS.community(y);
  // one entry per player of that year: minutes, shifts and (first season) the rest of the live pings
  const all = old ? Object.entries(DB.act || {}).map(([k, a]) => [k, actSeason1(a)]).filter(([, a]) => a && a.shifts > 0) : Object.entries(sum ? sum.p : {}).map(([k, v]) => [k, { min: v[0], shifts: v[1] }]).filter(([, a]) => a.shifts > 0);
  const tot = { players: all.length, min: 0, shifts: 0, mp: 0, apts: {} };
  for (const [, a] of all) { tot.min += a.min || 0; tot.shifts += a.shifts || 0; tot.mp += a.mp || 0;
    for (const [k, n] of Object.entries(a.apts || {})) tot.apts[k] = (tot.apts[k] || 0) + n; }
  if (!old && sum) { tot.mp = sum.kind.mp || 0; tot.apts = sum.apt; }
  const top = o => Object.entries(o || {}).sort((x, y) => y[1] - x[1]);
  const since = !old ? Date.UTC(y, 0, 1) - 36e5 : all.length ? Math.min(...all.map(([, a]) => a.first || Date.now())) : null;
  const community = { players: tot.players, hours: Math.round(tot.min / 60), shifts: tot.shifts, mpShare: tot.shifts ? Math.round(100 * tot.mp / tot.shifts) : 0,
    airports: top(tot.apts).slice(0, 5).map(([apt, n]) => ({ apt, shifts: n })), since };
  if (sum) { const n = Object.keys(sum.p).length; community.play = { players: n, shifts: Object.values(sum.p).reduce((s, v) => s + v[1], 0) };
    if (n >= 5) Object.assign(community.play, { mode: sum.mode, cmd: sum.cmd, gr: sum.gr, kind: sum.kind, apt: sum.apt }); }   // with fewer players the sums would tell too much about each of them
  const out = { year: y, edition, years, stats: has, user: { name: me.name, avatar: me.avatar || '' }, community, since, me: null };
  let a = old && DB.act && DB.act[id] ? actSeason1(DB.act[id]) : null;
  if ((!a || !a.shifts) && play) { const n = k => Object.values(play.mode).reduce((s, m) => s + (m[k] || 0), 0), mp = play.kind.mp || 0; a = { first: play.from, min: n('r') / 60, shifts: n('n'), solo: n('n') - mp, mp, apts: Object.fromEntries(play.apt) }; }
  if (!a || !a.shifts) return out;
  const mins = a.min || 0, apts = top(a.apts);
  // share of players with fewer minutes (ties count half) → "top x %"
  const rest = all.filter(([k]) => k !== id), below = rest.filter(([, x]) => (x.min || 0) < mins).length, same = rest.filter(([, x]) => (x.min || 0) === mins).length;
  const pct = rest.length ? Math.max(1, Math.round(100 - 100 * (below + same / 2) / rest.length)) : 1;
  const ranked = {}; const e = DB.users && DB.users[id];
  for (const q of Object.keys(QUEUES)) { const x = e && e.q && e.q[q]; if (!x || !x.n) continue; const pub = qPub(x);
    const place = pub.rating == null ? null : Object.values(DB.users).filter(u => u.q && u.q[q] && u.q[q].n >= PLACEMENT && u.q[q].r > x.r).length + 1;
    const of = Object.values(DB.users).filter(u => u.q && u.q[q] && u.q[q].n >= PLACEMENT).length;
    ranked[q] = { name: QUEUES[q], shifts: x.n, best: x.best || 0, rating: pub.rating, rank: pub.rank, code: pub.code, lvl: pub.lvl, place, of, hist: (x.hist || []).slice(-24).map(h => h.r) }; }
  // people from the same rooms: names as they are today, only those who take part in the statistics themselves
  if (play) play.mates = play.mates.filter(x => nameOf(x[0]) && SHIFTS.has(x[0])).slice(0, 8).map(([k, n, min]) => [nameOf(k), n, min]);
  let rec = null; try { rec = await wrapReplays(id, y); } catch (e) { console.warn('wrapped', e.message); }
  out.me = { first: a.first || null, minutes: Math.round(mins), hours: Math.round(mins / 6) / 10, shifts: a.shifts, solo: a.solo || 0, mp: a.mp || 0,
    airports: apts.map(([apt, n]) => ({ apt, shifts: n })), topPct: pct, ranked,
    log: rec ? rec.log : ((DB.replays && DB.replays[id]) || []).filter(r => rpYear(r) === y).map(r => [r.t0 || r.t, Math.round(r.dur || 0)]), rec, play };
  return out;
}

// What the saved replays of one player add up to. Replay files are big, so every file is read once, without blocking the
// multiplayer relay (one file at a time, async), and its digest is kept in DATA_DIR/wrapped/<user>.json.
// Only the last 30 recordings stay on the server, so the sums of a year that is over are kept in <user>-<year>.json.
const WRAP_DIR = DATA_DIR ? path.join(DATA_DIR, 'wrapped') : path.join(os.tmpdir(), 'aera-wrapped'), WRAP_V = 1, WRAP_BUSY = new Map();
const gunzip = require('util').promisify(zlib.gunzip);
// typical number of seats per type (usual airline layouts) – only for the "people on board" estimate; freighters and unknown types are left out
const SEATS = { A318: 118, A319: 140, A320: 170, A321: 200, A19N: 140, A20N: 174, A21N: 210, A332: 260, A333: 290, A339: 290, A343: 280, A346: 300, A359: 300, A35K: 350, A388: 500, B733: 140, B734: 150, B737: 140, B738: 180, B739: 185, B37M: 160, B38M: 185, B39M: 190, B744: 370, B748: 364, B752: 200, B753: 230, B763: 240, B764: 245, B772: 310, B77W: 360, B788: 250, B789: 290, B78X: 320, BCS1: 110, BCS3: 145, CRJ7: 70, CRJ9: 90, CRJX: 100, DH8D: 76, AT45: 48, AT72: 70, AT75: 70, AT76: 70, E170: 72, E75L: 76, E75S: 76, E190: 100, E195: 118, E290: 104, E295: 132, RJ85: 95, RJ1H: 100, SU95: 98, F100: 100 };
const CARGO = new Set(['FDX', 'UPS', 'GEC', 'BCS', 'DHK', 'DHL', 'CLX', 'BOX', 'GTI', 'ABW', 'TAY', 'NPT', 'MPH', 'ABR', 'SWN', 'CKS', 'TGX']);
const bump = (o, k, n = 1) => { if (k) o[k] = (o[k] || 0) + n; };
const cut = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
function wrapDigest(R) {
  const d = { n: R.ac.length, dur: R.meta.dur, apt: R.meta.apt, mode: R.meta.mode, cs: R.meta.cs, score: R.meta.score, t0: R.meta.t0, room: !!R.meta.room, tx: 0, bad: 0, land: 0, nm: 0, peak: 0, pax: 0, heavy: 0, air: {}, typ: {}, dst: {} };
  for (const a of R.ac) { const al = /^[A-Z]{3}\d/.test(a.cs) ? a.cs.slice(0, 3) : ''; bump(d.air, al); bump(d.typ, a.type); if (a.wake === 'H' || a.wake === 'J') d.heavy++;
    if (!CARGO.has(al)) d.pax += Math.round((SEATS[a.type] || 0) * 0.8);
    for (const x of [a.adep, a.ades]) if (x && x !== R.meta.apt && /^[A-Z]{4}$/.test(x)) bump(d.dst, x); }
  for (const e of R.ev) { if (e[1] === 'atc') d.tx++; else if (e[1] === 'bad') d.bad++; else if (e[1] === 'good' && /landed|gelandet/i.test(e[2])) d.land++; }
  const last = [], bk = [], cnt = {};
  for (const q of R.p) { const l = last[q[0]], dt = l ? q[1] - l[1] : 0;
    if (l && dt > 0 && dt <= 30) { const y = (q[2] - l[2]) / 1e4 * 60, x = (q[3] - l[3]) / 1e4 * 60 * Math.cos(q[2] / 1e4 * Math.PI / 180), m = Math.hypot(x, y); if (m < 8) d.nm += m; }
    last[q[0]] = q; const b = q[1] / 5 | 0; if (bk[q[0]] !== b) { bk[q[0]] = b; cnt[b] = (cnt[b] || 0) + 1; } }
  for (const k in cnt) if (cnt[k] > d.peak) d.peak = cnt[k];
  d.nm = Math.round(d.nm); d.air = cut(d.air, 25); d.typ = cut(d.typ, 25); d.dst = cut(d.dst, 60); return d;
}
// the busiest shift as light-weight tracks (x / y in 1/1000 NM around the airport, t in s) for the playback and the share card
function wrapTracks(R) {
  const m = R.meta, c = Math.cos(m.lat0 * Math.PI / 180), xy = (la, lo) => [Math.round((lo - m.lon0) * 60 * c * 1000), Math.round((la - m.lat0) * 60 * 1000)];
  const T = R.ac.map(() => []); for (const q of R.p) T[q[0]].push(q);
  const ac = T.map((q, i) => { if (q.length < 6) return null; q.sort((a, b) => a[1] - b[1]); const st = Math.max(1, Math.ceil(q.length / 64)), o = [];
    for (let k = 0; k < q.length; k += st) o.push(q[k]); if (o[o.length - 1] !== q[q.length - 1]) o.push(q[q.length - 1]);
    return { cs: R.ac[i].cs, ty: R.ac[i].type, p: o.map(k => [k[1], ...xy(k[2] / 1e4, k[3] / 1e4), k[4]]) }; }).filter(Boolean).sort((a, b) => b.p.length - a.p.length).slice(0, 70);
  return { apt: m.apt, cs: m.cs, mode: m.mode, dur: m.dur, t0: m.t0, ac, rwy: m.rwy.map(r => [...xy(r[1], r[2]), ...xy(r[3], r[4])]), foot: m.foot.slice(0, 120).map(q => xy(q[0], q[1])) };
}
const wrapFile = (id, y) => path.join(WRAP_DIR, id.replace(/[^\w-]/g, '') + (y ? '-' + y : '') + '.json');
// recording rid is deleted: add its year up again. When recordings of that year were already pushed out, their numbers are only in the year file: then
// only the tracks go, if they are his. The file of the running year is made again from the recordings that are left
function wrapForget(id, y, rid) { const f = wrapFile(id, y); try { fs.unlinkSync(wrapFile(id)); } catch (_) {}
  try { const K = JSON.parse(fs.readFileSync(f, 'utf8')), left = ((DB.replays && DB.replays[id]) || []).filter(r => rpYear(r) === y).length;
    if (K.v === WRAP_V && K.rec && K.rec.shifts > left) { if (K.rec.tracks && K.rec.tracks.id === rid) { K.rec.tracks = null; fs.writeFileSync(f, JSON.stringify(K)); } return; } } catch (_) {}
  try { fs.unlinkSync(f); } catch (_) {} }
// the numbers of finished years that came from recordings go together with the shift statistics
function wrapClear(id) { const a = id.replace(/[^\w-]/g, '') + '-'; try { for (const f of fs.readdirSync(WRAP_DIR)) if (f.startsWith(a) && /^\d{4}\.json$/.test(f.slice(a.length))) fs.unlinkSync(path.join(WRAP_DIR, f)); } catch (_) {} }
function wrapReplays(id, y, list) { const k = id + ' ' + y; if (WRAP_BUSY.has(k)) return WRAP_BUSY.get(k); const pr = wrapRun(id, y, list).finally(() => WRAP_BUSY.delete(k)); WRAP_BUSY.set(k, pr); return pr; }
async function wrapRun(id, y, list) {
  const over = y < yearOf(Date.now()); if (over) { try { const K = JSON.parse(await fs.promises.readFile(wrapFile(id, y), 'utf8')); if (K.v === WRAP_V) return K.rec; } catch (_) {} }
  const every = list || (DB.replays && DB.replays[id]) || [], L = every.filter(r => rpYear(r) === y).slice(0, REPLAY_KEEP + 1); if (!L.length) return null;
  const file = wrapFile(id); let C = null;
  try { C = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch (_) {}
  if (!C || C.v !== WRAP_V) C = { v: WRAP_V, d: {}, tr: null };
  const d = {}, keep = {}; let ch = false; for (const r of every) if (C.d[r.id]) keep[r.id] = C.d[r.id];
  const read = async r => { const R = JSON.parse((await gunzip(await fs.promises.readFile(rpFile(r.id)))).toString()); await new Promise(k => setImmediate(k)); return R; };
  for (const r of L) { if (C.d[r.id]) { d[r.id] = C.d[r.id]; continue; } try { d[r.id] = wrapDigest(await read(r)); ch = true; } catch (_) {} }
  const ids = Object.keys(d); if (!ids.length) return null;
  const busy = ids.reduce((b, k) => d[k].n > d[b].n ? k : b, ids[0]); let tr = C.tr && C.tr.id === busy ? C.tr : null;
  if (!tr) { try { tr = Object.assign({ id: busy }, wrapTracks(await read({ id: busy }))); ch = true; } catch (_) {} }
  Object.assign(keep, d); if (ch || Object.keys(keep).length !== Object.keys(C.d).length) { try { await fs.promises.mkdir(WRAP_DIR, { recursive: true }); await fs.promises.writeFile(file, JSON.stringify({ v: WRAP_V, d: keep, tr })); } catch (e) { console.warn('wrapped cache', e.message); } }
  const S = ids.map(k => d[k]), sum = k => S.reduce((n, x) => n + (x[k] || 0), 0), merge = k => { const o = {}; for (const x of S) for (const [a, n] of Object.entries(x[k])) bump(o, a, n); return o; };
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n), pos = {}, dst = merge('dst'), air = merge('air');
  for (const x of S) { const k = x.mode === 'ctr' ? 'CTR' : (String(x.cs).split('_').pop() || ''); bump(pos, ({ INT: 'APP', FIN: 'APP', DIR: 'APP', ARR: 'APP', RHN: 'CTR', TC: 'CTR' })[k] || (['DEL', 'GND', 'TWR', 'APP', 'DEP', 'CTR'].includes(k) ? k : x.mode === 'twr' ? 'TWR' : 'APP')); }
  const B = d[busy], best = S.reduce((b, x) => x.score > b.score ? x : b, S[0]), long = S.reduce((b, x) => x.dur > b.dur ? x : b, S[0]);
  const rec = { log: L.map(r => [r.t0 || r.t, Math.round(r.dur || 0)]), shifts: S.length, aircraft: sum('n'), tx: sum('tx'), bad: sum('bad'), clean: S.filter(x => !x.bad).length, land: sum('land'), nm: sum('nm'), pax: sum('pax'), heavy: sum('heavy'), peak: Math.max(...S.map(x => x.peak)),
    airlines: top(air, 5), airlineCount: Object.keys(air).length, types: top(merge('typ'), 5), routes: top(dst, 5), airports: Object.keys(dst).length, pos: top(pos, 6),
    busiest: { n: B.n, peak: B.peak, cs: B.cs, apt: B.apt, t: B.t0, tx: B.tx, dur: B.dur, mp: B.room }, best: { score: best.score, cs: best.cs, t: best.t0 }, longest: { dur: long.dur, cs: long.cs }, tracks: tr };
  if (over) { try { await fs.promises.mkdir(WRAP_DIR, { recursive: true }); await fs.promises.writeFile(wrapFile(id, y), JSON.stringify({ v: WRAP_V, rec })); } catch (e) { console.warn('wrapped cache', e.message); } }
  return rec;
}

// ---------------- multiplayer rooms (WebSocket relay) ----------------
// The host's game runs the simulation; the server only passes messages within a room. Max. 6 controllers per room.
const ROOMS = new Map();
const ROOM_MAX = 10;   // Tower + Radar: e.g. DEL, GND, TWR, ARR, DEP, CTR – plus the Frankfurt split (WA_GND, EA_GND, N_TWR, S_TWR)
const BOOT = crypto.randomBytes(4).toString('hex');   // changes with every server start – clients can tell a restart from a network drop   // code -> { code, host, cfg, state, members: Map(id -> { ws, user, pos }) }
const code6 = () => { let c; do { c = Array.from(crypto.randomBytes(5), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); } while (ROOMS.has(c)); return c; };
// Frankfurt split seats (0.17.0.1): N_TWR/S_TWR (TWRN/TWRS) and WA_GND/EA_GND (GNDW/GNDE). A split seat and its whole
// position (TWR / GND) exclude each other.
const POSOK = ['DEL', 'GND', 'TWR', 'RHN', 'CTR', 'APP', 'ARR', 'DEP', 'DIR', 'TWRN', 'TWRS', 'GNDW', 'GNDE', 'GNDC', 'GNDA1', 'GNDA2', 'GNDA3'];   // GNDC: Heathrow 2_GND (0.17.6) · DIR: Director (0.18.25) · GNDA1-3: München Apron 1/2/3 (0.18.17)
const SUBG = { TWRN: 'TWR', TWRS: 'TWR', GNDW: 'GND', GNDE: 'GND', GNDC: 'GND', GNDA1: 'GND', GNDA2: 'GND', GNDA3: 'GND' };
function blockSet(list) { const t = new Set(list); for (const p of list) { if (SUBG[p]) t.add(SUBG[p]); for (const [k, g] of Object.entries(SUBG)) if (p === g) t.add(k); } return t; }
function roomInfo(r) { return { t: 'room', event: !!r.event, code: r.code, host: r.host, state: r.state, cfg: r.cfg, members: [...r.members.values()].map(m => ({ id: m.user.id, name: m.user.name, avatar: m.user.avatar, pos: m.pos || [] })) }; }
function bcast(r, msg, except) { const s = JSON.stringify(msg); for (const m of r.members.values()) if (m.ws !== except && m.ws.readyState === 1) m.ws.send(s); }
// who sits together in a running room, sampled twice a minute and only kept in memory: code → [{ ids, from, to }]. The shift
// statistics use it for the people somebody worked with (their names are never part of a record).
const ROOMLOG = new Map(), ROOMSTEP = 30e3;
setInterval(() => { const now = Date.now();
  for (const r of ROOMS.values()) { if (r.state !== 'run') continue; const ids = [...r.members.values()].filter(m => !m.away).map(m => String(m.user.id)).sort(); if (!ids.length) continue;
    const L = ROOMLOG.get(r.code) || []; if (!L.length) ROOMLOG.set(r.code, L); const l = L[L.length - 1], near = l && now - l.to < 3 * ROOMSTEP;
    if (near) l.to = now; if (!near || l.ids.join() !== ids.join()) L.push({ ids, from: now, to: now }); }
  for (const [c, L] of ROOMLOG) if (now - L[L.length - 1].to > 26 * 36e5) ROOMLOG.delete(c); }, ROOMSTEP).unref();
// → [[user id, minutes together]] for a multiplayer record of user "id"; less than three minutes is not a shared shift
function roomMates(id, r, now) {
  if (r.kind !== 'mp' || !r.room) return []; const off = Math.abs(now - r.t1) < 5 * 60e3 ? now - r.t1 : 0, a = r.t0 + off - ROOMSTEP, b = r.t1 + off + ROOMSTEP, n = {};   // the PC's clock may be a little off
  for (const s of ROOMLOG.get(r.room) || []) { const ms = Math.min(b, s.to) - Math.max(a, s.from); if (ms > 0 && s.ids.includes(id)) for (const x of s.ids) if (x !== id) n[x] = (n[x] || 0) + ms / 6e4; }
  return Object.entries(n).filter(x => x[1] >= 3);
}
function leave(ws) {
  const r = ws.room && ROOMS.get(ws.room); ws.room = null; if (!r) return;
  r.members.delete(ws.user.id);
  if (r.event) { if (r.host === ws.user.id && r.state === 'run') r.state = 'lobby'; bcast(r, roomInfo(r)); return; }   // event rooms stay open for the whole event
  if (r.host === ws.user.id || !r.members.size) { bcast(r, { t: 'closed', why: 'host left' }); for (const m of r.members.values()) m.ws.room = null; ROOMS.delete(r.code); return; }
  bcast(r, roomInfo(r));
}
function attach(server) {
  let WSS;
  try { WSS = require('ws').WebSocketServer; } catch { console.warn('AERA multiplayer: package "ws" missing'); return; }
  const wss = new WSS({ noServer: true, perMessageDeflate: { threshold: 512 }, maxPayload: 1 << 20 }); WSS_ALL = wss;
  try { evRooms(); } catch (e) { console.warn('event rooms', e.message); }
  const STRIPS = require('./aera-strips-relay')({ WebSocketServer: WSS, readToken, gate: onlineGate, sign, ipOf });   // flight strips on a tablet
  server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {});
    let u; try { u = new URL(req.url, 'http://x'); } catch { sock.destroy(); return; }   // "GET //" is no valid address and must not end the server
    if (u.pathname === '/aera/strips/ws') { STRIPS.upgrade(req, sock, head); return; }
    if (u.pathname !== '/aera/ws') { sock.destroy(); return; }
    const user = readToken(u.searchParams.get('token') || '');
    if (!user) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); sock.destroy(); return; }
    // 0.19.0: beta role + release build; a blocked game still connects and gets a readable error for every room action
    onlineGate(user, { ver: u.searchParams.get('ver') || '', build: u.searchParams.get('build') || '' }).catch(e => { console.warn('ws gate', e.message); return null; })
      .then(block => { if (sock.destroyed) return; wss.handleUpgrade(req, sock, head, ws => { ws.user = user; ws.alive = true; ws.block = block; wss.emit('connection', ws); }); });
  });
  wss.on('connection', ws => {
    ws.on('pong', () => { ws.alive = true; });
    ws.send(JSON.stringify({ t: 'hello', boot: BOOT, me: { id: ws.user.id, name: ws.user.name, avatar: ws.user.avatar } }));
    if (DB.event && (evMine(DB.event, ws.user.id) || ADMINS().includes(String(ws.user.id)))) ws.send(JSON.stringify({ t: 'event', ev: evPub(DB.event) }));
    const onMessage = buf => {
      let m; try { m = JSON.parse(buf); } catch { return; }
      if (!m || typeof m !== 'object') return;
      const r = ws.room && ROOMS.get(ws.room);
      if (ws.block && ['create', 'join', 'resume', 'list'].includes(m.t)) { ws.send(JSON.stringify({ t: 'err', e: ws.block.reason === 'update' ? 'update' : 'access' })); return; }
      if (m.t === 'create') {
        if (m.cfg && !aptOk(m.cfg.apt, ws.user)) { ws.send(JSON.stringify({ t: 'err', e: 'airport' })); return; }   // 0.19.0: only AERA airports and owned add-ons
        { const want0 = String(m.restore || '').toUpperCase().trim(); const er = ROOMS.get(want0); if (er && er.event) { ws.send(JSON.stringify({ t: 'err', e: 'room' })); return; } }
        leave(ws); let c = code6();
        // after a server restart the host brings its room back with the same code, guests then resume into it
        const want = String(m.restore || '').toUpperCase().trim(); if (/^[A-Z0-9]{5}$/.test(want) && !ROOMS.has(want)) c = want;
        const room = { code: c, host: ws.user.id, cfg: m.cfg || {}, state: m.restore && m.state === 'run' ? 'run' : 'lobby', members: new Map() };
        room.members.set(ws.user.id, { ws, user: ws.user, pos: (Array.isArray(m.pos) ? m.pos.slice(0, 3) : ['TWR']).filter(x => seatOk(room, ws.user, x)) });
        if (Array.isArray(m.pos) && m.pos.some(x => !seatOk(room, ws.user, x))) ws.send(JSON.stringify({ t: 'err', e: 'addon', addon: 'LKAA' }));
        ROOMS.set(c, room); ws.room = c; ws.send(JSON.stringify(roomInfo(room))); return;
      }
      if (m.t === 'list') {   // public rooms anyone can join (the host ticked "public")
        const L = [];
        for (const x of ROOMS.values()) {
          if (x.event || !x.cfg || !x.cfg.pub || x.members.size >= ROOM_MAX) continue;
          const h = x.members.get(x.host);
          L.push({ code: x.code, host: h ? h.user.name : '', mode: x.cfg.mode || 'TWR', apt: x.cfg.apt || '', ver: x.cfg.ver || '', state: x.state, n: x.members.size, max: ROOM_MAX, taken: [...x.members.values()].flatMap(y => y.pos || []) });
          if (L.length >= 40) break;
        }
        ws.send(JSON.stringify({ t: 'rooms', L })); return;
      }
      if (m.t === 'join') {
        const room = ROOMS.get(String(m.code || '').toUpperCase().trim());
        if (!room) { ws.send(JSON.stringify({ t: 'err', e: 'room' })); return; }
        if (room.event) {
          const allowed = room.allow && room.allow.has(String(ws.user.id)); if (!allowed && !ADMINS().includes(String(ws.user.id))) { ws.send(JSON.stringify({ t: 'err', e: 'event' })); return; }
          leave(ws); room.members.delete(String(ws.user.id)); const taken = new Set([...room.members.values()].flatMap(x => x.pos || []));
          const want = allowed ? room.allow.get(String(ws.user.id)) : []; room.members.set(ws.user.id, { ws, user: ws.user, pos: want.filter(x => !taken.has(x)) }); ws.room = room.code; bcast(room, roomInfo(room)); return;
        }
        if (room.members.size >= ROOM_MAX && !room.members.has(ws.user.id)) { ws.send(JSON.stringify({ t: 'err', e: 'full' })); return; }
        if (m.ver && room.cfg.ver && m.ver !== room.cfg.ver) { ws.send(JSON.stringify({ t: 'err', e: 'version', need: room.cfg.ver })); return; }
        leave(ws); room.members.set(ws.user.id, { ws, user: ws.user, pos: [] }); ws.room = room.code; bcast(room, roomInfo(room)); return;
      }
      if (m.t === 'resume') {   // reconnect after a dropped connection (Railway closes WebSockets after ~15 min): take the seat back
        const room = ROOMS.get(String(m.code || '').toUpperCase().trim()); let me = room && room.members.get(ws.user.id);
        if (room && !me && room.event && !(room.allow && room.allow.has(String(ws.user.id))) && !ADMINS().includes(String(ws.user.id))) { ws.send(JSON.stringify({ t: 'err', e: 'event' })); return; }
        if (room && !me && room.members.size < ROOM_MAX) {   // room was brought back by the host after a restart: take your seat again
          const taken = blockSet([...room.members.values()].flatMap(x => x.pos || []));
          me = { ws, user: ws.user, pos: (Array.isArray(m.pos) ? m.pos : []).filter(x => POSOK.includes(x) && !taken.has(x) && seatOk(room, ws.user, x)) }; room.members.set(ws.user.id, me);
        }
        if (!me) { ws.send(JSON.stringify({ t: 'err', e: 'room' })); return; }
        const old = me.ws; me.ws = ws; me.away = 0; ws.room = room.code; if (old && old !== ws) { old.room = null; try { old.close(); } catch {} }
        bcast(room, roomInfo(room)); return;
      }
      if (!r) return;
      if (m.t === 'leave') { leave(ws); ws.send(JSON.stringify({ t: 'left' })); return; }
      if (m.t === 'pos') { const me = r.members.get(ws.user.id); const want = (Array.isArray(m.pos) ? m.pos : []).filter(x => POSOK.includes(x));   // CTR/APP: "Center × Approach" rooms
        // a position belongs to one controller only
        const taken = blockSet([...r.members.values()].filter(x => x !== me).flatMap(x => x.pos || []));
        me.pos = want.filter(x => !taken.has(x) && seatOk(r, ws.user, x)); if (want.some(x => !seatOk(r, ws.user, x))) ws.send(JSON.stringify({ t: 'err', e: 'addon', addon: 'LKAA' })); bcast(r, roomInfo(r)); return; }
      if (m.t === 'cfg' && r.host === ws.user.id && m.cfg && !aptOk(m.cfg.apt, ws.user)) { ws.send(JSON.stringify({ t: 'err', e: 'airport' })); return; }
      if (m.t === 'cfg' && r.host === ws.user.id) { r.cfg = Object.assign(r.cfg, m.cfg || {}); bcast(r, roomInfo(r)); return; }
      if (m.t === 'host' && r.host === ws.user.id) { const k = r.members.get(String(m.id)); if (k && r.state !== 'run') { r.host = k.user.id; bcast(r, roomInfo(r)); } return; }   // hand the room to another member (Tower + Radar: the tower runs the shift)
      if (m.t === 'state' && r.host === ws.user.id) { r.state = m.state === 'run' ? 'run' : 'lobby'; bcast(r, roomInfo(r)); return; }
      if (m.t === 'kick' && r.host === ws.user.id) { const k = r.members.get(String(m.id)); if (k && k.ws !== ws) { k.ws.send(JSON.stringify({ t: 'closed', why: 'kicked' })); leave(k.ws); } return; }
      if (m.t === 'to') {   // relay: to = 'all' | 'host' | user id
        const out = JSON.stringify({ t: 'msg', from: ws.user.id, d: m.d });
        if (m.to === 'all') { for (const x of r.members.values()) if (x.ws !== ws && x.ws.readyState === 1) x.ws.send(out); }
        else { const x = r.members.get(m.to === 'host' ? r.host : String(m.to)); if (x && x.ws.readyState === 1) x.ws.send(out); }
      }
    };
    ws.on('message', buf => { try { onMessage(buf); } catch (e) { console.warn('ws message', e.message); } });   // a malformed message must not end the server
    ws.on('close', () => {   // keep the seat for 60 s – the client reconnects and resumes
      const r = ws.room && ROOMS.get(ws.room); const me = r && r.members.get(ws.user.id);
      if (!me || me.ws !== ws) return;
      me.away = Date.now();
      setTimeout(() => { const r2 = ROOMS.get(r.code); const m2 = r2 && r2.members.get(ws.user.id); if (m2 && m2.ws === ws) leave(ws); }, 60000).unref();
    });
    ws.on('error', () => {});
  });
  setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch {} } }, 25000).unref();
  // deploy / restart (Railway sends SIGTERM): tell everyone why the room ends, save ranked data, then exit
  process.once('SIGTERM', () => {
    const msg = JSON.stringify({ t: 'closed', why: 'restart' });
    for (const ws of wss.clients) { try { ws.send(msg); } catch {} }
    try { if (dirty && FILE) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(DB)); fs.renameSync(FILE + '.tmp', FILE); } } catch {}
    try { SHIFTS.flush(); } catch {}
    setTimeout(() => { try { SHIFTS.flush(); } catch {} process.exit(0); }, 600);   // what came in since then
  });
  console.log('AERA multiplayer ready on /aera/ws');
}

// /admin/event (admin login on the website, no Discord admin id needed) and /admin/aktiv notes
const evAdmin = {
  roster: () => { const ev = DB.event; return { event: ev ? Object.assign(evPub(ev), { split: ev.split, signupOpen: ev.signupOpen !== false, rev: ev.rev || 0 }) : null, status: evStatus(), signups: evSignupPub(ev) }; },
  save: b => { if (evStale(b)) return { error: 'conflict', rev: DB.event.rev || 0 }; DB.event = b && b.clear ? null : evClean(b || {}, DB.event); save(); evRooms(); evBroadcast(); return evSaveRes(); },
  start: delay => evStart(delay),
  stop: () => { if (DB.event) { DB.event.state = 'scheduled'; DB.event.t0 = null; DB.event.seed = null; save(); for (const r of ROOMS.values()) if (r.event) { r.state = 'lobby'; bcast(r, roomInfo(r)); } evBroadcast(); } return { ok: true }; },
};
const betaNotes = () => DB.betaNotes || {};
function betaNoteSet(id, note, keep, by) {
  id = String(id || '').replace(/\D/g, ''); if (!id) return { error: 'id' };
  const N = DB.betaNotes || (DB.betaNotes = {}); note = String(note || '').slice(0, 300); keep = !!keep;
  if (!note && !keep) delete N[id]; else N[id] = { note, keep, by: String(by || '').slice(0, 60), t: Date.now() };
  save(); return { ok: true, note: N[id] || null };
}
module.exports = { wrapYear, evMgr, evAdmin, betaNotes, betaNoteSet, handle, attach, liveAdmin, seen, betaActivity, perf, rankOf, check, makeToken, readToken, sttStats: () => STT_STATS, nluStats: () => NLU_STATS };
