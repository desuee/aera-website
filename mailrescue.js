// Mail rescue: from ~26.11.2026 to 07.12.2026 the domain aerastudios.de had an extra MX record (priority 9) pointing at
// Resend's inbound servers. Every mail to @aerastudios.de (applications, contact form) ended up in Resend → Receiving
// instead of the bero-host mailbox. This sends those stuck mails once more to the real mailbox, so the team can work on them.
// Used from /admin (logged in) – first with dry: true to see the list. Nothing is stored except which ids were re-sent.
const fs = require('fs'), path = require('path'), dns = require('dns').promises;

const API = 'https://api.resend.com';
const DONE_FILE = path.join(__dirname, 'data', 'mail-rescue-done.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const loadDone = () => { try { return new Set(JSON.parse(fs.readFileSync(DONE_FILE, 'utf8'))); } catch { return new Set(); } };
const saveDone = s => { try { fs.mkdirSync(path.dirname(DONE_FILE), { recursive: true }); fs.writeFileSync(DONE_FILE, JSON.stringify([...s])); } catch (e) { console.error('mail rescue: cannot save', e.message); } };

async function rs(key, p) {
  const r = await fetch(API + p, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  if (!r.ok) { const e = new Error('resend ' + r.status + ': ' + t.slice(0, 200)); e.status = r.status === 401 || r.status === 403 ? 502 : r.status; throw e; }
  return JSON.parse(t);
}
const addr = v => (Array.isArray(v) ? v : [v]).filter(Boolean).map(String);
// LinkedIn notifications and similar automatic mails are not for the team
const isNoise = m => /linkedin\.com|no-?reply|noreply|notifications?@/i.test(addr(m.from).join(' '));

async function listAll(key) {
  const out = []; let after = null;
  for (let i = 0; i < 50; i++) {
    const j = await rs(key, '/emails/receiving?limit=100' + (after ? '&after=' + encodeURIComponent(after) : ''));
    const d = j.data || []; out.push(...d);
    if (!j.has_more || !d.length) break;
    after = d[d.length - 1].id; await sleep(300);
  }
  return out;
}

async function mxOk(domain) {
  try { const mx = await dns.resolveMx(domain); return { ok: !mx.some(m => /rmta\.net|resend/i.test(m.exchange)), mx: mx.map(m => m.priority + ' ' + m.exchange) }; }
  catch (e) { return { ok: false, mx: [], error: e.code || e.message }; }
}

// opts: { key, formMail, to, dry, ids, items }
// items: the stuck mails as read from the Resend dashboard (the site's API key may only send, it cannot read received mails):
// [{ id, created_at, from, to, subject, reply_to, text, html, attachments }]. They always go to opts.to, never anywhere else.
async function run(opts) {
  const to = opts.to, domain = to.split('@')[1];
  const mx = await mxOk(domain);
  const given = Array.isArray(opts.items) ? opts.items.slice(0, 300).filter(m => m && m.id).map(m => ({
    id: String(m.id), created_at: String(m.created_at || ''), from: addr(m.from), to: addr(m.to), subject: String(m.subject || '').slice(0, 300),
    reply_to: addr(m.reply_to), text: String(m.text || '').slice(0, 60000), html: String(m.html || '').slice(0, 200000), attachments: Array.isArray(m.attachments) ? m.attachments : [] })) : null;
  const all = given || await listAll(opts.key), done = loadDone();
  const items = all.filter(m => !isNoise(m) && addr(m.to).some(a => /@aerastudios\.de/i.test(a)))
    .map(m => ({ id: m.id, at: m.created_at, from: addr(m.from).join(', '), to: addr(m.to).join(', '), subject: m.subject || '', replyTo: addr(m.reply_to).join(', '), attachments: (m.attachments || []).length, done: done.has(m.id) }))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const want = Array.isArray(opts.ids) && opts.ids.length ? new Set(opts.ids.map(String)) : null;
  const todo = items.filter(m => !m.done && (!want || want.has(m.id)));
  if (opts.dry) return { dry: true, to, mx, total: all.length, items, todo: todo.length };
  // while the Resend MX is still there, the re-sent mails would land in Resend again
  if (!mx.ok) { const e = new Error(`MX of ${domain} still points to Resend (${mx.mx.join(', ') || mx.error}) – remove that record first`); e.status = 409; throw e; }
  const sent = [], failed = [];
  for (const m of todo) {
    try {
      const full = given ? given.find(x => x.id === m.id) : await rs(opts.key, '/emails/receiving/' + encodeURIComponent(m.id));
      const replyTo = addr(full.reply_to).length ? addr(full.reply_to) : addr(full.from);
      const when = new Date(full.created_at || m.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
      const head = `[Nachgeschickt – ursprünglich am ${when} an ${addr(full.to).join(', ')} eingegangen, hing wegen eines DNS-Fehlers bei Resend fest]\nVon: ${addr(full.from).join(', ')}${replyTo.length ? '\nAntwort an: ' + replyTo.join(', ') : ''}${m.attachments ? `\nAnhänge: ${m.attachments} (nur in Resend → Receiving abrufbar)` : ''}\n\n`;
      const text = head + (full.text || String(full.html || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
      const mail = { to: [to], subject: full.subject || m.subject || '(ohne Betreff)', text };
      if (replyTo.length) mail.reply_to = replyTo;
      await opts.formMail(mail, 'AERA Nachgeschickt');
      done.add(m.id); saveDone(done); sent.push({ id: m.id, subject: mail.subject });
    } catch (e) { console.error('mail rescue', m.id, e.message); failed.push({ id: m.id, subject: m.subject, error: e.message }); }
    await sleep(given ? 550 : 700);   // Resend allows 2 requests per second
  }
  return { to, mx, sent: sent.length, failed, list: sent };
}

module.exports = { run };
