/**
 * IUIU Smart Parking — Firebase Firestore API Client
 * Same API shape as the old axios client — all views work unchanged.
 */
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, serverTimestamp, setDoc,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  DEFAULT_DEVICE_ID, ONLINE_WINDOW_MS, publishLotEvent, readDevices, readLiveOccupancy,
  sendDeviceCommand, serverNow, gateCommandMessage, type LiveOccupancy,
} from '../live';
import { ref as rtdbRef, update as rtdbUpdate, remove as rtdbRemove, get as rtdbGet, set as rtdbSet, query as rtdbQuery, limitToLast } from 'firebase/database';
import { rtdb } from '../firebase';
import type {
  User, ParkingLot, Entrance, Exit, SlotType, ParkingSlot,
  Ticket, Transaction, AudioConfig, Alert, AuditLog,
  LotAnalytics, RevenueRow, TicketCreatePayload, TicketCheckoutPayload,
  GateCommandPayload, PaginatedResponse, AttendantAssignment,
  Device, DeviceCommand, SensorEvent,
  GateOpenPayload, LCDUpdatePayload, AudioPlayPayload,
} from '../types';

// ── helpers ──────────────────────────────────────────────────────────────────

function snap<T>(d: DocumentData): T {
  return { id: d.id, ...d.data() } as T;
}

async function listCol<T>(col: string, filters: any[] = []): Promise<{ data: PaginatedResponse<T> }> {
  const base = collection(db, col);
  const q = filters.length ? query(base, ...filters) : base;
  const s = await getDocs(q);
  const results = s.docs.map(d => ({ id: d.id, ...(d.data() as object) })) as T[];
  return { data: { count: results.length, results, next: null, previous: null } };
}

async function getOne<T>(col: string, id: string): Promise<{ data: T }> {
  const s = await getDoc(doc(db, col, id));
  if (!s.exists()) throw new Error(`${col}/${id} not found`);
  return { data: snap<T>(s) };
}

async function create<T>(col: string, data: object): Promise<{ data: T }> {
  const ref = await addDoc(collection(db, col), { ...data, created_at: serverTimestamp(), updated_at: serverTimestamp() });
  const s = await getDoc(ref);
  return { data: snap<T>(s) };
}

async function update<T>(col: string, id: string, data: object): Promise<{ data: T }> {
  const ref = doc(db, col, id);
  await updateDoc(ref, { ...data, updated_at: serverTimestamp() });
  const s = await getDoc(ref);
  return { data: snap<T>(s) };
}

async function remove(col: string, id: string): Promise<{ data: Record<string, never> }> {
  await deleteDoc(doc(db, col, id));
  return { data: {} };
}

// ── AUTH (handled by AuthContext / Firebase Auth) ─────────────────────────────

export const authAPI = {
  login: async (_u: string, _p: string) => ({ data: { access: '', refresh: '', role: '', name: '' } }),
  refresh: async (_r: string) => ({ data: { access: '' } }),
  me: async (): Promise<{ data: User }> => {
    const { auth } = await import('../firebase');
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not logged in');
    return getOne<User>('users', uid);
  },
};

// ── PARKING LOTS ──────────────────────────────────────────────────────────────

/**
 * Slots of a lot with LIVE status from the ESP32.
 * Without a fresh reading a slot is 'unknown' — never assumed vacant. Admin overrides
 * ('maintenance' / 'reserved') always win.
 */
export function applyLiveStatus(slot: ParkingSlot, occ: LiveOccupancy): ParkingSlot {
  if (slot.status === 'maintenance' || slot.status === 'reserved') return { ...slot, live: false };
  const sensor = slot.sensor_id || slot.slot_number;
  if (sensor in occ.live) return { ...slot, status: occ.live[sensor] ? 'occupied' : 'vacant', live: true, last_known_status: null };
  const lk = sensor in occ.stale ? (occ.stale[sensor] ? 'occupied' : 'vacant') : null;
  return { ...slot, status: 'unknown', live: false, last_known_status: lk };
}

