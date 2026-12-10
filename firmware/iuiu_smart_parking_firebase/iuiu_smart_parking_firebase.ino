/*
 * =====================================================================================
 *  IUIU SMART PARKING — ESP32 controller, Firebase Realtime Database edition  (v2.1)
 *
 *  ESP32 ──HTTPS (validated TLS)──► Firebase Realtime Database ◄──realtime── dashboard
 *
 *  Writes  devices/<DEVICE_ID>/
 *    status              heartbeat every 3 s {online, last_seen(server), uptime_ms, ip, rssi, fw, boot_reason}
 *    sensors/slots/<L1…> {occupied, distance}   on change + full resync after (re)connect
 *    sensors/entrance    {detected}             "
 *    sensors/exit        {detected}             "
 *    sensors/smoke       {alert, value}         "
 *    events/<push>       notable events (vehicle, fire, command results, boot)
 *    acks/<cmdId>        {result: done|expired|rejected, at}
 *  Reads   devices/<DEVICE_ID>/commands/<cmdId> {command, expires_at, …}
 *    Each command is DELETED FIRST (at-most-once), then run — unless it has expired,
 *    in which case it is discarded and acknowledged as "expired". A gate command issued
 *    while the controller was offline therefore never fires late.
 *
 *  Resilience: auto Wi-Fi reconnect with back-off · NTP time (needed for TLS + expiry) ·
 *  Firebase token refresh · cloud back-off · sensors/LCD/fire alarm keep working offline ·
 *  task watchdog · self-restart if the network is unrecoverable for too long.
 *
 *  Board: "ESP32 Dev Module"  ·  Libraries: LiquidCrystal_I2C, ESP32Servo, ArduinoJson ≥ 7
 *  Secrets: secrets.h (see secrets.example.h) — never commit it.
 * =====================================================================================
 */

#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <time.h>
#include <esp_task_wdt.h>
#include "secrets.h"
#include "firebase_roots.h"

// Forward declarations
void cloudFailed();
void cloudOk();

const char* DEVICE_ID  = "parking_esp32";
const char* FW_VERSION = "2.1.0-firebase";

// ==========================================
//  PIN MAP — unchanged from the original board
// ==========================================
const int SHARED_TRIG_PIN    = 13;
const int MQ2_SMOKE_PIN      = 34;

const int SERVO_ENTRANCE_PIN = 26;
const int SERVO_EXIT_PIN     = 27;

const int ECHO_ENTRANCE      = 12;
const int ECHO_EXIT          = 14;
const int ECHO_SLOT1         = 32;  // L1
const int ECHO_SLOT2         = 35;  // L2
const int ECHO_SLOT3         = 39;  // L3
const int ECHO_SLOT4         = 2;   // R1
const int ECHO_SLOT5         = 15;  // R2
const int ECHO_SLOT6         = 18;  // R3

#define RXD2 33
#define TXD2 25

// Servo angles (unchanged)
const int GATE_CLOSED_DEG = 0;
const int GATE_OPEN_DEG   = 90;

// ==========================================
//  TIMING & CALIBRATION
// ==========================================
const int DISTANCE_THRESHOLD = 10;    // cm
const int SMOKE_THRESHOLD    = 1300;  // MQ-2 analog
const unsigned long GATE_OPEN_DURATION = 5000;   // ms (dashboard may override, max 30 s)

const unsigned long pollInterval       = 700;
const unsigned long heartbeatInterval  = 3000;
const unsigned long slotCheckInterval  = 1000;
const unsigned long smokeCheckInterval = 500;
const unsigned long tokenLifetimeMs    = 50UL * 60UL * 1000UL;  // ID tokens live 60 min

const uint32_t WDT_TIMEOUT_S              = 30;
const unsigned long WIFI_RESTART_AFTER_MS  = 5UL * 60UL * 1000UL;   // no Wi-Fi for 5 min → reboot
const unsigned long CLOUD_RESTART_AFTER_MS = 15UL * 60UL * 1000UL;  // Wi-Fi ok but no Firebase for 15 min → reboot

