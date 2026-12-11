# ESP32 Integration Handover — 13 December 2026

> Status on 10 Dec 2026: firmware **reviewed and prepared but NOT compiled and NOT tested on hardware**
> (no Arduino toolchain on the laptop, ESP32 not available). Everything below marked ☐ is
> outstanding hardware acceptance work.

## 1. Architecture

```
 ESP32 (parking_esp32) ──HTTPS, validated TLS──►  Firebase Realtime Database  ◄── realtime ── Dashboard (Vercel)
   signs in as esp32@iuiupark.app                devices/parking_esp32/…                  staff sign in (Firebase Auth)
                                                                                          business data in Firestore
```

| Path (RTDB) | Written by | Purpose |
|---|---|---|
| `devices/parking_esp32/status` | ESP32, every 3 s | heartbeat `{online, last_seen(server time), uptime_ms, ip, rssi, fw, boot_reason, emergency}` |
| `devices/parking_esp32/sensors/slots/{L1..R3}` | ESP32 | `{occupied, distance}` |
| `devices/parking_esp32/sensors/{entrance,exit}` | ESP32 | `{detected}` |
| `devices/parking_esp32/sensors/smoke` | ESP32 | `{alert, value}` |
| `devices/parking_esp32/commands/{id}` | staff (dashboard) | `{command, issued_by, created_at, expires_at, …}` — expires after 20 s |
| `devices/parking_esp32/acks/{id}` | ESP32 | `{result: done \| expired \| rejected, at}` |
| `devices/parking_esp32/events/{push}` | ESP32 | event log (vehicle, fire, command, sync) |
| `devices/parking_esp32/info` | admin | name / type / lot |
| `device_accounts/{uid}` | owner/admin | binds the ESP32 login to `parking_esp32` (required by the rules) |

Dashboard rules of thumb:
* Device **online** = heartbeat newer than **15 s**. Otherwise every slot shows **unknown / “no live reading”** (last value is shown as *stale*), the lot is never shown as full or free, and gate buttons refuse with *“ESP32 offline — gate NOT opened”*.
* Commands are **at-most-once**: the ESP32 deletes a command before running it; if it has expired it is discarded and acknowledged `expired` (verified with the emulator simulator).

## 2. Project facts

| Item | Value |
|---|---|
| Firebase project | `iuiu-smart-parking` |
| RTDB URL | `https://iuiu-smart-parking-default-rtdb.firebaseio.com` |
| Device id | `parking_esp32` |
| Device login | `esp32@iuiupark.app` (password only in `secrets.h` / with the project owner) |
| Firmware | `firmware/iuiu_smart_parking_firebase/iuiu_smart_parking_firebase.ino` (v2.1.0) |
| Root CAs | `firmware/iuiu_smart_parking_firebase/firebase_roots.h` (GTS Root R1/R4 + GlobalSign, verified 10 Dec against live chains) |
| Deployed frontend | https://iuiuparking.obitatech.com (release `3d1f7f6`, Vercel `dpl_8Sf8Y9kSxjp72cswB61FCKepjN6z`) — dashboards show "No live data" and keep the 6-slot total until the ESP32 heartbeats |
| Hardware available | 13 Dec 2026 — nothing has been flashed or physically tested yet; the live site correctly reports "ESP32: OFFLINE · never connected" |

## 3. Toolchain (to install on 13 Dec — requires approval)

* **Arduino IDE 2.x** (or `arduino-cli`).
* Board package **esp32 by Espressif Systems** (core 2.0.x or 3.x — the watchdog code supports both). Board: **ESP32 Dev Module**.
* Libraries (already present in `Documents/Arduino/libraries`): **ArduinoJson 7.4.3** (v7 required), **ESP32Servo**, **LiquidCrystal_I2C**.
* Partition scheme: default (“Default 4MB with spiffs”) is sufficient.

## 4. Hardware pin map (unchanged from the original board)

| Function | GPIO |
|---|---|
| Shared ultrasonic TRIG | 13 |
| Echo — entrance / exit | 12 / 14 |
| Echo — L1, L2, L3 | 32, 35, 39 |
| Echo — R1, R2, R3 | 2, 15, 18 |
| MQ-2 smoke (analog) | 34 (threshold 1300) |
| Servo — entrance / exit | 26 / 27 (closed 0°, open 90°) |
| DFPlayer RX2 / TX2 | 33 / 25 (9600 baud) |
| LCD 16×2 I²C | address 0x27 (SDA 21 / SCL 22 default) |

DFPlayer tracks (unchanged): 1 welcome · 8 exit · 9 payment success · 10 goodbye · 11 fire alert. Volume 25/30.

⚠ Known electrical notes to check on the board (not changed): GPIO 2, 12 and 15 are ESP32 strapping pins — an echo line held HIGH at boot on GPIO 12 can stop the board from booting. If boot problems appear, disconnect the GPIO 12 sensor while powering up and report back before re-wiring (pin changes need approval).

