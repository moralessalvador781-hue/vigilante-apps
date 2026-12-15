import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = process.env.PORT || 3000;
const INTERVAL_MIN = Math.max(1, Number(process.env.CHECK_INTERVAL_MINUTES || 5));
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'state.json');

const SEED = [
  ['Ejercicio y Nutrición','https://ejercicio-y-nutricion.onrender.com/health'],
  ['Doctor Claro','https://medico-virtual-ztv2.onrender.com/health'],
  ['La Plaza','https://la-plaza.onrender.com/'],
  ['Citas Cancún','https://citas-cancun.onrender.com/'],
  ['Instituto Nova Tech','https://instituto-nova-tech.onrender.com/'],
  ['Colegio Patria en Línea','https://colegio-patria-en-linea.onrender.com/'],
  ['Curso de IA','https://curso-ia-6uvx.onrender.com/'],
  ['El Oráculo','https://el-oraculo.onrender.com/'],
  ['Salidas Ferries','https://salidas-ferries.onrender.com/'],
];

let state = { monitors: [], checks: [], incidents: [], alerts: [], founderPinHash: null, lastWeeklySent: null };
let pool = null;

async function initDb() {
  if (!process.env.DATABASE_URL) return;
  try {
    const pg = await import('pg');
    pool = new pg.default.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await pool.query('CREATE TABLE IF NOT EXISTS vigilante_state (id int PRIMARY KEY, data jsonb NOT NULL)');
    const r = await pool.query('SELECT data FROM vigilante_state WHERE id=1');
    if (r.rows[0]) state = { ...state, ...r.rows[0].data };
    console.log('Neon conectado');
  } catch (e) { console.error('Neon no disponible, uso archivo:', e.message); pool = null; }
}
function loadFile() {
  try { if (fs.existsSync(DATA_FILE)) state = { ...state, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch {}
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    // Podar: 90 días de chequeos, alertas últimas 200 (comprimir espacio)
    const cut = Date.now() - 90 * 864e5;
    state.checks = state.checks.filter(c => c.at > cut);
    state.alerts = state.alerts.slice(-200);
    if (pool) { try { await pool.query('INSERT INTO vigilante_state(id,data) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET data=$1', [JSON.stringify(state)]); return; } catch (e) { console.error(e.message); } }
    try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(state)); } catch {}
  }, 300);
}
function seed() {
  if (!state.monitors.length) {
    state.monitors = SEED.map(([name, url], i) => ({ id: 'm' + (i + 1), name, url, paused: false, status: 'unknown', lastCheck: null, lastMs: null, lastCode: null, fails: 0 }));
    save();
  }
}
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function founderPinHash() { return process.env.FOUNDER_PIN ? hash(process.env.FOUNDER_PIN) : state.founderPinHash; }
const sessions = new Set();
function isFounder(req) {
  const t = (req.headers.authorization || '').replace('Bearer ', '') || req.headers['x-founder-token'];
  return t && sessions.has(t);
}

async function sendAlert(title, text) {
  const alert = { id: crypto.randomUUID(), at: Date.now(), title, text };
  state.alerts.push(alert); save();
  console.log('[ALERTA]', title, text);
  if (process.env.ALERT_WEBHOOK_URL) {
    try { await fetch(process.env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, text, at: new Date(alert.at).toISOString() }) }); } catch {}
  }
  if (process.env.BREVO_API_KEY && process.env.ALERT_EMAIL && process.env.ALERT_FROM_EMAIL) {
    try {
      await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: { email: process.env.ALERT_FROM_EMAIL, name: 'Vigilante de Apps' }, to: [{ email: process.env.ALERT_EMAIL }], subject: title, textContent: text }) });
    } catch {}
  }
  return alert;
}

