/**
 * IUIU Smart Parking — Firebase Realtime Database live layer
 *
 * The ESP32 talks ONLY to the Realtime Database (REST over HTTPS).
 * Firestore holds business data (users, lots, slots, tickets, …).
 *
 * RTDB layout
 * ───────────
 * devices/{deviceId}/
 *   info     { name, device_type, lot, notes }          ← written by the dashboard
 *   status   { online, last_seen, uptime_ms, ip, rssi, fw } ← ESP32 heartbeat
 *   sensors/
 *     slots/{L1..R3}  { occupied, distance }             ← ESP32
 *     entrance        { detected }                       ← ESP32
 *     exit            { detected }                       ← ESP32
 *     smoke           { alert, value }                   ← ESP32
 *   commands/{cmdId} { command, issued_by, created_at, expires_at, … } ← staff enqueue;
 *                                                      ESP32 runs (or expires) then deletes
 *   acks/{cmdId}     { result: done|expired|rejected, at } ← ESP32
 *   events/{pushId}  { event_type, …, ts }               ← ESP32 log
 *
 * staff/{uid}           { role, active }  ← mirror of Firestore users (for RTDB rules)
 * device_accounts/{uid} deviceId          ← binds the ESP32 login to its device
 *
 * lots/{lotId}/feed/{pushId} { type, payload, ts }      ← dashboard → dashboard broadcast
 */
import { ref, push, set, get, remove, serverTimestamp, onValue } from 'firebase/database';
import { rtdb, auth } from './firebase';
import type { WSMessageType } from './types';

export const DEFAULT_DEVICE_ID: string = import.meta.env.VITE_ESP32_DEVICE_ID || 'parking_esp32';
export const DEFAULT_LOT_ID: string    = import.meta.env.VITE_DEFAULT_LOT_ID   || 'main-lot';

/** A device is "online" if its last heartbeat is newer than this. */
export const ONLINE_WINDOW_MS = 15_000;
/** Commands not picked up within this time are discarded (never run late). */
export const COMMAND_TTL_MS = 20_000;

export class DeviceOfflineError extends Error {
  constructor(deviceId: string) {
    super(`ESP32 "${deviceId}" is offline — hardware command not sent`);
    this.name = 'DeviceOfflineError';
  }
}

export function isOnline(d: RtdbDevice | undefined | null): boolean {
  const seen = d?.status?.last_seen;
  return !!seen && serverNow() - seen < ONLINE_WINDOW_MS;
}

export type EspCommand =
  | 'open_entrance_gate'
  | 'open_exit_gate'
  | 'lcd_message'
  | 'play_audio'
  | 'emergency_open_all';

export type CommandResult = 'done' | 'expired' | 'rejected' | 'timeout';

/**
 * Queue a command for an ESP32. Refuses (throws DeviceOfflineError) if the device has no
 * fresh heartbeat. Every command carries an expiry; the ESP32 discards expired commands,
 * and the sender removes its own command if nobody picked it up.
 */
export async function sendDeviceCommand(
  command: EspCommand,
  extra: Record<string, unknown> = {},
  deviceId: string = DEFAULT_DEVICE_ID,
): Promise<string> {
  const status = await get(ref(rtdb, `devices/${deviceId}/status`));
  if (!isOnline({ status: status.val() })) throw new DeviceOfflineError(deviceId);

  const cmdRef = push(ref(rtdb, `devices/${deviceId}/commands`));
  const clean = JSON.parse(JSON.stringify(extra));
  await set(cmdRef, {
    ...clean, command,
    issued_by: auth.currentUser?.uid ?? '',
    created_at: serverTimestamp(),
    expires_at: Math.round(serverNow() + COMMAND_TTL_MS),
  });
  // Clean up if the device never consumed it (the device also ignores it once expired).
  setTimeout(() => { remove(cmdRef).catch(() => {}); }, COMMAND_TTL_MS + 5_000);
  return cmdRef.key as string;
}

/** Resolve when the ESP32 acknowledges a command (or after timeoutMs). */
export function waitForCommandResult(cmdId: string, deviceId: string = DEFAULT_DEVICE_ID,
                                     timeoutMs = COMMAND_TTL_MS): Promise<CommandResult> {
  return new Promise(resolve => {
    let done = false;
    const unsub = onValue(ref(rtdb, `devices/${deviceId}/acks/${cmdId}`), s => {
      const r = (s.val() as { result?: CommandResult } | null)?.result;
      if (r && !done) { done = true; unsub(); clearTimeout(t); resolve(r); }
    }, () => { if (!done) { done = true; clearTimeout(t); resolve('timeout'); } });
    const t = setTimeout(() => { if (!done) { done = true; unsub(); resolve('timeout'); } }, timeoutMs);
  });
}