// ==========================================
//  AUDIO (DFPlayer Mini) — track mapping unchanged
// ==========================================
void executeAudioCommand(uint8_t command, uint8_t dat1, uint8_t dat2) {
  uint16_t checksum = 0xFFFF - (0xFF + 0x06 + command + 0x00 + dat1 + dat2) + 1;
  uint8_t buffer[] = {0x7E, 0xFF, 0x06, command, 0x00, dat1, dat2,
                      (uint8_t)(checksum >> 8), (uint8_t)(checksum & 0xFF), 0xEF};
  for (int i = 0; i < 10; i++) Serial2.write(buffer[i]);
}
void playTrack(int t)           { Serial.printf("[AUDIO] Track #%d\n", t); executeAudioCommand(0x03, 0x00, (uint8_t)t); }
void playWelcomeAudio()         { playTrack(1); }
void playExitAudio()            { playTrack(8); }
void playPaymentSuccessAudio()  { playTrack(9); }
void playGoodbyeAudio()         { playTrack(10); }
void playFireAlertAudio()       { playTrack(11); }

// ==========================================
//  STATE
// ==========================================
LiquidCrystal_I2C lcd(0x27, 16, 2);
Servo entranceServo;
Servo exitServo;

unsigned long lastPollTime = 0, lastHeartbeatTime = 0, lastSlotCheckTime = 0, lastSmokeTime = 0;
unsigned long entranceGateTimer = 0, exitGateTimer = 0;
unsigned long entranceGateDuration = GATE_OPEN_DURATION, exitGateDuration = GATE_OPEN_DURATION;
bool isEntranceGateOpen = false, isExitGateOpen = false;

bool currentEntState = false, currentExtState = false, currentFireState = false, emergencyMode = false;
int  currentSmokeValue = 0;
bool currentSlotStates[] = {false, false, false, false, false, false};
float currentSlotDist[]  = {999, 999, 999, 999, 999, 999};
const char* slotNames[]  = {"L1", "L2", "L3", "R1", "R2", "R3"};

String currentTopLine = "", currentBottomLine = "";
bool serverOverrodeLCD = false;
unsigned long lcdReleaseTime = 0;

// Network / cloud health
unsigned long wifiLostAt = 0, nextWifiAttempt = 0, wifiBackoff = 2000;
unsigned long lastCloudOk = 0, cloudBackoffUntil = 0, cloudBackoff = 1000;
bool timeSynced = false;
bool needFullSync = true;         // publish every sensor after boot / reconnect
const char* bootReason = "power_on";

// ==========================================
//  SENSORS & LCD
// ==========================================
float getCleanDistance(int echoPin) {
  long total = 0; int valid = 0;
  for (int i = 0; i < 3; i++) {
    digitalWrite(SHARED_TRIG_PIN, LOW);  delayMicroseconds(2);
    digitalWrite(SHARED_TRIG_PIN, HIGH); delayMicroseconds(10);
    digitalWrite(SHARED_TRIG_PIN, LOW);
    long d = pulseIn(echoPin, HIGH, 15000);
    if (d > 0) { total += d; valid++; }
    delayMicroseconds(500);
  }
  if (valid == 0) return 999.0;
  return (total / valid) * 0.034 / 2;
}

void updateScreen(String top, String bottom) {
  top = top.substring(0, 16); bottom = bottom.substring(0, 16);
  if (top != currentTopLine || bottom != currentBottomLine) {
    lcd.clear();
    lcd.setCursor(0, 0); lcd.print(top);
    lcd.setCursor(0, 1); lcd.print(bottom);
    currentTopLine = top; currentBottomLine = bottom;
  }
}

void idleScreen() {
  if (emergencyMode || currentFireState) return;
  if (WiFi.status() != WL_CONNECTED)      updateScreen("IUIU  PARKING", "OFFLINE MODE    ");
  else                                    updateScreen("IUIU  PARKING", "SYSTEM  READY   ");
}

