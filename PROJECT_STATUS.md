# IUIU Smart Parking — Project Status (10 Dec 2026)

Resume point for 13 Dec 2026. Verified ✅ · Prepared, awaiting approval ⏸ · Not done / untested ☐

## Architecture
Vercel (React/Vite frontend) → Firebase Auth + Firestore (business data) + Realtime Database (live hardware, commands, dashboard sync). ESP32 talks directly to RTDB. Django/PostgreSQL code (`backend/`, `render.yaml`) is legacy and kept untouched.

## Audit findings (10 Dec)
* Branch `main`, in sync with `origin/main` (GitHub `FIC19/smartparkingdashboard`). All work below is **uncommitted**.
* ⚠ **The git remote URL contains a GitHub personal access token** → revoke it on GitHub and reset the remote to a token-free URL.
* Firebase Auth: 7 accounts — shafic, allan, shan, tara, daphi (`@iuiupark.app`), esp32@iuiupark.app, and an older `kasiryeshafic19@gmail.com` (never signed in, no profile → no access).
* Firestore profiles: shafic admin · allan attendant · SHAN entrance_attendant · TARA exit_attendant · DAPHI entrance_display — all active. Lot `main-lot`, slots L1–R3 (6), main-entrance, main-exit, slot type `car`. **No tickets/transactions yet.**
* ⚠ **Role conflict in legacy RTDB records:** RTDB `users/SHAN = exit_attendant`, `users/TARA = entrance_attendant` (opposite of Firestore). Firestore is what the app uses; **not changed** — confirm which is correct.
* ⚠ **Legacy plaintext passwords** in RTDB `users/` (SHAN, TARA, qa_exit_test, shafic). Treat as exposed.
* Legacy RTDB data from June–July 2026 (not shown by the current app): tickets 4, manual_entries 13, service_exits 6, print_logs 4, audit_logs 3, pricing 6, plus `iot`, `sensor_states`, `commands`, `events`. Preserved.
* RTDB `devices/parking_esp32/info` registered; no heartbeat ever received.

## Done this session
| | Item |
|---|---|
| ✅ | Role-based **Firestore rules** + **RTDB rules** (`firestore.rules`, `database.rules.json` via `scripts/build-database-rules.mjs`) — **74/74 emulator tests pass** (`firebase-tests/rules.test.mjs`) |
| ✅ | Hardware-offline behaviour: Firebase vs ESP32 status pill; 15 s heartbeat window; slots `unknown` + stale last-known value; lot never shown full/free from missing data; display shows “NO LIVE DATA”; gate actions refused when offline with honest messages |
| ✅ | Command queue with 20 s expiry, at-most-once execution, ESP32 acknowledgements (`done/expired/rejected`) |
| ✅ | Bug fixes: cash checkout failed (`undefined` field); admin user creation logged admin out; analytics counted unknown slots as available; misleading “Gate opened” toasts; device lot shown “Unassigned” |
| ✅ | Admin “Devices & IoT Health” page (existing DeviceManagement view, now reachable) |
| ✅ | Inactive / profile-less accounts are rejected at login with a clear message |
| ✅ | Firmware v2.1 prepared: validated TLS, NTP, token refresh, Wi-Fi/cloud back-off, full resync, watchdog, self-restart, expiring at-most-once commands, acks. **Pins and audio tracks unchanged.** |
| ✅ | Emulator end-to-end (local only, `demo-iuiu`): logins for all 5 roles + inactive refusal, session persistence, ticket issue + receipt, checkout (cash), flat-fee payment → transaction, user creation + role mirror, ESP32 simulator online/offline/expiry, gate command round-trip |
| ✅ | `tsc` clean; production build OK; no secrets/localhost in bundle |
| ✅ | Read-only backup: `C:\Users\ALLANTOMMY\smart_parking_backups\2026-12-10-pre-rules\` (contains legacy plaintext passwords — keep local, delete after cleanup) |
| ✅ | Rollback copies of live rules: `rules-rollback/` |

## ⏸ Awaiting approval (in this order)
1. **RTDB bootstrap** (live write, additive): create `staff/{uid}` for the 5 staff and `device_accounts/{esp32 uid} = parking_esp32`. File: `scripts/rtdb-bootstrap.mjs` → `firebase database:update / rtdb-bootstrap.json`.
2. **Deploy rules**: `firebase deploy --only firestore:rules,firestore:indexes,database --project iuiu-smart-parking`. Removes the admin bootstrap rule.
   *Rollback:* copy files from `rules-rollback/` back and redeploy (≈1 min).
3. **Commit + push** to `main` (excluding `memory/`, secrets).
4. **Vercel**: authorise the Vercel connector for team scope (link will be provided), connect repo, deploy; then add the Vercel domain to Firebase Auth → Settings → Authorized domains.
5. **Legacy cleanup** (separate approval): delete RTDB `users/` plaintext passwords after confirming the backup; rotate those passwords if reused anywhere.

## ☐ Outstanding
* Hardware integration & acceptance — see `ESP32_INTEGRATION_HANDOVER.md` (needs Arduino IDE + esp32 core install — approval).
* Mobile layout check on a real phone (window resize was not possible in the test browser).
* Lint: `npm run lint` fails — ESLint is not installed/configured in `frontend/` (pre-existing).
* Bundle size warning (1.29 MB JS) — consider code splitting later.
* Vehicle-type pricing: `calculated_fee` on tickets is 0 at issue; exit fee logic not reviewed in depth.
* Migration of legacy RTDB business records into Firestore (decide whether needed).
* ✅ Staff passwords rotated to unique values (10 Dec 2026, confirmed by owner).

## How to test locally (no live data touched)
```
# terminal 1 (needs Java 21+: Android Studio's JBR works)
set JAVA_HOME=C:\Program Files\Android\Android Studio\jbr
firebase emulators:start --only auth,firestore,database --project demo-iuiu
# terminal 2
node firebase-tests/seed-emulator.mjs            # test password: Test@12345
cd frontend && set VITE_USE_FIREBASE_EMULATORS=true && npx vite --port 5174
# optional: fake ESP32 for 60 s with L1 and R2 occupied
node firebase-tests/simulate-esp32.mjs 60 L1,R2
# rules tests
npm --prefix firebase-tests test
```