async function liveSlots(lotId: string): Promise<{ slots: ParkingSlot[]; occ: LiveOccupancy }> {
  const [s, occ] = await Promise.all([
    getDocs(query(collection(db, 'slots'), where('lot', '==', lotId))),
    readLiveOccupancy(lotId).catch((): LiveOccupancy => ({ online: false, lastSeen: null, live: {}, stale: {} })),
  ]);
  const slots = s.docs.map(d => applyLiveStatus({ id: d.id, ...d.data() } as ParkingSlot, occ));
  return { slots, occ };
}

async function withCounts(lot: ParkingLot): Promise<ParkingLot> {
  const { slots, occ } = await liveSlots(lot.id);
  const occupied  = slots.filter(s => s.status === 'occupied').length;
  const available = slots.filter(s => s.status === 'vacant').length;
  const unknown   = slots.filter(s => s.status === 'unknown').length;
  return {
    ...lot,
    total_capacity: slots.length,
    occupied_slots: occupied,
    available_slots: available,
    // Only claim "full" when every slot is known; offline sensors never make the lot look full or free.
    is_full: slots.length > 0 && unknown === 0 && available === 0,
    sensors_online: occ.online,
    sensors_last_seen: occ.lastSeen ? new Date(occ.lastSeen).toISOString() : null,
  };
}

export const lotsAPI = {
  list: async (): Promise<{ data: PaginatedResponse<ParkingLot> }> => {
    const res = await listCol<ParkingLot>('lots');
    res.data.results = await Promise.all(res.data.results.map(withCounts));
    return res;
  },
  get: async (id: string): Promise<{ data: ParkingLot }> => {
    const res = await getOne<ParkingLot>('lots', id);
    return { data: await withCounts(res.data) };
  },
  create: (data: Partial<ParkingLot>)     => create<ParkingLot>('lots', data),
  update: (id: string, data: Partial<ParkingLot>) => update<ParkingLot>('lots', id, data),
  delete: (id: string)                    => remove('lots', id),

  analytics: async (id: string): Promise<{ data: LotAnalytics }> => {
    const [lotSnap, { slots }, ticketsSnap] = await Promise.all([
      getDoc(doc(db, 'lots', id)),
      liveSlots(id),
      getDocs(query(collection(db, 'tickets'), where('lot', '==', id), where('status', '==', 'active'))),
    ]);
    const lot = lotSnap.data() as ParkingLot;
    const occupied = slots.filter(s => s.status === 'occupied').length;
    return {
      data: {
        lot_id: id, lot_name: lot?.name ?? id,
        // Unknown (sensor offline) slots are neither vacant nor occupied.
        total_capacity: slots.length, occupied, vacant: slots.filter(s => s.status === 'vacant').length,
        occupancy_rate: slots.length ? Math.round((occupied / slots.length) * 100) : 0,
        active_tickets: ticketsSnap.size, tickets_today: 0,
        revenue_today: 0, revenue_week: 0, revenue_month: 0,
        by_vehicle_type: {}, by_slot_type: {} as any,
        peak_hours: new Array(24).fill(0), daily_revenue: [],
      },
    };
  },

  slotsStatus: async (id: string): Promise<{ data: ParkingSlot[] }> => ({ data: (await liveSlots(id)).slots }),

  revenueReport: async (id: string): Promise<{ data: RevenueRow[] }> => {
    const s = await getDocs(query(collection(db, 'transactions'), where('lot', '==', id), orderBy('processed_at', 'desc'), limit(30)));
    const rows: RevenueRow[] = s.docs.map(d => {
      const t = d.data();
      return { day: t.processed_at?.toDate?.()?.toISOString?.()?.slice(0, 10) ?? '', revenue: t.amount ?? 0, count: 1 };
    });
    return { data: rows };
  },
};

// ── ENTRANCES / EXITS ─────────────────────────────────────────────────────────

export const entrancesAPI = {
  list:     (lot?: string) => listCol<Entrance>('entrances', lot ? [where('lot', '==', lot)] : []),
  get:      (id: string)   => getOne<Entrance>('entrances', id),
  create:   (data: Partial<Entrance>) => create<Entrance>('entrances', data),
  update:   (id: string, data: Partial<Entrance>) => update<Entrance>('entrances', id, data),
  delete:   (id: string)   => remove('entrances', id),
  /** Throws DeviceOfflineError if the ESP32 is offline. */
  openGate: async (id: string) => {
    const command_id = await sendDeviceCommand('open_entrance_gate', { gate_id: id });
    await addDoc(collection(db, 'gate_commands'), { gate_id: id, type: 'entrance', command: 'open', command_id, created_at: serverTimestamp() }).catch(() => {});
    return { data: { command_id } };
  },
};

