/**
 * Security-rules tests for Firestore + Realtime Database (Firebase Emulator Suite).
 * Run from the repo root:   npm --prefix firebase-tests test
 * Uses the demo project "demo-iuiu" — never touches the live project.
 */
import { before, after, beforeEach, describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection } from 'firebase/firestore';
import { ref, get, set, remove, push, serverTimestamp } from 'firebase/database';

let env;
const U = {
  admin:    { uid: 'u-admin',    role: 'admin' },
  park:     { uid: 'u-park',     role: 'attendant' },
  ent:      { uid: 'u-ent',      role: 'entrance_attendant' },
  exit:     { uid: 'u-exit',     role: 'exit_attendant' },
  disp:     { uid: 'u-disp',     role: 'entrance_display' },
  inactive: { uid: 'u-inactive', role: 'entrance_attendant', active: false },
};
const DEVICE_UID = 'u-esp32';
const OTHER_DEVICE_UID = 'u-esp32-b';

const fs   = who => (who ? env.authenticatedContext(who) : env.unauthenticatedContext()).firestore();
const db   = who => (who ? env.authenticatedContext(who) : env.unauthenticatedContext()).database();
const soon = (ms = 20_000) => Date.now() + ms;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-iuiu',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    database:  { rules: readFileSync('database.rules.json', 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async ctx => {
    const f = ctx.firestore();
    const r = ctx.database();
    for (const u of Object.values(U)) {
      await setDoc(doc(f, 'users', u.uid), { username: u.uid, role: u.role, is_active: u.active !== false });
      await set(ref(r, `staff/${u.uid}`), { role: u.role, active: u.active !== false });
    }
    await setDoc(doc(f, 'lots', 'main-lot'), { name: 'Main' });
    await setDoc(doc(f, 'slots', 'slot-L1'), { lot: 'main-lot', status: 'vacant' });
    await setDoc(doc(f, 'tickets', 't-active'), { lot: 'main-lot', status: 'active', amount_charged: 0, license_plate: 'UAA 1A' });
    await setDoc(doc(f, 'tickets', 't-paid'),   { lot: 'main-lot', status: 'paid',   amount_charged: 2000 });
    await setDoc(doc(f, 'transactions', 'tx1'), { ticket: 't-paid', amount: 2000 });
    await set(ref(r, `device_accounts/${DEVICE_UID}`), 'parking_esp32');
    await set(ref(r, `device_accounts/${OTHER_DEVICE_UID}`), 'other_esp32');
    await set(ref(r, 'devices/parking_esp32/info'), { name: 'Main', lot: 'main-lot' });
    await set(ref(r, 'users/SHAN'), { username: 'SHAN', password: 'legacy-plaintext' });
  });
});

// ─────────────────────────────── FIRESTORE ───────────────────────────────
describe('Firestore: authentication & profiles', () => {
  test('signed-out users read nothing', () => assertFails(getDoc(doc(fs(null), 'lots', 'main-lot'))));
  test('account without a staff profile reads nothing', () => assertFails(getDoc(doc(fs('stranger'), 'lots', 'main-lot'))));
  test('inactive staff are locked out', () => assertFails(getDoc(doc(fs(U.inactive.uid), 'lots', 'main-lot'))));
  test('active staff read lot config', () => assertSucceeds(getDoc(doc(fs(U.disp.uid), 'lots', 'main-lot'))));
  test('no self-registration (non-admin role)', () =>
    assertFails(setDoc(doc(fs('stranger'), 'users', 'stranger'), { role: 'attendant', is_active: true })));
  test('no self-registration (admin role) — bootstrap removed', () =>
    assertFails(setDoc(doc(fs('stranger'), 'users', 'stranger'), { role: 'admin', is_active: true })));
  test('staff cannot change their own role', () =>
    assertFails(updateDoc(doc(fs(U.ent.uid), 'users', U.ent.uid), { role: 'admin' })));
  test('staff cannot read other profiles', () => assertFails(getDoc(doc(fs(U.ent.uid), 'users', U.exit.uid))));
  test('staff can read own profile', () => assertSucceeds(getDoc(doc(fs(U.ent.uid), 'users', U.ent.uid))));
  test('admin creates staff', () =>
    assertSucceeds(setDoc(doc(fs(U.admin.uid), 'users', 'new'), { role: 'attendant', is_active: true })));
  test('admin cannot create an unknown role', () =>
    assertFails(setDoc(doc(fs(U.admin.uid), 'users', 'new'), { role: 'superuser', is_active: true })));
  test('admin deactivates another user', () =>
    assertSucceeds(updateDoc(doc(fs(U.admin.uid), 'users', U.ent.uid), { is_active: false })));
  test('admin cannot demote/deactivate self (lock-out guard)', () =>
    assertFails(updateDoc(doc(fs(U.admin.uid), 'users', U.admin.uid), { is_active: false })));
});