// ==========================================
//  WATCHDOG (works on Arduino-ESP32 core 2.x and 3.x)
// ==========================================
void watchdogBegin() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = { .timeout_ms = WDT_TIMEOUT_S * 1000, .idle_core_mask = 0, .trigger_panic = true };
  if (esp_task_wdt_reconfigure(&cfg) != ESP_OK) esp_task_wdt_init(&cfg);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);
}
inline void feedWatchdog() { esp_task_wdt_reset(); }

// ==========================================
//  WI-FI (non-blocking, exponential back-off)
// ==========================================
void wifiBegin() {
  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  nextWifiAttempt = millis() + wifiBackoff;
}

void wifiService() {
  unsigned long now = millis();
  if (WiFi.status() == WL_CONNECTED) {
    if (wifiLostAt) {
      Serial.printf("[NET] Wi-Fi back, IP %s\n", WiFi.localIP().toString().c_str());
      wifiLostAt = 0; wifiBackoff = 2000; needFullSync = true; cloudBackoffUntil = 0;
      idleScreen();
    }
    return;
  }
  if (!wifiLostAt) { wifiLostAt = now ? now : 1; Serial.println("[NET] Wi-Fi lost — sensors keep running locally"); idleScreen(); }
  if (now - wifiLostAt > WIFI_RESTART_AFTER_MS) { Serial.println("[NET] Wi-Fi down too long — restarting"); delay(100); ESP.restart(); }
  if ((long)(now - nextWifiAttempt) >= 0) {
    Serial.printf("[NET] Reconnecting Wi-Fi (next try in %lus)\n", wifiBackoff / 1000);
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    nextWifiAttempt = now + wifiBackoff;
    wifiBackoff = min(wifiBackoff * 2, 60000UL);
  }
}

// ==========================================
//  TIME (NTP) — TLS certificate checks and command expiry need real time
// ==========================================
bool timeService() {
  if (timeSynced) return true;
  static bool started = false;
  if (WiFi.status() != WL_CONNECTED) return false;
  if (!started) { configTime(0, 0, "time.google.com", "pool.ntp.org"); started = true; }
  time_t now = time(nullptr);
  if (now > 1700000000) { timeSynced = true; Serial.printf("[TIME] NTP synced (%ld)\n", (long)now); }
  return timeSynced;
}

uint64_t epochMs() {
  struct timeval tv; gettimeofday(&tv, nullptr);
  return (uint64_t)tv.tv_sec * 1000ULL + tv.tv_usec / 1000;
}

// ==========================================
//  FIREBASE AUTH (device account)
// ==========================================
WiFiClientSecure dbTls;    // persistent connection to the Realtime Database
HTTPClient dbHttp;
String idToken = "", refreshToken = "";
unsigned long tokenObtainedAt = 0;

bool authPost(const String& url, const String& body, JsonDocument& out) {
  WiFiClientSecure* c = new WiFiClientSecure();
  c->setCACert(FIREBASE_ROOT_CAS);
  HTTPClient http;
  http.setTimeout(8000);
  bool ok = false;
  if (http.begin(*c, url)) {
    http.addHeader("Content-Type", "application/json");
    int code = http.POST(body);
    if (code == 200) ok = !deserializeJson(out, http.getStream());
    else Serial.printf("[AUTH] HTTP %d %s\n", code, code > 0 ? "" : http.errorToString(code).c_str());
    http.end();
  }
  delete c;
  feedWatchdog();
  return ok;
}