export const exitsAPI = {
  list:     (lot?: string) => listCol<Exit>('exits', lot ? [where('lot', '==', lot)] : []),
  get:      (id: string)   => getOne<Exit>('exits', id),
  create:   (data: Partial<Exit>) => create<Exit>('exits', data),
  update:   (id: string, data: Partial<Exit>) => update<Exit>('exits', id, data),
  delete:   (id: string)   => remove('exits', id),
  /** Throws DeviceOfflineError if the ESP32 is offline. */
  openGate: async (id: string) => {
    const command_id = await sendDeviceCommand('open_exit_gate', { gate_id: id });
    await addDoc(collection(db, 'gate_commands'), { gate_id: id, type: 'exit', command: 'open', command_id, created_at: serverTimestamp() }).catch(() => {});
    return { data: { command_id } };
  },
};

/**
 * Open a gate and describe the real outcome (never throws).
 * waitForAck: wait for the ESP32 to confirm execution (manual "Open gate" buttons).
 */
export function openGateWithFeedback(type: 'entrance' | 'exit', gateId: string, waitForAck = false) {
  return gateCommandMessage(async () =>
    (await (type === 'entrance' ? entrancesAPI : exitsAPI).openGate(gateId)).data.command_id, waitForAck);
}

// ── SLOT TYPES & SLOTS ────────────────────────────────────────────────────────

export const slotTypesAPI = {
  list:   ()                               => listCol<SlotType>('slot_types'),
  create: (data: Partial<SlotType>)        => create<SlotType>('slot_types', data),
  update: (id: number, data: Partial<SlotType>) => update<SlotType>('slot_types', String(id), data),
  delete: (id: number)                     => remove('slot_types', String(id)),
};

export const slotsAPI = {
  list: async (params?: Record<string, string>): Promise<{ data: PaginatedResponse<ParkingSlot> }> => {
    const res = await listCol<ParkingSlot>('slots', params?.lot ? [where('lot', '==', params.lot)] : []);
    const lots = [...new Set(res.data.results.map(s => s.lot))];
    const occ = Object.fromEntries(await Promise.all(lots.map(async l =>
      [l, await readLiveOccupancy(l).catch((): LiveOccupancy => ({ online: false, lastSeen: null, live: {}, stale: {} }))] as const)));
    res.data.results = res.data.results.map(s => applyLiveStatus(s, occ[s.lot]));
    return res;
  },
  create: (data: Partial<ParkingSlot>)      => create<ParkingSlot>('slots', data),
  update: (id: string, data: Partial<ParkingSlot>) => update<ParkingSlot>('slots', id, data),
  setStatus: (id: string, slotStatus: string) => update<ParkingSlot>('slots', id, { status: slotStatus, last_updated: serverTimestamp() }),
  delete: (id: string)                      => remove('slots', id),
};

// ── TICKETS ───────────────────────────────────────────────────────────────────

