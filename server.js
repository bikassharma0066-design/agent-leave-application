// Leave desk – local server. No dependencies: needs only Node.js 18+.
// Run: node server.js   then open http://localhost:3000 (agents use the LAN address it prints).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DIR = path.join(__dirname, 'data');
const DATA = path.join(DIR, 'leave-data.json');
const CONF = path.join(DIR, 'config.json');
const PAGE = path.join(__dirname, 'public', 'index.html');
fs.mkdirSync(DIR, { recursive: true });

/* ---------- dates (server local time) ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const today = () => ymd(new Date());
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && ymd(parse(s)) === s;
const normId = s => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const strList = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => str(x, 40)).filter(Boolean).slice(0, 30);

/* ---------- storage ---------- */
const DEF = { open: true, winStart: '', winEnd: '', leaveFrom: '', leaveTo: '', minLead: 1, capacity: 3,
  types: ['Annual', 'Sick', 'Casual', 'Comp off'], ops: ['Inbound voice', 'Outbound', 'Chat', 'Email', 'Back office'],
  allowNegative: false, message: '', sourceUrl: '', updatedAt: '' };
let db = { settings: { ...DEF }, balances: {}, items: [] };
if (fs.existsSync(DATA)) {
  try { const j = JSON.parse(fs.readFileSync(DATA, 'utf8')); db = { settings: { ...DEF, ...j.settings }, balances: j.balances || {}, items: Array.isArray(j.items) ? j.items : [] }; }
  catch (e) { console.error('Could not read ' + DATA + ': ' + e.message + '\nFix or move that file, then start again.'); process.exit(1); }
}
let version = 1;
function save() {
  const backup = path.join(DIR, 'backup-' + today() + '.json');
  if (fs.existsSync(DATA) && !fs.existsSync(backup)) fs.copyFileSync(DATA, backup);
  const tmp = DATA + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DATA);
  version++;
  for (const res of clients) res.write('data: ' + version + '\n\n');
}

/* ---------- staff PIN ---------- */
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
let conf = fs.existsSync(CONF) ? JSON.parse(fs.readFileSync(CONF, 'utf8')) : null;
let newPin = null;
if (process.env.ADMIN_PIN) { const salt = crypto.randomBytes(16).toString('hex'); conf = { salt, hash: hashPin(process.env.ADMIN_PIN, salt) }; }
else if (!conf || process.argv.includes('--reset-pin')) {
  newPin = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  conf = { salt, hash: hashPin(newPin, salt) };
  fs.writeFileSync(CONF, JSON.stringify(conf));
}
const checkPin = pin => { const h = Buffer.from(hashPin(pin, conf.salt), 'hex'); return crypto.timingSafeEqual(h, Buffer.from(conf.hash, 'hex')); };
const tokens = new Map(); // token -> expiry
const fails = new Map();  // ip -> {n, until}
const isStaff = req => { const t = req.headers['x-token']; const exp = t && tokens.get(t); if (exp && exp > Date.now()) return true; if (t) tokens.delete(t); return false; };