bool firebaseSignIn() {
  JsonDocument res;
  if (refreshToken.length()) {
    String body = "{\"grant_type\":\"refresh_token\",\"refresh_token\":\"" + refreshToken + "\"}";
    if (authPost(String("https://securetoken.googleapis.com/v1/token?key=") + FIREBASE_API_KEY, body, res)) {
      idToken = res["id_token"].as<String>(); refreshToken = res["refresh_token"].as<String>();
      tokenObtainedAt = millis(); Serial.println("[AUTH] Token refreshed");
      return true;
    }
    refreshToken = "";   // fall back to a full sign-in
  }
  JsonDocument req;
  req["email"] = DEVICE_EMAIL; req["password"] = DEVICE_PASSWORD; req["returnSecureToken"] = true;
  String body; serializeJson(req, body);
  if (authPost(String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") + FIREBASE_API_KEY, body, res)) {
    idToken = res["idToken"].as<String>(); refreshToken = res["refreshToken"].as<String>();
    tokenObtainedAt = millis(); Serial.println("[AUTH] Signed in to Firebase as device");
    return true;
  }
  Serial.println("[AUTH] Sign-in FAILED (check secrets.h / device account)");
  return false;
}

// ==========================================
//  CLOUD AVAILABILITY & BACK-OFF
// ==========================================
bool cloudReady() {
  if (WiFi.status() != WL_CONNECTED) return false;
  if (!timeService()) return false;
  if ((long)(millis() - cloudBackoffUntil) < 0) return false;
  if (idToken.length() && millis() - tokenObtainedAt < tokenLifetimeMs) return true;
  if (firebaseSignIn()) return true;
  cloudFailed();
  return false;
}

void cloudOk() {
  if (!lastCloudOk || cloudBackoff > 1000) Serial.println("[CLOUD] Firebase reachable");
  lastCloudOk = millis(); cloudBackoff = 1000; cloudBackoffUntil = 0;
}

void cloudFailed() {
  cloudBackoffUntil = millis() + cloudBackoff;
  Serial.printf("[CLOUD] Firebase unreachable — retry in %lus\n", cloudBackoff / 1000);
  cloudBackoff = min(cloudBackoff * 2, 60000UL);
  needFullSync = true;
}

// ==========================================
//  REALTIME DATABASE REST
// ==========================================
int rtdb(const char* method, const String& path, const String& body = "", String* response = nullptr) {
  if (!cloudReady()) return -1;
  String url = String(FIREBASE_DB_URL) + "/devices/" + DEVICE_ID + path + ".json?auth=" + idToken;
  dbHttp.setReuse(true);
  dbHttp.setTimeout(5000);
  if (!dbHttp.begin(dbTls, url)) { cloudFailed(); return -1; }
  if (body.length()) dbHttp.addHeader("Content-Type", "application/json");
  int code = dbHttp.sendRequest(method, body);
  if (response && code > 0) *response = dbHttp.getString();
  dbHttp.end();
  feedWatchdog();

  if (code == 401) { idToken = ""; Serial.println("[RTDB] 401 — token rejected, will sign in again"); }
  else if (code == 403) Serial.printf("[RTDB] 403 on %s — device not authorised (check device_accounts binding)\n", path.c_str());
  if (code > 0 && code < 500) cloudOk(); else cloudFailed();
  if (code <= 0 || code >= 400) Serial.printf("[RTDB] %s %s -> %d\n", method, path.c_str(), code);
  return code;
}

bool logEvent(JsonDocument& doc) {
  doc["ts"][".sv"] = "timestamp";
  String payload; serializeJson(doc, payload);
  return rtdb("POST", "/events", payload) == 200;
}

bool publishSlot(int i) {
  JsonDocument doc;
  doc["occupied"] = currentSlotStates[i];
  doc["distance"] = (int)currentSlotDist[i];
  String p; serializeJson(doc, p);
  return rtdb("PUT", String("/sensors/slots/") + slotNames[i], p) == 200;
}

bool publishGate(const char* gate, bool detected) {
  return rtdb("PUT", String("/sensors/") + gate, String("{\"detected\":") + (detected ? "true}" : "false}")) == 200;
}

bool publishSmoke() {
  JsonDocument doc; doc["alert"] = currentFireState; doc["value"] = currentSmokeValue;
  String p; serializeJson(doc, p);
  return rtdb("PUT", "/sensors/smoke", p) == 200;
}

bool sendHeartbeat() {
  JsonDocument doc;
  doc["online"] = true;
  doc["last_seen"][".sv"] = "timestamp";
  doc["uptime_ms"] = millis();
  doc["ip"] = WiFi.localIP().toString();
  doc["rssi"] = WiFi.RSSI();
  doc["fw"] = FW_VERSION;
  doc["boot_reason"] = bootReason;
  doc["emergency"] = emergencyMode;
  String p; serializeJson(doc, p);
  return rtdb("PATCH", "/status", p) == 200;
}

/** After boot or any outage, push every reading so the dashboard is in sync. */
void fullSync() {
  if (!cloudReady()) return;
  bool ok = sendHeartbeat();
  for (int i = 0; i < 6 && ok; i++) ok = publishSlot(i);
  ok = ok && publishGate("entrance", currentEntState) && publishGate("exit", currentExtState) && publishSmoke();
  if (ok) {
    needFullSync = false;
    JsonDocument ev; ev["event_type"] = "sync"; ev["reason"] = bootReason; logEvent(ev);
    bootReason = "reconnect";
    Serial.println("[SYNC] Full sensor sync complete");
  }
}

// ==========================================
//  COMMANDS — at-most-once, expiring
// ==========================================
void openEntrance(unsigned long ms) { entranceServo.write(GATE_OPEN_DEG); entranceGateTimer = millis(); entranceGateDuration = ms; isEntranceGateOpen = true; }
void openExit(unsigned long ms)     { exitServo.write(GATE_OPEN_DEG);     exitGateTimer = millis();     exitGateDuration = ms;     isExitGateOpen = true; }

void ack(const String& id, const char* result, const String& cmd) {
  JsonDocument d; d["result"] = result; d["command"] = cmd; d["at"][".sv"] = "timestamp";
  String p; serializeJson(d, p);
  rtdb("PUT", "/acks/" + id, p);
  JsonDocument ev; ev["event_type"] = "command"; ev["command"] = cmd; ev["id"] = id; ev["result"] = result;
  logEvent(ev);
}

const char* runCommand(const String& cmd, JsonVariantConst c) {
  unsigned long dur = min((unsigned long)(c["duration_ms"] | GATE_OPEN_DURATION), 30000UL);
  if ((currentFireState || emergencyMode) && cmd != "emergency_open_all") return "rejected";

  if (cmd == "open_entrance_gate") {
    openEntrance(dur);
  } else if (cmd == "open_exit_gate") {
    updateScreen("PAYMENT OK", "GATE OPENING    ");
    playPaymentSuccessAudio();
    openExit(dur);
  } else if (cmd == "lcd_message") {
    serverOverrodeLCD = true;
    lcdReleaseTime = millis() + min((unsigned long)(c["duration_ms"] | 5000UL), 30000UL);
    updateScreen(String((const char*)(c["line1"] | "")), String((const char*)(c["line2"] | "")));
  } else if (cmd == "play_audio") {
    int t = c["track"] | 0;
    if (t < 1 || t > 255) return "rejected";
    playTrack(t);
  } else if (cmd == "emergency_open_all") {
    emergencyMode = true;
    entranceServo.write(GATE_OPEN_DEG); exitServo.write(GATE_OPEN_DEG);
    isEntranceGateOpen = isExitGateOpen = false;   // held open until reboot
    updateScreen("EMERGENCY MODE", "GATES HELD OPEN ");
    playFireAlertAudio();
  } else {
    return "rejected";
  }
  return "done";
}

void pollCommands() {
  if (!timeSynced) return;                       // cannot judge expiry without real time
  String body;
  if (rtdb("GET", "/commands", "", &body) != 200 || body == "null" || body.length() < 3) return;

  JsonDocument doc;
  if (deserializeJson(doc, body)) return;
  JsonObject all = doc.as<JsonObject>();

  // Oldest first (push ids sort chronologically)
  String ids[8]; int n = 0;
  for (JsonPair kv : all) {
    if (n >= 8) break;
    String k = kv.key().c_str(); int j = n++;
    while (j > 0 && ids[j - 1] > k) { ids[j] = ids[j - 1]; j--; }
    ids[j] = k;
  }

  for (int i = 0; i < n; i++) {
    const String& id = ids[i];
    JsonVariantConst c = all[id];
    String cmd = c["command"] | "";
    uint64_t expires = c["expires_at"] | (uint64_t)0;

    // Claim it first: if the delete fails we do NOT run it (prevents duplicates).
    if (rtdb("DELETE", "/commands/" + id) != 200) return;

    if (!expires || epochMs() > expires) {
      Serial.printf("[CMD] %s %s EXPIRED — discarded\n", id.c_str(), cmd.c_str());
      ack(id, "expired", cmd);
      continue;
    }
    const char* result = runCommand(cmd, c);
    Serial.printf("[CMD] %s %s -> %s\n", id.c_str(), cmd.c_str(), result);
    ack(id, result, cmd);
  }
}

// ==========================================
//  SETUP
// ==========================================
void setup() {
  // Gates to a known closed position before anything else.
  entranceServo.attach(SERVO_ENTRANCE_PIN);
  exitServo.attach(SERVO_EXIT_PIN);
  entranceServo.write(GATE_CLOSED_DEG);
  exitServo.write(GATE_CLOSED_DEG);

  pinMode(SHARED_TRIG_PIN, OUTPUT);
  int inputs[] = {ECHO_ENTRANCE, ECHO_EXIT, ECHO_SLOT1, ECHO_SLOT2, ECHO_SLOT3, ECHO_SLOT4, ECHO_SLOT5, ECHO_SLOT6};
  for (int p : inputs) pinMode(p, INPUT);

  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, RXD2, TXD2);
  Serial.printf("\n[BOOT] IUIU Smart Parking %s starting (%s)\n", FW_VERSION, DEVICE_ID);

  esp_reset_reason_t rr = esp_reset_reason();
  bootReason = rr == ESP_RST_POWERON ? "power_on" : rr == ESP_RST_TASK_WDT || rr == ESP_RST_INT_WDT || rr == ESP_RST_WDT ? "watchdog"
             : rr == ESP_RST_SW ? "software_restart" : rr == ESP_RST_BROWNOUT ? "brownout" : rr == ESP_RST_PANIC ? "crash" : "other";
  Serial.printf("[BOOT] Reset reason: %s\n", bootReason);

  Wire.begin();
  lcd.init(); lcd.backlight();
  updateScreen("IUIU  PARKING", "SYSTEM BOOTING..");

  dbTls.setCACert(FIREBASE_ROOT_CAS);   // validated TLS (Google Trust Services roots)
  watchdogBegin();
  wifiBegin();

  executeAudioCommand(0x06, 0x00, 25);  // DFPlayer volume 25/30
  delay(200);
  playWelcomeAudio();

  // Give Wi-Fi a short head start, but never block booting on it.
  for (int i = 0; i < 20 && WiFi.status() != WL_CONNECTED; i++) { delay(250); feedWatchdog(); }
  idleScreen();
  Serial.println("[BOOT] Ready (local control active; cloud sync when connected)");
}