/** Human-readable outcome of a gate command, for toasts. Never throws. */
export async function gateCommandMessage(send: () => Promise<string>, waitForAck = false): Promise<{ ok: boolean; message: string }> {
  try {
    const id = await send();
    if (!waitForAck) return { ok: true, message: '🔓 Gate command sent to ESP32' };
    const r = await waitForCommandResult(id);
    if (r === 'done')    return { ok: true,  message: '🔓 Gate opened (confirmed by ESP32)' };
    if (r === 'expired') return { ok: false, message: '⚠ Gate command expired before the ESP32 ran it' };
    if (r === 'rejected')return { ok: false, message: '⚠ ESP32 rejected the gate command' };
    return { ok: false, message: '⚠ No confirmation from ESP32 — check the gate' };
  } catch (err) {
    if (err instanceof DeviceOfflineError) return { ok: false, message: '⚠ ESP32 offline — gate NOT opened. Open it manually.' };
    console.error('[live] gate command failed', err);
    return { ok: false, message: '❌ Gate command failed (permission or connection)' };
  }
}

/** Broadcast an app event (ticket created/closed, …) to every dashboard watching the lot. */
export async function publishLotEvent(lotId: string | null | undefined, type: WSMessageType, payload: unknown) {
  if (!lotId) return;
  try {
    // RTDB rejects `undefined` values — strip them via JSON round-trip.
    const clean = JSON.parse(JSON.stringify(payload ?? null));
    await push(ref(rtdb, `lots/${lotId}/feed`), { type, payload: clean, ts: serverTimestamp() });
  } catch (err) {
    console.warn('[live] publishLotEvent failed', err);
  }
}

export interface RtdbDevice {
  info?:    { name?: string; device_type?: string; lot?: string | null; notes?: string };
  status?:  { online?: boolean; last_seen?: number; uptime_ms?: number; ip?: string; rssi?: number; fw?: string };
  sensors?: {
    slots?:    Record<string, { occupied?: boolean; distance?: number }>;
    entrance?: { detected?: boolean };
    exit?:     { detected?: boolean };
    smoke?:    { alert?: boolean; value?: number };
  };
}

/** Lot a device belongs to (unassigned devices count for the default lot). */
export function deviceLot(d: RtdbDevice | undefined): string {
  return d?.info?.lot || DEFAULT_LOT_ID;
}

/** Firestore slot document id for an ESP32 slot sensor name ("L1" → "slot-L1"). */
export const slotDocId = (sensor: string) => `slot-${sensor}`;

export async function readDevices(): Promise<Record<string, RtdbDevice>> {
  const s = await get(ref(rtdb, 'devices'));
  return (s.val() as Record<string, RtdbDevice> | null) ?? {};
}

export interface LiveOccupancy {
  /** at least one controller for this lot has a fresh heartbeat */
  online: boolean;
  /** newest heartbeat (ms, server clock) or null if never seen */
  lastSeen: number | null;
  /** sensor name → occupied, from ONLINE devices only */
  live: Record<string, boolean>;
  /** sensor name → occupied, last reading from OFFLINE devices (stale) */
  stale: Record<string, boolean>;
}

/** Live occupancy for a lot. Readings from offline controllers are reported as stale, never as live. */
export async function readLiveOccupancy(lotId: string): Promise<LiveOccupancy> {
  return occupancyFrom(await readDevices(), lotId);
}

export function occupancyFrom(devices: Record<string, RtdbDevice>, lotId: string): LiveOccupancy {
  const out: LiveOccupancy = { online: false, lastSeen: null, live: {}, stale: {} };
  for (const d of Object.values(devices)) {
    if (deviceLot(d) !== lotId) continue;
    const on = isOnline(d);
    const seen = d.status?.last_seen ?? null;
    if (seen && (!out.lastSeen || seen > out.lastSeen)) out.lastSeen = seen;
    if (on) out.online = true;
    for (const [name, v] of Object.entries(d.sensors?.slots ?? {})) (on ? out.live : out.stale)[name] = !!v?.occupied;
  }
  return out;
}

let serverOffset = 0;
onValue(ref(rtdb, '.info/serverTimeOffset'), s => { serverOffset = (s.val() as number) ?? 0; });
/** Current time on the Firebase server clock (ms). */
export const serverNow = () => Date.now() + serverOffset;