/* ---------- rules ---------- */
const status = it => it.cancelledAt ? 'Cancelled' : (it.status === 'Approved' || it.status === 'Rejected' ? it.status : 'Pending');
const active = it => { const s = status(it); return s === 'Pending' || s === 'Approved'; };
function win() {
  const s = db.settings, t = today();
  if (!s.open) return 'The leave window is closed.';
  if (isDate(s.winStart) && t < s.winStart) return 'The leave window opens on ' + s.winStart + '.';
  if (isDate(s.winEnd) && t > s.winEnd) return 'The leave window closed on ' + s.winEnd + '.';
  return '';
}
function minFrom() { const s = db.settings; let m = addDays(today(), Math.max(0, Math.floor(num(s.minLead)))); if (isDate(s.leaveFrom) && s.leaveFrom > m) m = s.leaveFrom; return m; }
function leftFor(emp, type) {
  const b = db.balances[emp]; if (!b || !b.bal || !(type in b.bal)) return null;
  const booked = db.items.filter(i => i.empId === emp && i.type === type && active(i) && (!b.asOf || String(i.appliedAt) >= b.asOf)).reduce((a, i) => a + num(i.days), 0);
  return num(b.bal[type]) - booked;
}
function validateApply(b) {
  const s = db.settings, emp = normId(b.empId), name = str(b.name, 80), op = str(b.op, 40), type = str(b.type, 40), from = String(b.from || ''), to = String(b.to || '');
  const w = win(); if (w) return { error: w };
  if (!emp) return { error: 'Enter your Emp ID.' };
  if (!name) return { error: 'Enter your name.' };
  if (!strList(s.ops).includes(op)) return { error: 'Choose your operation.' };
  if (!strList(s.types).includes(type)) return { error: 'Choose a leave type.' };
  if (!isDate(from) || !isDate(to)) return { error: 'Choose valid from and to dates.' };
  const mf = minFrom();
  if (from < mf) return { error: 'Earliest date you can pick is ' + mf + '. Back dates are not allowed.' };
  if (to < from) return { error: '"To" date is before "From" date.' };
  if (isDate(s.leaveTo) && to > s.leaveTo) return { error: 'Latest leave date in this window is ' + s.leaveTo + '.' };
  const half = !!b.half && from === to;
  const days = half ? 0.5 : diffDays(from, to) + 1;
  if (days > 60) return { error: 'One application can cover up to 60 days.' };
  const ov = db.items.find(i => i.empId === emp && active(i) && i.from <= to && i.to >= from);
  if (ov) return { error: 'You already have ' + status(ov).toLowerCase() + ' leave from ' + ov.from + ' to ' + ov.to + '.' };
  const left = leftFor(emp, type);
  if (left !== null && left - days < 0 && !s.allowNegative) return { error: 'Not enough ' + type + ' balance: ' + left + ' left, this needs ' + days + '.' };
  return { item: { id: crypto.randomUUID(), empId: emp, name, op, type, from, to, days, half, reason: str(b.reason, 500), appliedAt: new Date().toISOString(), status: 'Pending', note: '', decidedAt: '', cancelledAt: '' } };
}

/* ---------- http ---------- */
const clients = new Set();
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise((ok, bad) => { let n = 0; const ch = []; req.on('data', c => { n += c.length; if (n > 2e6) { bad(new Error('Request too large')); req.destroy(); } else ch.push(c); }); req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch).toString('utf8')) : {}); } catch { bad(new Error('Bad JSON')); } }); });