describe('Firestore: lot configuration', () => {
  test('display cannot change slots', () => assertFails(updateDoc(doc(fs(U.disp.uid), 'slots', 'slot-L1'), { status: 'maintenance' })));
  test('attendant cannot change slots', () => assertFails(updateDoc(doc(fs(U.park.uid), 'slots', 'slot-L1'), { status: 'maintenance' })));
  test('admin overrides slot', () => assertSucceeds(updateDoc(doc(fs(U.admin.uid), 'slots', 'slot-L1'), { status: 'maintenance' })));
  test('attendant cannot edit lot fees', () => assertFails(updateDoc(doc(fs(U.exit.uid), 'lots', 'main-lot'), { no_plate_fee: 1 })));
});

describe('Firestore: tickets & payments', () => {
  const newTicket = (extra = {}) => ({ lot: 'main-lot', status: 'active', amount_charged: 0, ...extra });
  test('display cannot read tickets', () => assertFails(getDoc(doc(fs(U.disp.uid), 'tickets', 't-active'))));
  test('entrance attendant issues a ticket', () => assertSucceeds(addDoc(collection(fs(U.ent.uid), 'tickets'), newTicket())));
  test('cannot issue a pre-paid ticket', () => assertFails(addDoc(collection(fs(U.ent.uid), 'tickets'), newTicket({ amount_charged: 5000 }))));
  test('cannot issue a ticket as already paid', () => assertFails(addDoc(collection(fs(U.ent.uid), 'tickets'), newTicket({ status: 'paid' }))));
  test('display cannot issue tickets', () => assertFails(addDoc(collection(fs(U.disp.uid), 'tickets'), newTicket())));
  test('parking attendant corrects plate', () =>
    assertSucceeds(updateDoc(doc(fs(U.park.uid), 'tickets', 't-active'), { license_plate: 'UBB 2B', updated_at: 1 })));
  test('parking attendant cannot close a ticket', () =>
    assertFails(updateDoc(doc(fs(U.park.uid), 'tickets', 't-active'), { status: 'paid' })));
  test('entrance attendant cannot check out', () =>
    assertFails(updateDoc(doc(fs(U.ent.uid), 'tickets', 't-active'), { status: 'paid', amount_charged: 1000 })));
  test('exit attendant checks out an active ticket', () =>
    assertSucceeds(updateDoc(doc(fs(U.exit.uid), 'tickets', 't-active'),
      { status: 'paid', amount_charged: 1000, payment_method: 'cash', exit_time: 'x', duration_hours: 1, exit_gate: 'main-exit', updated_at: 1 })));
  test('exit attendant cannot re-close / alter a paid ticket', () =>
    assertFails(updateDoc(doc(fs(U.exit.uid), 'tickets', 't-paid'), { status: 'paid', amount_charged: 1 })));
  test('exit attendant cannot change plate while checking out', () =>
    assertFails(updateDoc(doc(fs(U.exit.uid), 'tickets', 't-active'), { status: 'paid', license_plate: 'FAKE' })));
  test('nobody deletes tickets (admin included)', () => assertFails(deleteDoc(doc(fs(U.admin.uid), 'tickets', 't-paid'))));
  test('exit attendant records a payment', () =>
    assertSucceeds(addDoc(collection(fs(U.exit.uid), 'transactions'), { ticket: 't-active', amount: 1000 })));
  test('payment must reference a real ticket', () =>
    assertFails(addDoc(collection(fs(U.exit.uid), 'transactions'), { ticket: 'nope', amount: 1000 })));
  test('entrance attendant cannot record payments', () =>
    assertFails(addDoc(collection(fs(U.ent.uid), 'transactions'), { ticket: 't-active', amount: 1000 })));
  test('payments are immutable (admin included)', () =>
    assertFails(updateDoc(doc(fs(U.admin.uid), 'transactions', 'tx1'), { amount: 1 })));
  test('payments cannot be deleted', () => assertFails(deleteDoc(doc(fs(U.admin.uid), 'transactions', 'tx1'))));
  test('entrance attendant cannot log an exit-gate command', () =>
    assertFails(addDoc(collection(fs(U.ent.uid), 'gate_commands'), { type: 'exit', gate_id: 'main-exit' })));
  test('unknown/legacy collections are closed', () => assertFails(getDoc(doc(fs(U.admin.uid), 'devices', 'x'))));
});

