/**
 * Seeds the LOCAL Firebase emulators (project demo-iuiu) with test staff + lot data.
 * Refuses to run against anything but 127.0.0.1. Test password: Test@12345
 *   node firebase-tests/seed-emulator.mjs
 */
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const FS   = 'http://127.0.0.1:8085/v1/projects/demo-iuiu/databases/(default)/documents';
const DB   = 'http://127.0.0.1:9005';
const NS   = 'ns=demo-iuiu-default-rtdb';
const OWNER = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const PASSWORD = 'Test@12345';
const LOT = 'main-lot';

const STAFF = [
  ['shafic', 'admin'], ['allan', 'attendant'], ['SHAN', 'entrance_attendant'],
  ['TARA', 'exit_attendant'], ['DAPHI', 'entrance_display'], ['ghost', 'entrance_attendant', false],
];

const val = v => v === null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } }
  : { stringValue: String(v) };
const fsSet = (path, data) => fetch(`${FS}/${path}`, { method: 'PATCH', headers: OWNER,
  body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, val(v)])) }) })
  .then(r => { if (!r.ok) throw new Error(`fs ${path} ${r.status}`); });
const dbSet = (path, data) => fetch(`${DB}/${path}.json?${NS}`, { method: 'PUT', headers: OWNER, body: JSON.stringify(data) })
  .then(r => { if (!r.ok) throw new Error(`db ${path} ${r.status}`); });

async function account(email) {
  const r = await (await fetch(`${AUTH}/accounts:signUp?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) })).json();
  if (r.localId) return r.localId;
  const s = await (await fetch(`${AUTH}/accounts:signInWithPassword?key=fake`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }) })).json();
  if (!s.localId) throw new Error(`${email}: ${r.error?.message}`);
  return s.localId;
}

const now = new Date().toISOString();
for (const [username, role, active = true] of STAFF) {
  const email = `${username}@iuiupark.app`.toLowerCase();
  const uid = await account(email);
  await fsSet(`users/${uid}`, { username, email, role, is_active: active, first_name: username, last_name: '',
    full_name: username, phone: '', date_joined: now });
  await dbSet(`staff/${uid}`, { role, active });
  console.log(`staff ${username} (${role}${active ? '' : ', INACTIVE'})`);
}
const espUid = await account('esp32@iuiupark.app');
await dbSet(`device_accounts/${espUid}`, 'parking_esp32');
await dbSet('devices/parking_esp32/info', { name: 'Main ESP32 controller', device_type: 'entrance_unit', lot: LOT, notes: '' });

await fsSet(`lots/${LOT}`, { name: 'IUIU Main Lot', location: 'Islamic University in Uganda', is_active: true,
  firebase_node: 'main', lost_receipt_fee: 5000, lost_ticket_fee: 10000, no_plate_fee: 2000, created_at: now, updated_at: now });
const st = { id: 'car', name: 'Standard Car', vehicle_class: 'car', hourly_rate: 1000, flat_rate: 1000, daily_max_rate: null,
  grace_period_minutes: 15, color_hex: '#16a34a', description: '' };
await fsSet('slot_types/car', st);
for (const s of ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'])
  await fsSet(`slots/slot-${s}`, { lot: LOT, slot_number: s, sensor_id: s, status: 'vacant', slot_type: 'car', slot_type_detail: st, last_updated: now });
await fsSet('entrances/main-entrance', { lot: LOT, name: 'Main Entrance', sensor_id: 'entrance', camera_ip: '', servo_channel: 0, is_active: true });
await fsSet('exits/main-exit', { lot: LOT, name: 'Main Exit', sensor_id: 'exit', servo_channel: 1, is_active: true });
console.log('emulator seeded (password for all test accounts: Test@12345)');