## 5. Configure `secrets.h` (never commit it — it is gitignored)

```
cd firmware/iuiu_smart_parking_firebase
copy secrets.example.h secrets.h
```
Fill in: `WIFI_SSID`, `WIFI_PASSWORD`, `FIREBASE_API_KEY` (same `apiKey` as `frontend/src/firebase.ts`), `DEVICE_PASSWORD` (from the project owner — do not paste it into chat or docs). Leave `FIREBASE_DB_URL` and `DEVICE_EMAIL` as they are.

The ESP32 only joins **2.4 GHz** Wi-Fi.

## 6. Compile & upload

1. Arduino IDE → open `iuiu_smart_parking_firebase.ino` → Board *ESP32 Dev Module* → Port (COMx).
2. **Verify** (compile) first; fix nothing on the hardware side until it compiles cleanly.
3. **Upload**. If it hangs on “Connecting…”, hold **BOOT** until upload starts.
4. Open **Serial Monitor** at **115200 baud**.

## 7. Serial Monitor — what healthy looks like

```
[BOOT] IUIU Smart Parking 2.1.0-firebase starting (parking_esp32)
[BOOT] Reset reason: power_on
[BOOT] Ready (local control active; cloud sync when connected)
[NET] Wi-Fi back, IP 192.168.x.x
[TIME] NTP synced (...)
[AUTH] Signed in to Firebase as device
[CLOUD] Firebase reachable
[SYNC] Full sensor sync complete
```
Problems: `[AUTH] Sign-in FAILED` → secrets.h; `403 … device not authorised` → `device_accounts` binding missing (Stage “RTDB bootstrap” in PROJECT_STATUS.md); TLS errors before `[TIME] NTP synced` are expected for a few seconds.

## 8. Acceptance tests (☐ = to do on 13 Dec)

| # | Test | Pass criteria |
|---|---|---|
| ☐ 1 | Device auth | Serial shows `[AUTH] Signed in`; no 401/403 |
| ☐ 2 | Heartbeat | Dashboard pill turns **ESP32: online** within ~5 s; Devices page shows IP/firmware |
| ☐ 3 | Slots | Cover each of L1…R3 (<10 cm) → that slot turns occupied on the dashboard within ~2 s; uncover → vacant |
| ☐ 4 | Entrance / exit sensors | Car at entrance → entrance attendant gets the “vehicle detected” popup; exit → exit attendant notified |
| ☐ 5 | Gate (entrance) | Entrance attendant → Gate Control → Open → servo 90° for 5 s then 0°; toast “Gate opened (confirmed by ESP32)” |
| ☐ 6 | Gate (exit) | Checkout → exit servo opens, LCD “PAYMENT OK”, track 9 |
| ☐ 7 | Expired command | Unplug Wi-Fi, press Open (should be refused as offline); queue via a test → reconnect after >20 s → command acknowledged `expired`, gate does **not** move |
| ☐ 8 | LCD | Admin → Devices → LCD message → shows for 5 s |
| ☐ 9 | DFPlayer | Boot plays track 1; car at entrance plays 1; exit leave plays 10 |
| ☐ 10 | Smoke | Smoke near MQ-2 → LCD “FIRE ALERT”, track 11, dashboards show fire alert; gate commands rejected while active |
| ☐ 11 | Power loss | Pull power, restore → boots, gates close to 0°, reconnects, full sync, online again without laptop |
| ☐ 12 | Wi-Fi loss | Turn router off 2 min → LCD “OFFLINE MODE”, sensors/LCD/fire alarm still work locally, dashboard shows OFFLINE + stale; router on → auto-reconnect + full sync |
| ☐ 13 | Internet loss (Wi-Fi up, no internet) | back-off messages, no crash; recovers when internet returns (auto-restart after 15 min if never recovers) |
| ☐ 14 | Token refresh | Leave running > 60 min → `[AUTH] Token refreshed` around 50 min, no 401 storm |
| ☐ 15 | Extended run | 8 h+ with heartbeat continuity; note any watchdog resets (`boot_reason`) |

## 9. Known limitations

* Not compiled yet; compile errors (library/core API differences) may need small fixes.
* Ultrasonic reads are blocking (`pulseIn`, up to ~0.4 s per loop) — unchanged from the original design.
* `emergency_open_all` keeps gates open until the ESP32 is rebooted (intentional fail-safe).
* On smoke detection the firmware raises the local alarm but **does not** automatically open the gates (same as the original firmware) — decide whether gates should auto-open on fire.
* RTDB `events` and `lots/*/feed` grow over time; add periodic cleanup later.
* Gate audit records in Firestore (`gate_commands`) record that a command was sent, not that the gate physically moved (the RTDB `acks` show execution).