export const ticketsAPI = {
  list:   (params?: Record<string, string>) => {
    const filters = [];
    if (params?.lot) filters.push(where('lot', '==', params.lot));
    if (params?.status) filters.push(where('status', '==', params.status));
    return listCol<Ticket>('tickets', filters);
  },
  active: async (lot: string): Promise<{ data: Ticket[] }> => {
    const s = await getDocs(query(collection(db, 'tickets'), where('lot', '==', lot), where('status', '==', 'active')));
    return { data: s.docs.map(d => ({ id: d.id, ...d.data() })) as Ticket[] };
  },
  get:    (id: string) => getOne<Ticket>('tickets', id),

  create: async (data: TicketCreatePayload): Promise<{ data: Ticket }> => {
    const ticketNumber = `TKT-${Date.now()}`;
    const payload = {
      ...data, ticket_number: ticketNumber, status: 'active',
      entry_time: new Date().toISOString(), exit_time: null,
      amount_charged: 0, calculated_fee: 0, duration_hours: 0,
      barcode_data: ticketNumber, is_service_exempt: data.is_service_exempt ?? false,
      exempt_reason: data.exempt_reason ?? '', payment_method: '',
      ai_classification_raw: {}, attendant: null, attendant_name: null,
      assigned_slot: null, slot_number: null, exit_gate: null,
    };
    const res = await create<Ticket>('tickets', payload);
    publishLotEvent(res.data.lot, 'ticket_created', res.data);
    return res;
  },

  checkout: async (id: string, data: TicketCheckoutPayload): Promise<{ data: Ticket }> => {
    const ref = doc(db, 'tickets', id);
    const s = await getDoc(ref);
    const ticket = s.data() as Ticket;
    const entryTime = new Date(ticket.entry_time);
    const exitTime = new Date();
    const durationHours = (exitTime.getTime() - entryTime.getTime()) / 3600000;
    await updateDoc(ref, {
      ...data, status: 'paid', exit_time: exitTime.toISOString(),
      duration_hours: Math.round(durationHours * 10) / 10, updated_at: serverTimestamp(),
    });
    if (data.amount_charged > 0) {
      await addDoc(collection(db, 'transactions'), {
        ticket: id, ticket_number: ticket.ticket_number,
        amount: data.amount_charged, payment_method: data.payment_method,
        mobile_money_ref: data.mobile_money_ref ?? '',
        processed_at: serverTimestamp(), lot: ticket.lot,
      });
    }
    const updated = await getDoc(ref);
    const closed = snap<Ticket>(updated);
    publishLotEvent(closed.lot, 'ticket_closed', closed);
    return { data: closed };
  },

  update: (id: string, data: Partial<Ticket>) => update<Ticket>('tickets', id, data),

  freePass: async (id: string, gate_type: 'entrance' | 'exit', exempt_reason: string) => {
    await updateDoc(doc(db, 'tickets', id), { status: 'exempt', exempt_reason, is_service_exempt: true, updated_at: serverTimestamp() });
    return { data: {} };
  },

  void: async (id: string) => {
    await updateDoc(doc(db, 'tickets', id), { status: 'void', updated_at: serverTimestamp() });
    return { data: {} };
  },

  search: (query: string) => listCol<Ticket>('tickets', [where('license_plate', '==', query.toUpperCase())]),
};

// ── TRANSACTIONS ──────────────────────────────────────────────────────────────

export const transactionsAPI = {
  list: (params?: Record<string, string>) => {
    const filters = params?.lot ? [where('lot', '==', params.lot)] : [];
    return listCol<Transaction>('transactions', filters);
  },
};

// ── AUDIO CONFIG ──────────────────────────────────────────────────────────────

export const audioAPI = {
  list:    (lot: string) => listCol<AudioConfig>('audio_configs', [where('lot', '==', lot)]),
  create:  (data: Partial<AudioConfig>) => create<AudioConfig>('audio_configs', data),
  update:  (id: number, data: Partial<AudioConfig>) => update<AudioConfig>('audio_configs', String(id), data),
  delete:  (id: number) => remove('audio_configs', String(id)),
  playNow: async (id: number) => {
    await addDoc(collection(db, 'audio_commands'), { config_id: String(id), created_at: serverTimestamp() });
    return { data: {} };
  },
};

// ── ALERTS ────────────────────────────────────────────────────────────────────

export const alertsAPI = {
  list: (params?: Record<string, string>) => {
    const filters = params?.lot ? [where('lot', '==', params.lot)] : [];
    return listCol<Alert>('alerts', filters);
  },
  resolve: async (id: string) => {
    await updateDoc(doc(db, 'alerts', id), { is_resolved: true, resolved_at: new Date().toISOString(), updated_at: serverTimestamp() });
    return { data: {} };
  },
};

// ── AUDIT LOGS ────────────────────────────────────────────────────────────────

export const auditAPI = {
  list: (params?: Record<string, string>) => {
    const filters = params?.lot ? [where('lot', '==', params.lot)] : [];
    return listCol<AuditLog>('audit_logs', filters);
  },
};

// ── GATE COMMANDS ─────────────────────────────────────────────────────────────