const routes = {
  'GET /api/state': (req) => ({ settings: db.settings, balances: db.balances, items: db.items, today: today(), staff: isStaff(req), version }),
  'POST /api/apply': (req, b) => { const r = validateApply(b); if (r.error) return [400, r]; db.items.push(r.item); save(); return { ok: true, item: r.item }; },
  'POST /api/cancel': (req, b) => {
    const it = db.items.find(i => i.id === b.id);
    if (!it || it.empId !== normId(b.empId)) return [404, { error: 'Request not found for this Emp ID.' }];
    if (status(it) !== 'Pending') return [400, { error: 'Only pending requests can be cancelled. Ask WFM.' }];
    it.cancelledAt = new Date().toISOString(); save(); return { ok: true };
  },
  'POST /api/login': (req, b) => {
    const ip = req.socket.remoteAddress, f = fails.get(ip);
    if (f && f.n >= 5 && f.until > Date.now()) return [429, { error: 'Too many wrong PINs. Try again in 10 minutes.' }];
    if (!checkPin(str(b.pin, 64))) { const n = f && f.until > Date.now() ? f.n + 1 : 1; fails.set(ip, { n, until: Date.now() + 6e5 }); return [401, { error: 'Wrong PIN.' }]; }
    fails.delete(ip); const t = crypto.randomBytes(24).toString('hex'); tokens.set(t, Date.now() + 12 * 36e5); return { token: t };
  },
  'POST /api/logout': (req) => { tokens.delete(req.headers['x-token']); return { ok: true }; },
  'POST /api/decide': (req, b) => {
    if (!isStaff(req)) return [401, { error: 'Staff login needed.' }];
    const it = db.items.find(i => i.id === b.id); if (!it) return [404, { error: 'Request not found.' }];
    if (it.cancelledAt) return [400, { error: 'This request was cancelled by the agent.' }];
    const st = ['Approved', 'Rejected', 'Pending'].includes(b.status) ? b.status : null; if (!st) return [400, { error: 'Bad status.' }];
    it.status = st; it.note = st === 'Pending' ? '' : str(b.note, 300); it.decidedAt = st === 'Pending' ? '' : new Date().toISOString(); save(); return { ok: true };
  },
  'POST /api/settings': (req, b) => {
    if (!isStaff(req)) return [401, { error: 'Staff login needed.' }];
    const s = { ...db.settings }, d = v => (isDate(v) ? v : '');
    if ('open' in b) s.open = !!b.open;
    for (const k of ['winStart', 'winEnd', 'leaveFrom', 'leaveTo']) if (k in b) s[k] = d(b[k]);
    if ('minLead' in b) s.minLead = Math.min(90, Math.max(0, Math.floor(num(b.minLead))));
    if ('capacity' in b) s.capacity = Math.min(999, Math.max(1, Math.floor(num(b.capacity))));
    if ('types' in b) { const l = strList(b.types); if (!l.length) return [400, { error: 'Add at least one leave type.' }]; s.types = l; }
    if ('ops' in b) { const l = strList(b.ops); if (!l.length) return [400, { error: 'Add at least one operation.' }]; s.ops = l; }
    if ('allowNegative' in b) s.allowNegative = !!b.allowNegative;
    if ('message' in b) s.message = str(b.message, 400);
    if ('sourceUrl' in b) { const u = str(b.sourceUrl, 500); if (u && !/^https?:\/\//.test(u)) return [400, { error: 'Link must start with http:// or https://' }]; s.sourceUrl = u; }
    s.updatedAt = new Date().toISOString(); db.settings = s; save(); return { ok: true };
  },
  'POST /api/balances': (req, b) => {
    if (!isStaff(req)) return [401, { error: 'Staff login needed.' }];
    if (!Array.isArray(b.records) || !b.records.length || b.records.length > 10000) return [400, { error: 'No employee rows.' }];
    const asOf = new Date().toISOString(), seen = new Set();
    for (const r of b.records) {
      const id = normId(r.empId); if (!id) continue; const bal = {};
      for (const [k, v] of Object.entries(r.bal || {}).slice(0, 30)) if (Number.isFinite(Number(v))) bal[str(k, 40)] = Number(v);
      db.balances[id] = { empId: id, name: str(r.name, 80), team: str(r.team, 60), bal, asOf }; seen.add(id);
    }
    let removed = 0; if (b.replaceAll) for (const id of Object.keys(db.balances)) if (!seen.has(id)) { delete db.balances[id]; removed++; }
    save(); return { ok: true, saved: seen.size, removed };
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
      return fs.createReadStream(PAGE).pipe(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 3000\ndata: ' + version + '\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    const fn = routes[req.method + ' ' + url.pathname];
    if (!fn) return send(res, 404, { error: 'Not found' });
    const body = req.method === 'POST' ? await readBody(req) : {};
    const out = fn(req, body || {});
    return Array.isArray(out) ? send(res, out[0], out[1]) : send(res, 200, out);
  } catch (e) { console.error(e); send(res, 500, { error: e.message || 'Server error' }); }
});
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

server.listen(PORT, HOST, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log('\nLeave desk is running.');
  console.log('  On this computer:  http://localhost:' + PORT);
  for (const ip of ips) console.log('  For your team:     http://' + ip + ':' + PORT);
  if (newPin) console.log('\n  Staff PIN (WFM/Admin login): ' + newPin + '\n  Write it down: it is shown only now. Run "node server.js --reset-pin" to make a new one.');
  else if (process.env.ADMIN_PIN) console.log('\n  Staff PIN: taken from ADMIN_PIN.');
  console.log('\n  Data is saved in ' + DATA + '\n  Keep this window open. Press Ctrl+C to stop.\n');
});
