'use strict';
// Kundenbereich: /kunde/<Link> für Kunden, /admin/kunden für das Studio.
// Vorschau und Original sind getrennt: Der Browser im Admin rechnet die Vorschau klein und brennt das Wasserzeichen ein.
// Das Original liegt nur auf dem Volume und geht erst raus, wenn der Kunde freigeschaltet ist (nach der Zahlung).
//   AERA_DATA_DIR/kunden/index.json      Kunden, Einträge, Passwort-Hashes
//   AERA_DATA_DIR/kunden/<id>/<datei>    Vorschauen und Originale unter Zufallsnamen
//   KUNDEN_USERS   Admin-Logins mit Zugriff, Komma getrennt (Standard: kontakt@aerastudios.de)
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { pipeline } = require('stream/promises');

const DATA_DIR = process.env.AERA_DATA_DIR || '', MOCK = process.env.MOCK === '1', SAFE = !!DATA_DIR || MOCK;
const DIR = path.join(DATA_DIR || path.join(os.tmpdir(), 'aera-kunden'), 'kunden'), FILE = path.join(DIR, 'index.json');
const USERS = (process.env.KUNDEN_USERS || 'kontakt@aerastudios.de').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const MAX = 500e6, KEEP_FREE = 100e6, HOURS = 12;   // größte Datei, Reserve für die Spieldaten auf demselben Volume, Dauer einer Anmeldung
const PV = { 'image/webp': 'img', 'image/jpeg': 'img', 'video/mp4': 'video', 'video/webm': 'video' };

let DB = { kunden: [] };
try { DB = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { console.error('kunden index', e.message); try { fs.copyFileSync(FILE, FILE + '.kaputt-' + Date.now()); } catch { } } }
function save() { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(DB)); fs.renameSync(FILE + '.tmp', FILE); }

const err = (status, m) => Object.assign(new Error(m), { status });
const rid = (n, abc = 'abcdefghjkmnpqrstuvwxyz23456789') => Array.from({ length: n }, () => abc[crypto.randomInt(abc.length)]).join('');
const newPw = () => [rid(4), rid(4), rid(4)].join('-');
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, n);
const hash = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => e ? no(e) : ok(k.toString('hex'))));
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
const over = k => !!k.until && k.until < today();
const byId = id => { const k = DB.kunden.find(x => x.id === id); if (!k) throw err(404, 'Diesen Kunden gibt es nicht mehr.'); return k; };
const at = (k, f) => path.join(DIR, k.id, f);
const free = () => { try { const s = fs.statfsSync(fs.existsSync(DIR) ? DIR : os.tmpdir()); return s.bavail * s.bsize; } catch { return Infinity; } };
const drop = (k, x) => { if (x) fs.rm(at(k, x.f), { force: true }, () => { }); };
const origs = k => k.items.filter(i => i.orig);
const setPw = async k => { const pw = newPw(); k.salt = crypto.randomBytes(16).toString('hex'); k.hash = await hash(pw, k.salt); return pw; };

/* ---------- Hochladen: direkt auf die Platte, Prüfsumme gleich mitrechnen (das ZIP braucht sie) ---------- */
async function receive(req, k) {
  const len = +req.headers['content-length'] || 0; if (len > MAX) throw err(413, 'Die Datei ist größer als 500 MB.'); if (free() - len < KEEP_FREE) throw err(507, 'Auf dem Server ist zu wenig Platz. Lösch alte Kunden oder vergrößere das Volume bei Railway.');
  fs.mkdirSync(path.join(DIR, k.id), { recursive: true }); const f = rid(20), file = at(k, f); let size = 0, crc = 0;
  try {
    await pipeline(req, async function* (src) { for await (const c of src) { size += c.length; if (size > MAX) throw err(413, 'Die Datei ist größer als 500 MB.'); crc = zlib.crc32(c, crc); yield c; } }, fs.createWriteStream(file));
    if (!size || (len && size !== len)) throw err(400, 'Die Datei kam nicht vollständig an.');
  } catch (e) { fs.rm(file, { force: true }, () => { }); throw e; }
  return { f, size, crc };
}
const fileName = s => str(s, 160).replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '') || 'Datei';

/* ---------- Admin ---------- */
const show = k => ({ id: k.id, slug: k.slug, name: k.name, title: k.title, text: k.text, lang: k.lang, until: k.until, over: over(k), frei: !!k.frei, freiAt: k.freiAt || 0, created: k.created, seen: k.seen || 0, last: k.last || 0,
  items: k.items.map(i => ({ id: i.id, title: i.title, kind: i.kind, w: i.w, h: i.h, pv: i.pv ? i.pv.size : 0, orig: i.orig ? { name: i.orig.name, size: i.orig.size, dl: i.orig.dl || 0 } : null })) });
