#!/usr/bin/env node
/**
 * IUIU Smart Parking — one-time Firebase setup.
 *
 *   SEED_PASSWORD='...' node scripts/seed-firebase.mjs
 *
 * • Creates the staff logins in Firebase Auth (username@iuiupark.app) + their Firestore profiles
 * • Creates the ESP32 device login (esp32@iuiupark.app) and writes firmware/secrets.h
 * • Seeds Firestore: lot "main-lot", slot type, slots L1–R3, main entrance & exit
 * • Registers the ESP32 under devices/parking_esp32/info in the Realtime Database
 *
 * Safe to re-run: existing accounts/documents are left as they are.
 * NOTE (2026-12-10): already run against the live project. With the role-based rules,
 * RTDB staff/ and device_accounts/ must also exist — see scripts/rtdb-bootstrap.mjs.
 * Works through the normal security rules (no admin credentials needed).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fbSrc = readFileSync(join(ROOT, 'frontend/src/firebase.ts'), 'utf8');
const API_KEY = fbSrc.match(/apiKey:\s*"([^"]+)"/)[1];
const PROJECT = fbSrc.match(/projectId:\s*"([^"]+)"/)[1];
const RTDB_URL = fbSrc.match(/databaseURL:\s*"([^"]+)"/)[1];
const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

const PASSWORD = process.env.SEED_PASSWORD;
if (!PASSWORD || PASSWORD.length < 6) {
  console.error('Set SEED_PASSWORD (min 6 chars) — the password given to every staff login.');
  process.exit(1);
}

const LOT = 'main-lot';
const STAFF = [
  { username: 'shafic', role: 'admin' },             // must be first (bootstrap admin)
  { username: 'allan',  role: 'attendant' },
  { username: 'SHAN',   role: 'entrance_attendant' },
  { username: 'TARA',   role: 'exit_attendant' },
  { username: 'DAPHI',  role: 'entrance_display' },
];
const SLOTS = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'];
const DEVICE_ID = 'parking_esp32';
const DEVICE_EMAIL = 'esp32@iuiupark.app';

// ── helpers ──────────────────────────────────────────────────────────────────
async function idt(path, body) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${path}?key=${API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...body, returnSecureToken: true }),
  });
  return r.json();
}

/** Sign up, or sign in if the account already exists. Returns { uid, token, created }. */
async function account(email, password) {
  const up = await idt('signUp', { email, password });
  if (up.idToken) return { uid: up.localId, token: up.idToken, created: true };
  if (up.error?.message !== 'EMAIL_EXISTS') throw new Error(`${email}: ${up.error?.message}`);
  const inn = await idt('signInWithPassword', { email, password });
  if (!inn.idToken) throw new Error(`${email} exists but sign-in failed (${inn.error?.message}) — password differs?`);
  return { uid: inn.localId, token: inn.idToken, created: false };
}

const val = v =>
  v === null ? { nullValue: null }
  : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } }
  : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } }
  : { stringValue: String(v) };

/** Create a Firestore doc only if it doesn't exist yet. */
async function createDoc(token, path, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, val(v)]));
  const r = await fetch(`${FS}/${path}?currentDocument.exists=false`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ fields }),
  });
  if (r.ok) return 'created';
  const j = await r.json();
  if (j.error?.status === 'FAILED_PRECONDITION' || j.error?.status === 'ALREADY_EXISTS') return 'exists';
  throw new Error(`${path}: ${j.error?.status} ${j.error?.message}`);
}

async function rtdbPatch(token, path, data) {
  const r = await fetch(`${RTDB_URL}/${path}.json?auth=${token}`, { method: 'PATCH', body: JSON.stringify(data) });
  if (!r.ok) throw new Error(`rtdb ${path}: ${r.status} ${await r.text()}`);
}

// ── run ──────────────────────────────────────────────────────────────────────
const now = new Date().toISOString();
let adminToken;

for (const u of STAFF) {
  const email = `${u.username}@iuiupark.app`.toLowerCase();
  const acc = await account(email, PASSWORD);
  if (u.role === 'admin') adminToken = acc.token;
  const res = await createDoc(adminToken ?? acc.token, `users/${acc.uid}`, {
    username: u.username, email, role: u.role,
    first_name: u.username, last_name: '', full_name: u.username, phone: '',
    is_active: true, date_joined: now,
  });
  console.log(`user  ${u.username.padEnd(8)} ${u.role.padEnd(19)} auth:${acc.created ? 'created' : 'exists'} profile:${res}`);
}

const seeds = [
  [`lots/${LOT}`, {
    name: 'IUIU Main Lot', location: 'Islamic University in Uganda', is_active: true, firebase_node: 'main',
    lost_receipt_fee: 5000, lost_ticket_fee: 10000, no_plate_fee: 2000, created_at: now, updated_at: now,
  }],
  ['slot_types/car', {
    name: 'Standard Car', vehicle_class: 'car', hourly_rate: 1000, flat_rate: 1000, daily_max_rate: null,
    grace_period_minutes: 15, color_hex: '#16a34a', description: 'Standard car bay',
  }],
  ...SLOTS.map(s => [`slots/slot-${s}`, {
    lot: LOT, slot_number: s, sensor_id: s, status: 'vacant', slot_type: 'car',
    slot_type_detail: { id: 'car', name: 'Standard Car', vehicle_class: 'car', hourly_rate: 1000, flat_rate: 1000,
      daily_max_rate: null, grace_period_minutes: 15, color_hex: '#16a34a', description: '' },
    last_updated: now,
  }]),
  ['entrances/main-entrance', { lot: LOT, name: 'Main Entrance', sensor_id: 'entrance', camera_ip: '', servo_channel: 0, is_active: true }],
  ['exits/main-exit',         { lot: LOT, name: 'Main Exit',     sensor_id: 'exit',     servo_channel: 1, is_active: true }],
];
for (const [path, data] of seeds) console.log(`doc   ${path.padEnd(24)} ${await createDoc(adminToken, path, data)}`);

// ESP32 device login
const secretsPath = join(ROOT, 'firmware/iuiu_smart_parking_firebase/secrets.h');
let devicePassword;
if (existsSync(secretsPath)) {
  devicePassword = readFileSync(secretsPath, 'utf8').match(/DEVICE_PASSWORD\s*=\s*"([^"]+)"/)?.[1];
}
devicePassword ??= randomBytes(18).toString('base64url');
const dev = await account(DEVICE_EMAIL, devicePassword);
console.log(`device ${DEVICE_EMAIL} auth:${dev.created ? 'created' : 'exists'}`);

await rtdbPatch(adminToken, `devices/${DEVICE_ID}/info`, { name: 'Main ESP32 controller', device_type: 'entrance_unit', lot: LOT, notes: '' });
console.log(`rtdb  devices/${DEVICE_ID}/info set`);

if (!existsSync(secretsPath)) {
  mkdirSync(dirname(secretsPath), { recursive: true });
  writeFileSync(secretsPath, `// Generated by scripts/seed-firebase.mjs — DO NOT COMMIT (gitignored)
#pragma once
const char* WIFI_SSID       = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";

const char* FIREBASE_API_KEY = "${API_KEY}";
const char* FIREBASE_DB_URL  = "${RTDB_URL}";
const char* DEVICE_EMAIL     = "${DEVICE_EMAIL}";
const char* DEVICE_PASSWORD  = "${devicePassword}";
`);
  console.log(`wrote ${secretsPath}`);
}
console.log('done');