// ─────────────────────────── REALTIME DATABASE ───────────────────────────
describe('RTDB: device isolation', () => {
  const hb = () => ({ online: true, last_seen: serverTimestamp(), uptime_ms: 1 });
  test('signed-out cannot read devices', () => assertFails(get(ref(db(null), 'devices'))));
  test('account without staff/device role cannot read devices', () => assertFails(get(ref(db('stranger'), 'devices'))));
  test('display reads device status', () => assertSucceeds(get(ref(db(U.disp.uid), 'devices'))));
  test('ESP32 writes its own heartbeat', () => assertSucceeds(set(ref(db(DEVICE_UID), 'devices/parking_esp32/status'), hb())));
  test('ESP32 writes its own sensors', () =>
    assertSucceeds(set(ref(db(DEVICE_UID), 'devices/parking_esp32/sensors/slots/L1'), { occupied: true, distance: 5 })));
  test("ESP32 cannot write another device's data", () =>
    assertFails(set(ref(db(OTHER_DEVICE_UID), 'devices/parking_esp32/status'), hb())));
  test('staff cannot fake sensor readings', () =>
    assertFails(set(ref(db(U.admin.uid), 'devices/parking_esp32/sensors/slots/L1'), { occupied: false })));
  test('ESP32 cannot change its own registration', () =>
    assertFails(set(ref(db(DEVICE_UID), 'devices/parking_esp32/info/lot'), 'elsewhere')));
  test('ESP32 cannot rebind device accounts', () => assertFails(set(ref(db(DEVICE_UID), `device_accounts/${DEVICE_UID}`), 'other_esp32')));
  test('ESP32 cannot read staff data', () => assertFails(get(ref(db(DEVICE_UID), 'staff'))));
  test('ESP32 appends events', () =>
    assertSucceeds(push(ref(db(DEVICE_UID), 'devices/parking_esp32/events'), { event_type: 'heartbeat', ts: serverTimestamp() })));
});

