import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const data = path.join(os.tmpdir(), 'vigilante-test-' + Date.now() + '.json');
const env = { ...process.env, PORT: '3199', DATA_FILE: data, CHECK_INTERVAL_MINUTES: '60' };
delete env.DATABASE_URL; delete env.FOUNDER_PIN;
const p = spawn('node', ['server/index.js'], { env, stdio: 'pipe' });
const wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fails++; };
try {
  for (let i = 0; i < 30; i++) { try { const r = await fetch('http://localhost:3199/health'); if (r.ok) break; } catch {} await wait(300); }
  let r = await fetch('http://localhost:3199/health'); ok(r.ok, 'health');
  r = await fetch('http://localhost:3199/'); const html = await r.text(); ok(html.includes('Vigilante de Apps'), 'portada');
  r = await fetch('http://localhost:3199/api/state'); let s = await r.json();
  ok(s.monitors.length === 9, '9 apps de Salvador precargadas: ' + s.monitors.map(m => m.name).join(', '));
  ok(s.founderSetup === false, 'fundador sin registrar al inicio');
  r = await fetch('http://localhost:3199/api/founder/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) });
  const f = await r.json(); ok(!!f.token, 'fundador crea PIN, acceso total gratis');
  r = await fetch('http://localhost:3199/api/admin/add', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + f.token }, body: JSON.stringify({ name: 'Prueba', url: 'https://example.com/' }) });
  ok(r.ok, 'fundador agrega app');
  r = await fetch('http://localhost:3199/api/admin/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'X', url: 'https://example.com/' }) });
  ok(r.status === 401, 'sin PIN no se puede administrar');
  r = await fetch('http://localhost:3199/api/report/weekly'); const w = await r.json();
  ok('generalUptime' in w && Array.isArray(w.monitors), 'informe semanal');
  await wait(2500);
  r = await fetch('http://localhost:3199/api/state'); s = await r.json();
  console.log('Estados tras chequeo real:', s.monitors.map(m => `${m.name}=${m.status}(${m.lastCode || '-'})`).join(' | '));
  ok(s.monitors.some(m => m.lastCheck), 'chequeo real ejecutado');
} finally { p.kill(); try { fs.unlinkSync(data); } catch {} }
console.log(fails ? `${fails} FALLOS` : 'TODO OK'); process.exit(fails ? 1 : 0);
