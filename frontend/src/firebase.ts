import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getDatabase, connectDatabaseEmulator } from 'firebase/database';

const firebaseConfig = {
  apiKey:            "AIzaSyD-yTMZQajYheY96swu88RW8Hz8TcTSb0k",
  authDomain:        "iuiu-smart-parking.firebaseapp.com",
  databaseURL:       "https://iuiu-smart-parking-default-rtdb.firebaseio.com",
  projectId:         "iuiu-smart-parking",
  storageBucket:     "iuiu-smart-parking.firebasestorage.app",
  messagingSenderId: "1028051873998",
  appId:             "1:1028051873998:web:50d807c8dd9b707482609f",
};

const USE_EMULATORS = import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';
// Emulator mode uses a "demo-" project id, which can never reach live Firebase resources.
const config = USE_EMULATORS
  ? { ...firebaseConfig, projectId: 'demo-iuiu', databaseURL: 'https://demo-iuiu-default-rtdb.firebaseio.com' }
  : firebaseConfig;

// Prevent double-initialisation during Vite HMR
export const app  = getApps().length ? getApp() : initializeApp(config);
export const auth = getAuth(app);
// ignoreUndefinedProperties: optional form fields (e.g. mobile_money_ref on cash payments)
// are sent as `undefined`, which Firestore would otherwise reject.
function makeDb() {
  try { return initializeFirestore(app, { ignoreUndefinedProperties: true }); }
  catch { return getFirestore(app); }   // already initialised (Vite HMR)
}
export const db   = makeDb();
export const rtdb = getDatabase(app);

// Local testing only: `VITE_USE_FIREBASE_EMULATORS=true npm run dev` talks to the
// Firebase Emulator Suite instead of the live project. Never set in production.
if (USE_EMULATORS && !(globalThis as any).__iuiuEmu) {
  (globalThis as any).__iuiuEmu = true;
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8085);
  connectDatabaseEmulator(rtdb, '127.0.0.1', 9005);
  console.warn('[firebase] Using LOCAL EMULATORS — not the live project');
}
