// Copy this file to secrets.h (gitignored) and fill it in.
// Running `node scripts/seed-firebase.mjs` creates secrets.h for you with the
// Firebase values and the ESP32's device password already filled in.
#pragma once
const char* WIFI_SSID       = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD   = "YOUR_WIFI_PASSWORD";

const char* FIREBASE_API_KEY = "YOUR_WEB_API_KEY";   // same apiKey as frontend/src/firebase.ts
const char* FIREBASE_DB_URL  = "https://iuiu-smart-parking-default-rtdb.firebaseio.com";
const char* DEVICE_EMAIL     = "esp32@iuiupark.app";
const char* DEVICE_PASSWORD  = "DEVICE_ACCOUNT_PASSWORD";