// ==========================================
//  LOOP — local control never depends on the network
// ==========================================
void loop() {
  unsigned long now = millis();
  feedWatchdog();
  wifiService();

  // --- gates auto-close (not in emergency) ---
  if (isEntranceGateOpen && now - entranceGateTimer >= entranceGateDuration && !emergencyMode) {
    entranceServo.write(GATE_CLOSED_DEG); isEntranceGateOpen = false; Serial.println("[GATE] Entrance closed");
  }
  if (isExitGateOpen && now - exitGateTimer >= exitGateDuration && !emergencyMode) {
    exitServo.write(GATE_CLOSED_DEG); isExitGateOpen = false; Serial.println("[GATE] Exit closed");
  }
  if (serverOverrodeLCD && (long)(now - lcdReleaseTime) >= 0) { serverOverrodeLCD = false; idleScreen(); }

  // --- smoke / fire: local alarm first, cloud second ---
  if (now - lastSmokeTime >= smokeCheckInterval) {
    lastSmokeTime = now;
    currentSmokeValue = analogRead(MQ2_SMOKE_PIN);
    bool fire = currentSmokeValue >= SMOKE_THRESHOLD;
    if (fire != currentFireState) {
      currentFireState = fire;
      if (fire) { updateScreen("!! FIRE ALERT !!", "EVACUATE NOW    "); playFireAlertAudio(); }
      else      { idleScreen(); }
      Serial.printf("[FIRE] %s (MQ-2=%d)\n", fire ? "ALERT" : "cleared", currentSmokeValue);
      if (!publishSmoke()) needFullSync = true;
      JsonDocument ev; ev["event_type"] = "fire_alert"; ev["value"] = fire ? 1 : 0; ev["raw"] = currentSmokeValue;
      logEvent(ev);
    }
  }

  // --- slots ---
  if (now - lastSlotCheckTime >= slotCheckInterval) {
    lastSlotCheckTime = now;
    int echoPins[] = {ECHO_SLOT1, ECHO_SLOT2, ECHO_SLOT3, ECHO_SLOT4, ECHO_SLOT5, ECHO_SLOT6};
    for (int i = 0; i < 6; i++) {
      float dist = getCleanDistance(echoPins[i]);
      bool occupied = dist < DISTANCE_THRESHOLD;
      currentSlotDist[i] = dist;
      if (occupied != currentSlotStates[i]) {
        currentSlotStates[i] = occupied;
        Serial.printf("[SLOT] %s -> %s (%.1f cm)\n", slotNames[i], occupied ? "OCCUPIED" : "FREE", dist);
        if (!needFullSync && !publishSlot(i)) needFullSync = true;
      }
    }
    feedWatchdog();
  }

  // --- entrance / exit vehicle sensors ---
  if (!serverOverrodeLCD && !currentFireState && !emergencyMode) {
    bool carAtEntrance = getCleanDistance(ECHO_ENTRANCE) < DISTANCE_THRESHOLD;
    if (carAtEntrance != currentEntState) {
      currentEntState = carAtEntrance;
      if (carAtEntrance) { updateScreen("WELCOME!", "PLEASE WAIT...  "); playWelcomeAudio(); }
      else               { idleScreen(); }
      if (!needFullSync && !publishGate("entrance", carAtEntrance)) needFullSync = true;
      if (carAtEntrance) { JsonDocument ev; ev["event_type"] = "vehicle_detected"; ev["gate"] = "entrance"; logEvent(ev); }
    }

    bool carAtExit = getCleanDistance(ECHO_EXIT) < DISTANCE_THRESHOLD;
    if (carAtExit != currentExtState) {
      currentExtState = carAtExit;
      if (carAtExit) { updateScreen("PLEASE PAY", "TO EXIT         "); }
      else           { playGoodbyeAudio(); idleScreen(); }
      if (!needFullSync && !publishGate("exit", carAtExit)) needFullSync = true;
      if (carAtExit) { JsonDocument ev; ev["event_type"] = "vehicle_detected"; ev["gate"] = "exit"; logEvent(ev); }
    }
  }

  // --- cloud ---
  if (WiFi.status() == WL_CONNECTED) {
    if (needFullSync) fullSync();
    if (now - lastHeartbeatTime >= heartbeatInterval) { lastHeartbeatTime = now; sendHeartbeat(); }
    if (now - lastPollTime >= pollInterval)           { lastPollTime = now; pollCommands(); }
    if (lastCloudOk && now - lastCloudOk > CLOUD_RESTART_AFTER_MS) {
      Serial.println("[CLOUD] Firebase unreachable for too long — restarting"); delay(100); ESP.restart();
    }
    if (!lastCloudOk && now > CLOUD_RESTART_AFTER_MS) {
      Serial.println("[CLOUD] Never reached Firebase since boot — restarting"); delay(100); ESP.restart();
    }
  }
}
