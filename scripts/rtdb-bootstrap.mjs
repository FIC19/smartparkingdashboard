#!/usr/bin/env node
/**
 * Builds the Realtime Database bootstrap data required by the role-based rules:
 *   staff/{uid}           = { role, active }     (mirror of Firestore /users)
 *   device_accounts/{uid} = "parking_esp32"      (binds the ESP32 login)
 *
 * READ-ONLY: it signs in as the admin to read Firestore profiles and writes a JSON
 * file locally. Applying it is a separate, explicit step (owner credentials via the
 * Firebase CLI, because the rules deliberately stop an admin editing their own entry):
 *
 *   ADMIN_PASSWORD='…' node scripts/rtdb-bootstrap.mjs > rtdb-bootstrap.json
 *   firebase auth:export auth.json --format=json      # to look up the ESP32 uid (see --device-uid)
 *   firebase database:update / rtdb-bootstrap.json --project iuiu-smart-parking
 *
 * Usage: node scripts/rtdb-bootstrap.mjs --device-uid <uid of esp32@iuiupark.app>
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'frontend/src/firebase.ts'), 'utf8');
const KEY = src.match(/apiKey:\s*"([^"]+)"/)[1];
const PROJECT = src.match(/projectId:\s*"([^"]+)"/)[1];
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

const deviceUid = process.argv[process.argv.indexOf('--device-uid') + 1];
if (!process.argv.includes('--device-uid') || !deviceUid) { console.error('--device-uid <uid> is required'); process.exit(1); }
if (!process.env.ADMIN_PASSWORD) { console.error('Set ADMIN_PASSWORD (password of shafic@iuiupark.app)'); process.exit(1); }

const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${KEY}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'shafic@iuiupark.app', password: process.env.ADMIN_PASSWORD, returnSecureToken: true }),
});
const { idToken, error } = await r.json();
if (!idToken) { console.error('admin sign-in failed:', error?.message); process.exit(1); }

const j = await (await fetch(`${FS}/users?pageSize=300`, { headers: { authorization: `Bearer ${idToken}` } })).json();
if (j.error) { console.error('cannot list users:', j.error.status); process.exit(1); }

const staff = {};
for (const d of j.documents ?? []) {
  const uid = d.name.split('/').pop();
  const f = d.fields ?? {};
  staff[uid] = { role: f.role?.stringValue ?? '', active: f.is_active?.booleanValue !== false };
}
process.stdout.write(JSON.stringify({ staff, device_accounts: { [deviceUid]: 'parking_esp32' } }, null, 2) + '\n');
