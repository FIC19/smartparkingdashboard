#!/usr/bin/env node
/**
 * Rotate ONE staff account's password on the live Firebase project, interactively.
 *
 *   node scripts/rotate-staff-password.mjs <username>
 *
 * Run it in your own PowerShell window (it needs a real keyboard: input is hidden).
 * - Signs in with the CURRENT password, then sets the NEW one (Firebase Auth REST API).
 * - The account's UID, its Firestore profile and its role are not touched.
 * - Verifies the change by signing in again with the new password.
 * - Passwords are never printed, logged or written to disk.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = readFileSync(path.join(here, '..', 'frontend', 'src', 'firebase.ts'), 'utf8');
const API_KEY = (cfg.match(/apiKey:\s*["']([^"']+)["']/) || [])[1];
if (!API_KEY) { console.error('Could not read apiKey from frontend/src/firebase.ts'); process.exit(1); }

const username = (process.argv[2] || '').trim();
if (!username) { console.error('Usage: node scripts/rotate-staff-password.mjs <username>'); process.exit(1); }
const email = `${username.toLowerCase()}@iuiupark.app`;

function ask(prompt) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) { console.error('Run this in an interactive terminal.'); process.exit(1); }
    process.stdout.write(prompt);
    const stdin = process.stdin; let value = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData);
        process.stdout.write('\n'); resolve(value);
      } else if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
      else if (ch === '\u007f' || ch === '\b') { value = value.slice(0, -1); }
      else { value += ch; }
    };
    stdin.on('data', onData);
  });
}

async function call(method, body) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `HTTP ${r.status}`);
  return j;
}

const strong = (p) => p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

console.log(`Rotating password for ${email}`);
const current = await ask('Current password: ');
let signIn;
try { signIn = await call('signInWithPassword', { email, password: current, returnSecureToken: true }); }
catch (e) { console.error(`Sign-in with the current password failed: ${e.message}`); process.exit(1); }
const uid = signIn.localId;

const next = await ask('New password (12+ chars, upper, lower, digit, symbol): ');
if (!strong(next)) { console.error('Too weak — nothing changed.'); process.exit(1); }
if (next === current) { console.error('New password equals the current one — nothing changed.'); process.exit(1); }
if (await ask('Repeat new password: ') !== next) { console.error('Passwords differ — nothing changed.'); process.exit(1); }

try { await call('update', { idToken: signIn.idToken, password: next, returnSecureToken: false }); }
catch (e) { console.error(`Update failed: ${e.message} — password unchanged.`); process.exit(1); }

try {
  const check = await call('signInWithPassword', { email, password: next, returnSecureToken: true });
  if (check.localId !== uid) throw new Error('UID mismatch');
  console.log(`✔ Password changed and verified for ${email} (UID unchanged).`);
  console.log('  Other open sessions of this account will be signed out on their next token refresh.');
} catch (e) { console.error(`Changed, but verification sign-in failed: ${e.message}`); process.exit(1); }