async function checkOne(m) {
  const start = Date.now(); let code = 0, ok = false, error = '';
  try {
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 30000);
    const r = await fetch(m.url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'VigilanteApps/1.0' } });
    clearTimeout(to); code = r.status; ok = code >= 200 && code < 400;
    try { await r.body?.cancel(); } catch {}
  } catch (e) { error = e.name === 'AbortError' ? 'Sin respuesta en 30 segundos' : e.message; }
  const ms = Date.now() - start;
  const prev = m.status;
  m.lastCheck = Date.now(); m.lastMs = ms; m.lastCode = code; m.lastError = error;
  m.fails = ok ? 0 : (m.fails || 0) + 1;
  // Caída confirmada a la 2ª falla seguida, para no alarmar por un parpadeo
  m.status = ok ? 'up' : (m.fails >= 2 ? 'down' : (prev === 'down' ? 'down' : 'checking'));
  state.checks.push({ monitorId: m.id, at: m.lastCheck, ok, code, ms });
  if (m.status === 'down' && prev !== 'down') {
    state.incidents.push({ id: crypto.randomUUID(), monitorId: m.id, startedAt: m.lastCheck, endedAt: null });
    await sendAlert(`🔴 ${m.name} está caída`, `${m.name} no responde.\n${m.url}\nCódigo: ${code || 'sin respuesta'} ${error}\nHora: ${new Date(m.lastCheck).toLocaleString('es-MX', { timeZone: 'America/Cancun' })}`);
  }
  if (ok && prev === 'down') {
    const inc = [...state.incidents].reverse().find(i => i.monitorId === m.id && !i.endedAt);
    if (inc) inc.endedAt = m.lastCheck;
    const mins = inc ? Math.round((m.lastCheck - inc.startedAt) / 60000) : 0;
    await sendAlert(`🟢 ${m.name} ya volvió`, `${m.name} ya responde (${code}, ${ms} ms). Estuvo caída unos ${mins} minutos.`);
  }
  save();
  return m;
}
async function checkAll() { await Promise.all(state.monitors.filter(m => !m.paused).map(m => checkOne(m).catch(() => {}))); }

function uptime(monitorId, days) {
  const cut = Date.now() - days * 864e5;
  const cs = state.checks.filter(c => c.monitorId === monitorId && c.at > cut);
  if (!cs.length) return null;
  return Math.round((cs.filter(c => c.ok).length / cs.length) * 10000) / 100;
}
function weeklyReport() {
  const cut = Date.now() - 7 * 864e5;
  const rows = state.monitors.map(m => {
    const cs = state.checks.filter(c => c.monitorId === m.id && c.at > cut);
    const incs = state.incidents.filter(i => i.monitorId === m.id && i.startedAt > cut);
    const downMin = incs.reduce((a, i) => a + ((i.endedAt || Date.now()) - i.startedAt) / 60000, 0);
    const avgMs = cs.length ? Math.round(cs.reduce((a, c) => a + c.ms, 0) / cs.length) : null;
    return { name: m.name, url: m.url, status: m.status, uptime7d: uptime(m.id, 7), incidents: incs.length, downMinutes: Math.round(downMin), avgMs, checks: cs.length };
  });
  const all = state.checks.filter(c => c.at > cut);
  const general = all.length ? Math.round((all.filter(c => c.ok).length / all.length) * 10000) / 100 : null;
  return { from: new Date(cut).toISOString(), to: new Date().toISOString(), generalUptime: general, totalIncidents: rows.reduce((a, r) => a + r.incidents, 0), totalDownMinutes: rows.reduce((a, r) => a + r.downMinutes, 0), monitors: rows };
}
async function maybeWeekly() {
  const now = new Date();
  // Lunes 8:00 America/Cancun aprox (UTC-5): lunes 13:00 UTC, una vez por semana
  const key = now.toISOString().slice(0, 10);
  if (now.getUTCDay() === 1 && now.getUTCHours() >= 13 && state.lastWeeklySent !== key) {
    state.lastWeeklySent = key; save();
    const r = weeklyReport();
    const text = `Informe semanal de disponibilidad\nActivo general: ${r.generalUptime ?? '—'}%\nIncidentes: ${r.totalIncidents}\nTiempo caído total: ${r.totalDownMinutes} minutos\n\n` +
      r.monitors.map(m => `${m.status === 'up' ? '🟢' : '🔴'} ${m.name}: ${m.uptime7d ?? '—'}% activo, ${m.incidents} incidentes, ${m.downMinutes} min caído`).join('\n');
    await sendAlert('Informe semanal de disponibilidad', text);
  }
}