export const gateAPI = {
  command: async (data: GateCommandPayload) => {
    if (data.command === 'open') {
      await sendDeviceCommand(data.gate_type === 'exit' ? 'open_exit_gate' : 'open_entrance_gate', { gate_id: data.gate_id });
    }
    await addDoc(collection(db, 'gate_commands'), { ...data, created_at: serverTimestamp() });
    return { data: {} };
  },
};

// ── USERS (Admin) ─────────────────────────────────────────────────────────────

/** Mirror a profile's role/active flag into RTDB staff/{uid} (RTDB rules can't read Firestore). */
async function syncStaffMirror(uid: string) {
  const { auth } = await import('../firebase');
  if (uid === auth.currentUser?.uid) return;   // admins cannot change their own role/active flag
  const s = await getDoc(doc(db, 'users', uid));
  if (!s.exists()) { await rtdbRemove(rtdbRef(rtdb, `staff/${uid}`)); return; }
  const u = s.data() as User;
  await rtdbSet(rtdbRef(rtdb, `staff/${uid}`), { role: u.role, active: u.is_active !== false });
}

export const usersAPI = {
  list:   (params?: Record<string, string>) => listCol<User>('users', params?.role ? [where('role', '==', params.role)] : []),
  get:    (id: string) => getOne<User>('users', id),
  create: async (data: Partial<User> & { password: string }) => {
    // Use a throw-away secondary app so the admin stays signed in.
    const { initializeApp, deleteApp } = await import('firebase/app');
    const { getAuth, createUserWithEmailAndPassword, signOut } = await import('firebase/auth');
    const { app } = await import('../firebase');
    const secondary = initializeApp(app.options, `create-user-${Date.now()}`);
    try {
      const username = (data.username ?? '').trim();
      const email = `${username}@iuiupark.app`.toLowerCase();
      const cred = await createUserWithEmailAndPassword(getAuth(secondary), email, data.password);
      const { password: _p, ...profile } = data;
      const first = profile.first_name ?? username;
      const last  = profile.last_name ?? '';
      await setDoc(doc(db, 'users', cred.user.uid), {
        phone: '', is_active: true, ...profile, username, email,
        first_name: first, last_name: last, full_name: `${first} ${last}`.trim(),
        date_joined: new Date().toISOString(), created_at: serverTimestamp(), updated_at: serverTimestamp(),
      });
      await syncStaffMirror(cred.user.uid);
      await signOut(getAuth(secondary));
      return getOne<User>('users', cred.user.uid);
    } finally {
      await deleteApp(secondary);
    }
  },
  update: async (id: string, data: Partial<User>) => {
    const res = await update<User>('users', id, data);
    await syncStaffMirror(id);
    return res;
  },
  delete: async (id: string) => {
    await rtdbRemove(rtdbRef(rtdb, `staff/${id}`));
    return remove('users', id);
  },
  me: async (): Promise<{ data: User }> => {
    const { auth } = await import('../firebase');
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Not logged in');
    return getOne<User>('users', uid);
  },
};

// ── ATTENDANT ASSIGNMENTS ─────────────────────────────────────────────────────

export const assignmentsAPI = {
  list:   (params?: Record<string, string>) => {
    const filters = params?.lot ? [where('lot', '==', params.lot)] : [];
    return listCol<AttendantAssignment>('assignments', filters);
  },
  create: (data: Partial<AttendantAssignment>) => create<AttendantAssignment>('assignments', data),
  update: (id: string, data: Partial<AttendantAssignment>) => update<AttendantAssignment>('assignments', id, data),
  delete: (id: string) => remove('assignments', id),
};

// ── ESP32 DEVICES (Realtime Database) ────────────────────────────────────────

function toDevice(device_id: string, d: any): Device {
  const seen: number | null = d?.status?.last_seen ?? null;
  const age = seen ? serverNow() - seen : null;
  return {
    id: device_id as any,
    device_id,
    name: d?.info?.name ?? device_id,
    device_type: d?.info?.device_type ?? 'entrance_unit',
    lot: d?.info?.lot ?? null,
    lot_name: null,
    online_status: age !== null && age < ONLINE_WINDOW_MS,
    last_seen: seen ? new Date(seen).toISOString() : null,
    seconds_since_seen: age !== null ? Math.max(0, Math.round(age / 1000)) : null,
    ip_address: d?.status?.ip ?? null,
    firmware_version: d?.status?.fw ?? '',
    notes: d?.info?.notes ?? '',
    created_at: '',
    updated_at: '',
  };
}

