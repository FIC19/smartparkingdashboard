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
| ✅ | Role-based **Firestore rules** + **RTDB rules** (`firestore.rules`, `database.rules.json` via `scripts/build-database-rules.mjs`) — **75/75 emulator tests pass** (`firebase-tests/rules.test.mjs`) |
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

## Production (live since 10 Dec 2026)
| Item | Value |
|---|---|
| URL | https://iuiuparking.obitatech.com (also https://smartparkingdashboard.vercel.app) |
| Vercel | team `fic19s-projects`, project `smartparkingdashboard`, Git-linked to `FIC19/smartparkingdashboard` `main` (push to main = production deploy) |
| Live deployment | `dpl_7t4rWoGsHmmoEp6RWV6hiDMC9cky` (commit `c91cc0b`); rollback target `dpl_CpePRTfppDZjLhoYYQwKWSAAH7ZB` (`cb462ea`) |
| DNS (Namecheap) | `CNAME iuiuparking → <vercel-dns target>`, `TXT _vercel` verification — no other obitatech.com records touched |
| TLS | Let's Encrypt, CN=iuiuparking.obitatech.com, valid to 10 Mar 2027; HTTP→HTTPS 308; HSTS on |
| Security | Role-based Firestore + RTDB rules deployed; legacy RTDB `users/` (plaintext passwords) now denied to everyone; unauthenticated probes denied; staff passwords rotated |

## Responsive UI, icons + skeleton loaders (released 11 Dec 2026 — university prototype)
* Skeleton loaders replace every spinner (`components/Skeleton.tsx`); shown only after 180 ms; real error state with *Try again*; no false zeros ("—" / "No live data · 6 slots"); reduced-motion respected. Action buttons keep text progress ("Signing in…").
* Responsive layer (`components/responsive.tsx`): phone (<768) hamburger + drawer (closes on navigation / Esc / backdrop, includes account + Sign Out); tablet (768–1023) icon sidebar, expandable; desktop unchanged. Stat cards 2-up on phones, 1-up below 360 px; tables scroll inside their card; charts scale to width; 16 px inputs; 44 px menu targets; visible focus ring.
* Connection pill is a compact "● DB ● ESP32" button on phones (tap for details); full text on desktop.
* Public entrance panel: fixed 100vw overflow; unknown count shown as "?" + "Live availability unknown · 6 spaces".
* Verified in a desktop browser (viewport emulation, emulator data) at 320/360/390/412/480/768/1024/1280/1440/1920 for all 5 roles and every menu page: **0 pages with horizontal page scroll** (138 page checks). Landscape 740×360 checked. **Not yet checked on a physical phone.**
* Lucide icon set (`components/Icon.tsx`) replaces emoji UI icons; status colours kept; icon-only buttons labelled.
* Lint: the 14 warnings added by the skeleton work were fixed; 17 older non-blocking warnings remain (deliberately left).
* Accepted by the owner from preview `dpl_AgAbnK5mgvasaXXhLBrsuKJzAyrc`; released to production — see *Final deployment* below.

## Local network note (DNS)
The Wi-Fi gateway's DNS (192.168.158.202, phone-hotspot/carrier) returns NXDOMAIN for `*.vercel.app` and the custom domain while public resolvers answer correctly. This PC's Wi-Fi adapter now uses Cloudflare 1.1.1.1/1.0.0.1 with DoH. Rollback (admin PowerShell): `Set-DnsClientServerAddress -InterfaceAlias 'Wi-Fi' -ResetServerAddresses`. Other users on the same carrier resolver may also fail to reach the site; long-term options are listed in the final report.

## Final deployment (11 Dec 2026 — development frozen until 13 Dec)
| Item | Value |
|---|---|
| Release commit | `3d1f7f6` (FIC19/smartparkingdashboard `main`) |
| Production deployment | `dpl_8Sf8Y9kSxjp72cswB61FCKepjN6z` — READY, bundle `index-jJafQPvN.js` (identical to the verified build) |
| Rollback | previous production `dpl_7t4rWoGsHmmoEp6RWV6hiDMC9cky` (`c91cc0b`); older `dpl_CpePRTfppDZjLhoYYQwKWSAAH7ZB` (`cb462ea`) |
| Smoke test | site 200, deep link 200, new UI strings present; RTDB 401 / Firestore 403 for unauthenticated requests (reachable and locked) |
| Verified before release | 75/75 rules tests, tsc, build, 0 lint errors (17 old warnings), all 5 roles at 320–1920 px with no horizontal page scroll |
| Note | A later docs-only commit records these IDs; Vercel redeploys it with identical app code |

## ☐ Outstanding — resume 13 Dec 2026 (development frozen until then)
1. **Owner:** add `iuiuparking.obitatech.com` to Firebase Auth → Settings → Authorized domains (if not yet done).
2. **Owner:** log in on production with all 5 roles (real passwords entered by the owner).
3. **ESP32 (13 Dec):** install toolchain (approval), create `secrets.h`, flash firmware v2.1, run the acceptance tests in `ESP32_INTEGRATION_HANDOVER.md` §8; confirm the dashboards switch from "No live data" to live slot readings and gate commands round-trip.
4. Physical phone / POS check of the responsive layout (only browser emulation so far).
5. Later / optional: 17 non-blocking lint warnings, bundle size (1.34 MB JS), vehicle-type pricing review, legacy RTDB data migration decision.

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