function publicState() {
  return {
    founderSetup: !!founderPinHash(),
    intervalMinutes: INTERVAL_MIN,
    monitors: state.monitors.map(m => ({ ...m, uptime24h: uptime(m.id, 1), uptime7d: uptime(m.id, 7), uptime30d: uptime(m.id, 30) })),
    incidents: state.incidents.slice(-50).reverse(),
    alerts: state.alerts.slice(-50).reverse(),
    weekly: weeklyReport(),
  };
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); }); }

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/health') return json(res, 200, { ok: true, app: 'vigilante-apps', monitors: state.monitors.length });
    if (u.pathname === '/api/state') return json(res, 200, publicState());
    if (u.pathname === '/api/report/weekly') return json(res, 200, weeklyReport());
    if (u.pathname === '/api/founder/setup' && req.method === 'POST') {
      if (founderPinHash()) return json(res, 400, { error: 'El fundador ya está registrado. Entra con tu PIN.' });
      const b = await body(req);
      if (!b.pin || String(b.pin).length < 4) return json(res, 400, { error: 'PIN de al menos 4 números.' });
      state.founderPinHash = hash(b.pin); save();
      const t = crypto.randomUUID(); sessions.add(t);
      return json(res, 200, { ok: true, token: t, message: 'Fundador registrado: acceso total, gratis de por vida.' });
    }
    if (u.pathname === '/api/founder/login' && req.method === 'POST') {
      const b = await body(req);
      if (!founderPinHash() || hash(b.pin || '') !== founderPinHash()) return json(res, 401, { error: 'PIN incorrecto.' });
      const t = crypto.randomUUID(); sessions.add(t);
      return json(res, 200, { ok: true, token: t });
    }
    if (u.pathname.startsWith('/api/admin/')) {
      if (!isFounder(req)) return json(res, 401, { error: 'Solo el fundador. Entra con tu PIN.' });
      const b = await body(req);
      if (u.pathname === '/api/admin/add') {
        if (!b.name || !/^https?:\/\//.test(b.url || '')) return json(res, 400, { error: 'Nombre y dirección https:// válidos.' });
        const m = { id: crypto.randomUUID(), name: String(b.name).slice(0, 80), url: String(b.url).slice(0, 300), paused: false, status: 'unknown', lastCheck: null, fails: 0 };
        state.monitors.push(m); save(); checkOne(m);
        return json(res, 200, { ok: true, monitor: m });
      }
      if (u.pathname === '/api/admin/remove') { state.monitors = state.monitors.filter(m => m.id !== b.id); save(); return json(res, 200, { ok: true }); }
      if (u.pathname === '/api/admin/pause') { const m = state.monitors.find(x => x.id === b.id); if (m) m.paused = !m.paused; save(); return json(res, 200, { ok: true, paused: m?.paused }); }
      if (u.pathname === '/api/admin/check-now') { await checkAll(); return json(res, 200, publicState()); }
      if (u.pathname === '/api/admin/send-weekly') { const r = weeklyReport(); await sendAlert('Informe semanal de disponibilidad', JSON.stringify(r, null, 2)); return json(res, 200, { ok: true }); }
    }
    // Estáticos
    const file = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    const fp = path.join(ROOT, 'public', path.normalize(file));
    if (fp.startsWith(path.join(ROOT, 'public')) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(fp));
    }
    json(res, 404, { error: 'No encontrado' });
  } catch (e) { json(res, 500, { error: e.message }); }
});

await initDb(); if (!pool) loadFile(); seed();
server.listen(PORT, () => console.log(`Vigilante de Apps en :${PORT}, chequeo cada ${INTERVAL_MIN} min, ${state.monitors.length} apps`));
checkAll().catch(() => {});
setInterval(() => { checkAll().catch(() => {}); maybeWeekly().catch(() => {}); }, INTERVAL_MIN * 60000);
