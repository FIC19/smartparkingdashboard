#!/usr/bin/env node
/**
 * READ-ONLY backup of the live Firebase data before rules changes / cleanup.
 *   Firestore → <out>/firestore.json   (signs in as the admin; reads only)
 *   RTDB      → <out>/rtdb.json         (via the logged-in Firebase CLI; reads only)
 *
 *   ADMIN_PASSWORD='…' node scripts/backup-firebase.mjs <outDir>
 *
 * The RTDB backup contains the LEGACY PLAINTEXT PASSWORDS — keep it outside the repo
 * and outside cloud-synced folders, and delete it once the cleanup is confirmed.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2];
if (!out) { console.error('usage: node scripts/backup-firebase.mjs <outDir>'); process.exit(1); }
mkdirSync(out, { recursive: true });

const src = readFileSync(join(ROOT, 'frontend/src/firebase.ts'), 'utf8');
const KEY = src.match(/apiKey:\s*"([^"]+)"/)[1];
const PROJECT = src.match(/projectId:\s*"([^"]+)"/)[1];
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const COLLECTIONS = ['users', 'lots', 'slot_types', 'slots', 'entrances', 'exits', 'tickets', 'transactions',
  'alerts', 'audit_logs', 'assignments', 'audio_configs', 'gate_commands', 'devices', 'sensor_events',
  'device_commands', 'audio_commands'];

const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'shafic@iuiupark.app', password: process.env.ADMIN_PASSWORD, returnSecureToken: true }),
});
const { idToken, error } = await r.json();
if (!idToken) { console.error('admin sign-in failed:', error?.message); process.exit(1); }

const fsDump = {};
for (const col of COLLECTIONS) {
  const docs = []; let tok = '';
  do {
    const j = await (await fetch(`${FS}/${col}?pageSize=300${tok ? `&pageToken=${tok}` : ''}`,
      { headers: { authorization: `Bearer ${idToken}` } })).json();
    if (j.error) { docs.push({ error: j.error.status }); break; }
    docs.push(...(j.documents ?? [])); tok = j.nextPageToken;
  } while (tok);
  fsDump[col] = docs;
  console.log(`firestore ${col}: ${docs.filter(d => !d.error).length}${docs.find(d => d.error) ? ' (' + docs.find(d => d.error).error + ')' : ''}`);
}
writeFileSync(join(out, 'firestore.json'), JSON.stringify(fsDump, null, 2));

const rtdb = execFileSync('firebase', ['database:get', '/', '--project', PROJECT],
  { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
JSON.parse(rtdb);   // must be valid JSON
writeFileSync(join(out, 'rtdb.json'), rtdb);
console.log(`rtdb: ${Object.keys(JSON.parse(rtdb) ?? {}).length} top-level nodes`);
console.log(`backup written to ${out}`);