const apply = (k, b) => { if ('name' in b) k.name = str(b.name, 80) || k.name; if ('title' in b) k.title = str(b.title, 120); if ('text' in b) k.text = str(b.text, 1500); if ('lang' in b) k.lang = b.lang === 'en' ? 'en' : 'de'; if ('until' in b) k.until = /^\d{4}-\d\d-\d\d$/.test(b.until) ? b.until : ''; };

async function admin(req, res, u, p, send, readJson, user) {
  if (!MOCK && !USERS.includes(user)) throw err(403, 'Den Kundenbereich sieht nur ' + USERS.join(' und ') + '. Melde dich damit an.');
  const m = p.match(/^\/api\/kunden(?:\/([a-z0-9]+))?(?:\/([a-z]+))?(?:\/([a-z0-9]+))?$/); if (!m) throw err(404, 'not found'); const [, id, what, item] = m;
  if (req.method === 'GET') {
    if (!id) return send(res, 200, { ok: SAFE, free: free(), kunden: DB.kunden.map(show) });
    const k = byId(id), i = k.items.find(x => x.id === item); if (!i) throw err(404, 'not found');
    if (what === 'v' && i.pv) return stream(res, at(k, i.pv.f), { 'Content-Type': i.pv.type, 'Content-Length': i.pv.size, 'Cache-Control': 'private, max-age=600' });
    throw err(404, 'not found');
  }
  if (!SAFE) throw err(409, 'Auf Railway fehlt das Volume (AERA_DATA_DIR). Ohne das wären die Dateien nach dem nächsten Deploy weg.');
  if (req.method === 'PUT' && id && what === 'datei') {   // ?art=vorschau | original, &item=… hängt das Original an eine Vorschau
    const k = byId(id), q = u.searchParams, art = q.get('art'), type = String(req.headers['content-type'] || '').split(';')[0], pv = art === 'vorschau';
    if (pv && !PV[type]) throw err(415, 'Dieses Vorschauformat geht nicht.'); if (k.items.length >= 300) throw err(409, 'Mehr als 300 Einträge gehen nicht.');
    const got = await receive(req, k); if (!DB.kunden.includes(k)) { drop(k, got); throw err(404, 'Diesen Kunden gibt es nicht mehr.'); }
    let i = k.items.find(x => x.id === q.get('item')); if (!i) { i = { id: rid(12), title: str(q.get('title'), 120), kind: pv ? PV[type] : 'file' }; k.items.push(i); }
    if (pv) { drop(k, i.pv); i.kind = PV[type]; i.pv = { f: got.f, size: got.size, type }; i.w = Math.min(9999, Math.max(1, +q.get('w') || 1600)); i.h = Math.min(9999, Math.max(1, +q.get('h') || 1000)); }
    else { drop(k, i.orig); i.orig = { ...got, name: fileName(q.get('name')) }; }
    save(); return send(res, 200, { item: i.id, kunde: show(k) });
  }
  if (req.method !== 'POST') throw err(405, 'not allowed');
  const b = await readJson(req).catch(() => ({}));
  if (!id) {
    if (!str(b.name, 80)) throw err(400, 'Trag einen Namen ein.'); const k = { id: rid(10), slug: rid(14), name: '', title: '', text: '', lang: 'de', until: '', created: Date.now(), items: [] }; apply(k, b);
    const pw = await setPw(k); DB.kunden.unshift(k); save(); return send(res, 200, { kunde: show(k), pw });
  }
  const k = byId(id);
  if (what === 'loeschen') { DB.kunden = DB.kunden.filter(x => x !== k); save(); fs.rm(path.join(DIR, k.id), { recursive: true, force: true }, () => { }); return send(res, 200, { ok: true }); }
  if (what === 'passwort') { const pw = await setPw(k); save(); return send(res, 200, { kunde: show(k), pw }); }
  if (what === 'freischalten') { if (b.frei && !origs(k).length) throw err(409, 'Es gibt noch keine Originale zum Herunterladen.'); k.frei = !!b.frei; k.freiAt = k.frei ? Date.now() : 0; save(); return send(res, 200, { kunde: show(k) }); }
  if (what === 'item') {
    const n = k.items.findIndex(x => x.id === item); if (n < 0) throw err(404, 'Den Eintrag gibt es nicht mehr.'); const i = k.items[n];
    if (b.weg) { k.items.splice(n, 1); drop(k, i.pv); drop(k, i.orig); } else { if ('title' in b) i.title = str(b.title, 120); if (b.move) { const to = Math.max(0, Math.min(k.items.length - 1, n + (b.move < 0 ? -1 : 1))); k.items.splice(n, 1); k.items.splice(to, 0, i); } }
    save(); return send(res, 200, { kunde: show(k) });
  }
  if (what) throw err(404, 'not found'); apply(k, b); save(); return send(res, 200, { kunde: show(k) });
}