describe('RTDB: gate commands', () => {
  const cmd = (uid, command, extra = {}) =>
    set(push(ref(db(uid), 'devices/parking_esp32/commands')),
        { command, issued_by: uid, created_at: serverTimestamp(), expires_at: soon(), ...extra });
  test('entrance attendant opens entrance gate', () => assertSucceeds(cmd(U.ent.uid, 'open_entrance_gate')));
  test('entrance attendant cannot open exit gate', () => assertFails(cmd(U.ent.uid, 'open_exit_gate')));
  test('exit attendant opens exit gate', () => assertSucceeds(cmd(U.exit.uid, 'open_exit_gate')));
  test('exit attendant cannot trigger emergency mode', () => assertFails(cmd(U.exit.uid, 'emergency_open_all')));
  test('parking attendant cannot send gate commands', () => assertFails(cmd(U.park.uid, 'open_entrance_gate')));
  test('display cannot send commands', () => assertFails(cmd(U.disp.uid, 'open_entrance_gate')));
  test('inactive staff cannot send commands', () => assertFails(cmd(U.inactive.uid, 'open_entrance_gate')));
  test('admin can trigger emergency mode', () => assertSucceeds(cmd(U.admin.uid, 'emergency_open_all')));
  test('ESP32 cannot command itself', () => assertFails(cmd(DEVICE_UID, 'open_exit_gate')));
  test('command must expire within 2 minutes', () => assertFails(cmd(U.admin.uid, 'open_exit_gate', { expires_at: soon(10 * 60_000) })));
  test('command cannot be already expired', () => assertFails(cmd(U.admin.uid, 'open_exit_gate', { expires_at: Date.now() - 1000 })));
  test('cannot issue a command in someone else’s name', () =>
    assertFails(set(push(ref(db(U.exit.uid), 'devices/parking_esp32/commands')),
      { command: 'open_exit_gate', issued_by: U.admin.uid, created_at: serverTimestamp(), expires_at: soon() })));
  test('unknown command rejected', () => assertFails(cmd(U.admin.uid, 'format_disk')));

  test('ESP32 removes a command after running it, and acks it', async () => {
    const r = push(ref(db(U.ent.uid), 'devices/parking_esp32/commands'));
    await set(r, { command: 'open_entrance_gate', issued_by: U.ent.uid, created_at: serverTimestamp(), expires_at: soon() });
    await assertSucceeds(remove(ref(db(DEVICE_UID), `devices/parking_esp32/commands/${r.key}`)));
    await assertSucceeds(set(ref(db(DEVICE_UID), `devices/parking_esp32/acks/${r.key}`), { result: 'done', at: serverTimestamp() }));
  });
  test('staff cannot forge acknowledgements', () =>
    assertFails(set(ref(db(U.admin.uid), 'devices/parking_esp32/acks/x'), { result: 'done' })));
  test("staff cannot cancel someone else's command", async () => {
    const r = push(ref(db(U.ent.uid), 'devices/parking_esp32/commands'));
    await set(r, { command: 'open_entrance_gate', issued_by: U.ent.uid, created_at: serverTimestamp(), expires_at: soon() });
    await assertFails(remove(ref(db(U.exit.uid), `devices/parking_esp32/commands/${r.key}`)));
    await assertSucceeds(remove(ref(db(U.ent.uid), `devices/parking_esp32/commands/${r.key}`)));
  });
  test('a pending command cannot be overwritten', async () => {
    const r = push(ref(db(U.ent.uid), 'devices/parking_esp32/commands'));
    await set(r, { command: 'open_entrance_gate', issued_by: U.ent.uid, created_at: serverTimestamp(), expires_at: soon() });
    await assertFails(set(ref(db(U.admin.uid), `devices/parking_esp32/commands/${r.key}`),
      { command: 'emergency_open_all', issued_by: U.admin.uid, created_at: serverTimestamp(), expires_at: soon() }));
  });
});

describe('RTDB: roles mirror, feed, legacy data', () => {
  test('staff cannot promote themselves in the RTDB mirror', () =>
    assertFails(set(ref(db(U.ent.uid), `staff/${U.ent.uid}`), { role: 'admin', active: true })));
  test('admin cannot edit own mirror entry', () =>
    assertFails(set(ref(db(U.admin.uid), `staff/${U.admin.uid}`), { role: 'attendant', active: true })));
  test('admin updates another user’s mirror entry', () =>
    assertSucceeds(set(ref(db(U.admin.uid), `staff/${U.ent.uid}`), { role: 'entrance_attendant', active: false })));
  test('attendant broadcasts to the lot feed', () =>
    assertSucceeds(push(ref(db(U.ent.uid), 'lots/main-lot/feed'), { type: 'ticket_created', payload: {}, ts: serverTimestamp() })));
  test('display reads the lot feed', () => assertSucceeds(get(ref(db(U.disp.uid), 'lots/main-lot/feed'))));
  test('display cannot broadcast', () =>
    assertFails(push(ref(db(U.disp.uid), 'lots/main-lot/feed'), { type: 'ticket_created', payload: {}, ts: serverTimestamp() })));
  test('legacy plaintext users: hidden from non-admin staff', () => assertFails(get(ref(db(U.park.uid), 'users'))));
  test('legacy plaintext users: hidden from ESP32', () => assertFails(get(ref(db(DEVICE_UID), 'users'))));
  test('legacy data cannot be modified (admin included)', () =>
    assertFails(set(ref(db(U.admin.uid), 'users/SHAN/password'), 'x')));
  test('legacy plaintext users: hidden from admin too', () => assertFails(get(ref(db(U.admin.uid), 'users'))));
  test('admin can still read other legacy data (for migration)', () => assertSucceeds(get(ref(db(U.admin.uid), 'manual_entries'))));
});