async function getDevice(id: string | number): Promise<{ data: Device }> {
  const s = await rtdbGet(rtdbRef(rtdb, `devices/${id}`));
  return { data: toDevice(String(id), s.val()) };
}

export const devicesAPI = {
  list: async (): Promise<{ data: PaginatedResponse<Device> }> => {
    const all = await readDevices();
    const results = Object.entries(all).map(([id, d]) => toDevice(id, d));
    return { data: { count: results.length, results, next: null, previous: null } };
  },
  get: (id: string | number) => getDevice(id),
  create: async (data: Partial<Device>) => {
    const id = (data.device_id || DEFAULT_DEVICE_ID).trim();
    await rtdbUpdate(rtdbRef(rtdb, `devices/${id}/info`), {
      name: data.name ?? id, device_type: data.device_type ?? 'entrance_unit',
      lot: data.lot ?? null, notes: data.notes ?? '',
    });
    return getDevice(id);
  },
  update: async (id: string | number, data: Partial<Device>) => {
    const patch: Record<string, unknown> = {};
    if (data.name !== undefined)        patch.name = data.name;
    if (data.device_type !== undefined) patch.device_type = data.device_type;
    if (data.lot !== undefined)         patch.lot = data.lot;
    if (data.notes !== undefined)       patch.notes = data.notes;
    await rtdbUpdate(rtdbRef(rtdb, `devices/${id}/info`), patch);
    return getDevice(id);
  },
  delete: async (id: string | number) => {
    await rtdbRemove(rtdbRef(rtdb, `devices/${id}`));
    return { data: {} };
  },
  events: async (params?: Record<string, string>): Promise<{ data: PaginatedResponse<SensorEvent> }> => {
    const all = await readDevices();
    const ids = params?.device ? [params.device] : Object.keys(all);
    const max = Number(params?.limit ?? 100);
    const results: SensorEvent[] = [];
    for (const id of ids) {
      const s = await rtdbGet(rtdbQuery(rtdbRef(rtdb, `devices/${id}/events`), limitToLast(max)));
      s.forEach(child => {
        const e = child.val() ?? {};
        const { event_type, ts, ...payload } = e;
        results.push({
          id: child.key as any, device: id as any, device_name: all[id]?.info?.name ?? id,
          event_type, payload, timestamp: ts ? new Date(ts).toISOString() : '', processed: true,
        });
      });
    }
    results.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return { data: { count: results.length, results: results.slice(0, max), next: null, previous: null } };
  },
};

export const esp32API = {
  openGate: async (data: GateOpenPayload) => {
    const command_id = await sendDeviceCommand(
      data.gate_type === 'exit' ? 'open_exit_gate' : 'open_entrance_gate',
      data.duration_ms ? { duration_ms: data.duration_ms } : {},
      data.device_id || DEFAULT_DEVICE_ID,
    );
    return { data: { status: 'queued', command_id } };
  },
  updateLCD: async (data: LCDUpdatePayload) => {
    const command_id = await sendDeviceCommand('lcd_message', {
      line1: (data.line1 ?? '').slice(0, 16), line2: (data.line2 ?? '').slice(0, 16),
      ...(data.duration_ms ? { duration_ms: data.duration_ms } : {}),
    }, data.device_id || DEFAULT_DEVICE_ID);
    return { data: { status: 'queued', command_id } };
  },
  playAudio: async (data: AudioPlayPayload) => {
    const command_id = await sendDeviceCommand('play_audio', { track: data.track_number }, data.device_id || DEFAULT_DEVICE_ID);
    return { data: { status: 'queued', command_id } };
  },
  emergencyOpenAll: async (device_id: string = DEFAULT_DEVICE_ID) => {
    const command_id = await sendDeviceCommand('emergency_open_all', {}, device_id);
    return { data: { status: 'queued', command_id } };
  },
};

export const pricingAPI = slotTypesAPI;
export default {} as any;