/* ---------- Kunde ---------- */
// Anmeldung ohne Speicher auf dem Server: Der Schlüssel hängt am Passwort-Hash, ein neues Passwort meldet also alle ab.
const sign = (k, exp) => exp.toString(36) + '.' + crypto.createHmac('sha256', k.hash).update(k.id + '|' + exp).digest('hex');
const signed = (k, t) => { const exp = parseInt(String(t).split('.')[0], 36); return exp > Date.now() && same(t, sign(k, exp)); };
const tries = new Map();
function tooMany(key, max) { const t = (tries.get(key) || []).filter(x => x > Date.now() - 9e5); t.length ? tries.set(key, t) : tries.delete(key); return t.length >= max; }
const miss = key => { if (tries.size > 5000) tries.clear(); tries.set(key, (tries.get(key) || []).concat(Date.now())); };
const stream = async (res, file, head) => { if (!fs.existsSync(file)) throw err(404, 'Die Datei fehlt auf dem Server.'); res.writeHead(200, { 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'private, no-store', ...head }); await pipeline(fs.createReadStream(file), res).catch(() => res.destroy()); };
const attach = n => `attachment; filename="${n.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(n).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;

/* ZIP ohne Komprimierung, damit nichts im Speicher landet. Größen und Prüfsummen stehen seit dem Hochladen fest. */
function zipPlan(k) {
  const used = new Set(), L = []; let pos = 0; const d = new Date(k.freiAt || Date.now()), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const i of origs(k)) {
    let n = i.orig.name; for (let c = 2; used.has(n.toLowerCase()); c++) n = i.orig.name.replace(/(\.[^.]*)?$/, x => ' (' + c + ')' + x); used.add(n.toLowerCase());
    const name = Buffer.from(n), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(i.orig.crc, 14); h.writeUInt32LE(i.orig.size, 18); h.writeUInt32LE(i.orig.size, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(pos, 42);
    L.push({ file: at(k, i.orig.f), head: Buffer.concat([h, name]), dir: Buffer.concat([c, name]) }); pos += 30 + name.length + i.orig.size;
  }
  const dir = Buffer.concat(L.map(x => x.dir)), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(L.length, 8); end.writeUInt16LE(L.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(pos, 16);
  return { L, tail: Buffer.concat([dir, end]), size: pos + dir.length + 22 };
}
const zipOk = k => origs(k).length > 1 && origs(k).reduce((a, i) => a + i.orig.size + 400, 0) < 4e9;

const clean = v => str(v, 60).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(.{4})(.{4})(.{4})$/, '$1-$2-$3');
const fits = async (k, pw) => same(await hash(pw, k ? k.salt : 'x'), k ? k.hash : '');

// Anmeldung auf /kunde nur mit dem Passwort: Es besteht aus 12 Zufallszeichen und ist damit eindeutig.
// Jedes Passwort hat ein eigenes Salz, deshalb wird der Reihe nach geprüft. Es läuft immer nur eine Suche, und falsche
// Eingaben sind je IP-Adresse und insgesamt begrenzt, sonst ließe sich der Server damit ausbremsen.
let line = Promise.resolve(), waiting = 0;
async function find(pw) { let hit = null; for (const k of [...DB.kunden]) if (await fits(k, pw)) hit = k; return hit; }
async function door(req, res, { send, readJson, ip, secure }) {
  if (req.method !== 'POST') return send(res, 405, { error: 'not allowed' });
  if (tooMany('i' + ip, 10) || tooMany('tuer', 200) || waiting >= 5) return send(res, 429, { error: 'viele' });
  const pw = clean((await readJson(req).catch(() => ({}))).pw); if (!/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(pw)) { miss('i' + ip); return send(res, 401, { error: 'falsch' }); }
  waiting++; const run = line.then(() => find(pw)); line = run.catch(() => { }); let k; try { k = await run; } finally { waiting--; }
  if (!k) { miss('i' + ip); miss('tuer'); return send(res, 401, { error: 'falsch' }); } if (over(k)) return send(res, 410, { error: 'vorbei' });
  return enter(res, k, send, secure);
}
function enter(res, k, send, secure) {
  k.seen = (k.seen || 0) + 1; k.last = Date.now(); save();
  return send(res, 200, { ok: true, slug: k.slug, lang: k.lang }, 'application/json', { 'Set-Cookie': `kd_${k.slug}=${sign(k, Date.now() + HOURS * 36e5)}; HttpOnly; SameSite=Strict; Path=/api/kunde/${k.slug}${secure}` });
}

async function kunde(req, res, u, p, h) {
  if (p === '/api/kunde/login') return door(req, res, h);
  const { send, readJson, cookie, ip, secure } = h, m = p.match(/^\/api\/kunde\/([a-z0-9]{14})(?:\/([a-z]+))?(?:\/([a-z0-9]{12}))?$/); if (!m) return send(res, 404, { error: 'not found' });
  const [, slug, what, item] = m, k = DB.kunden.find(x => x.slug === slug), ck = 'kd_' + slug, t = cookie(req, ck);
  if (what === 'login' && req.method === 'POST') {
    if (tooMany('i' + ip, 10) || tooMany('s' + slug, 60)) return send(res, 429, { error: 'viele' });
    const b = await readJson(req).catch(() => ({})), ok = await fits(k, clean(b.pw));
    if (!ok) { miss('i' + ip); miss('s' + slug); return send(res, 401, { error: 'falsch' }); } if (over(k)) return send(res, 410, { error: 'vorbei' });
    return enter(res, k, send, secure);
  }
  if (!k || !t || !signed(k, t)) return send(res, 401, { error: 'login' }); if (over(k)) return send(res, 410, { error: 'vorbei' });
  if (what === 'ende' && req.method === 'POST') return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': `${ck}=; Max-Age=0; Path=/api/kunde/${slug}` });
  if (req.method !== 'GET') return send(res, 405, { error: 'not allowed' });
  if (!what) return send(res, 200, { name: k.name, title: k.title, text: k.text, lang: k.lang, until: k.until, frei: !!k.frei, wartet: k.frei ? 0 : origs(k).length, zip: k.frei && zipOk(k) ? zipPlan(k).size : 0,
    items: k.items.filter(i => i.pv).map(i => ({ id: i.id, title: i.title, kind: i.kind, w: i.w, h: i.h })), files: k.frei ? origs(k).map(i => ({ id: i.id, name: i.orig.name, size: i.orig.size })) : [] });
  const i = k.items.find(x => x.id === item);
  if (what === 'v' && i && i.pv) {   // verwürfelt: Die Adresse allein im Browser geöffnet ergibt kein Bild
    if (req.headers['x-kunde'] !== '1') return send(res, 404, { error: 'not found' }); const file = at(k, i.pv.f); if (!fs.existsSync(file)) return send(res, 404, { error: 'not found' });
    const key = crypto.randomBytes(32), b = await fs.promises.readFile(file); for (let n = 0; n < b.length; n++) b[n] ^= key[n & 31];
    return send(res, 200, b, 'application/octet-stream', { 'X-K': key.toString('hex'), 'X-T': i.pv.type });
  }
  if (what === 'd' || what === 'zip') {
    if (!k.frei) return send(res, 403, { error: 'gesperrt' });
    if (what === 'd') { if (!i || !i.orig) return send(res, 404, { error: 'not found' }); i.orig.dl = (i.orig.dl || 0) + 1; save(); return stream(res, at(k, i.orig.f), { 'Content-Type': 'application/octet-stream', 'Content-Length': i.orig.size, 'Content-Disposition': attach(i.orig.name) }); }
    if (!zipOk(k)) return send(res, 404, { error: 'not found' }); const z = zipPlan(k); if (z.L.some(x => !fs.existsSync(x.file))) return send(res, 404, { error: 'not found' });
    origs(k).forEach(x => { x.orig.dl = (x.orig.dl || 0) + 1; }); save();
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': z.size, 'Content-Disposition': attach('AERA Studios ' + fileName(k.title || k.name) + '.zip'), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    await pipeline(async function* () { for (const x of z.L) { yield x.head; yield* fs.createReadStream(x.file); } yield z.tail; }, res).catch(() => res.destroy()); return;
  }
  return send(res, 404, { error: 'not found' });
}
module.exports = { admin, kunde };
