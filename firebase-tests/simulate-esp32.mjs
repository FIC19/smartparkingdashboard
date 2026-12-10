/**
 * ESP32 SIMULATOR — LOCAL EMULATOR ONLY (project demo-iuiu, 127.0.0.1).
 * Behaves like the firmware: device sign-in, heartbeat, slot readings, and the
 * command protocol (claim by DELETE → expiry check → run → ack). Never use on live data.
 *
 *   node firebase-tests/simulate-esp32.mjs <seconds> [occupied slots, e.g. L1,R2]
 */
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const DB = 'http://127.0.0.1:9005';
const NS = 'ns=demo-iuiu-default-rtdb';
const DEV = 'parking_esp32';
const seconds = Number(process.argv[2] ?? 30);
const occupied = new Set((process.argv[3] ?? '').split(',').filter(Boolean));

const s = await (await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, { method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'esp32@iuiupark.app', password: 'Test@12345', returnSecureToken: true }) })).json();
if (!s.idToken) throw new Error('device sign-in failed (seed the emulator first)');
const tok = s.idToken;
const call = async (method, path, body) => {
  const r = await fetch(`${DB}/devices/${DEV}${path}.json?${NS}&auth=${tok}`,
    { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) console.log(`[sim] ${method} ${path} -> ${r.status} ${text}`);
  return { ok: r.ok, json: text ? JSON.parse(text) : null };
};
const ts = { '.sv': 'timestamp' };

console.log(`[sim] ESP32 online for ${seconds}s, occupied: ${[...occupied].join(',') || 'none'}`);
for (const name of ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'])
  await call('PUT', `/sensors/slots/${name}`, { occupied: occupied.has(name), distance: occupied.has(name) ? 5 : 120 });
await call('PUT', '/sensors/entrance', { detected: false });
await call('PUT', '/sensors/exit', { detected: false });
await call('PUT', '/sensors/smoke', { alert: false, value: 300 });

const end = Date.now() + seconds * 1000;
let lastHb = 0;
while (Date.now() < end) {
  if (Date.now() - lastHb > 3000) {
    lastHb = Date.now();
    await call('PATCH', '/status', { online: true, last_seen: ts, uptime_ms: 1, ip: '127.0.0.1', rssi: -50, fw: 'simulator' });
  }
  const { json: cmds } = await call('GET', '/commands');
  for (const id of Object.keys(cmds ?? {}).sort()) {
    const c = cmds[id];
    const del = await call('DELETE', `/commands/${id}`);
    if (!del.ok) continue;                                   // could not claim → do not run
    const result = Date.now() > c.expires_at ? 'expired' : 'done';
    await call('PUT', `/acks/${id}`, { result, command: c.command, at: ts });
    console.log(`[sim] command ${c.command} (${id}) -> ${result}`);
  }
  await new Promise(r => setTimeout(r, 700));
}
console.log('[sim] stopped — heartbeat will now go stale');
