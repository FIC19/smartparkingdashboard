/**
 * IUIU Smart Parking — live lot updates over Firebase Realtime Database.
 *
 * Keeps the old "WebSocket" handler API so views stay unchanged, but the
 * source is now RTDB:
 *   • devices/{id}/sensors  (written by the ESP32)  → slot_update, entrance_detected,
 *                                                     exit_detected, alert (fire)
 *     Readings count as live only while the device heartbeat is fresh.
 *   • lots/{lotId}/feed     (written by dashboards) → ticket_created, ticket_closed, new_ticket, …
 */
import { useEffect, useRef, useCallback } from 'react';
import { ref, onValue, onChildAdded, query, orderByChild, startAt } from 'firebase/database';
import { rtdb } from '../firebase';
import { deviceLot, isOnline, occupancyFrom, publishLotEvent, serverNow, slotDocId, type RtdbDevice } from '../live';
import type { WSMessageType } from '../types';

type Handler<T = unknown> = (payload: T) => void;
type HandlerMap = Partial<Record<WSMessageType, Handler<any>>>;

interface SensorMemory {
  slots: Record<string, boolean>;
  entrance: boolean;
  exit: boolean;
  fire: boolean;
}

export function useLotWebSocket(lotId: string, handlers: HandlerMap) {
  const handlersRef = useRef<HandlerMap>(handlers);
  useEffect(() => { handlersRef.current = handlers; }, [handlers]);

  const emit = useCallback((type: WSMessageType, payload: unknown) => {
    const h = handlersRef.current[type];
    if (h) {
      try { h(payload); } catch (err) { console.error(`[live] handler ${type} failed`, err); }
    }
  }, []);

  // ── ESP32 sensors ──────────────────────────────────────────────────────────
  // Slots are reported live only while the controller's heartbeat is fresh; otherwise
  // they become 'unknown' (with the last reading kept separately as last_known_status).
  useEffect(() => {
    if (!lotId) return;
    const slotState: Record<string, string> = {};         // sensor → "status|last_known"
    const memory: Record<string, SensorMemory> = {};
    let devices: Record<string, RtdbDevice> = {};
    let first = true;

    const publishSlots = () => {
      const occ = occupancyFrom(devices, lotId);
      const names = new Set([...Object.keys(occ.live), ...Object.keys(occ.stale), ...Object.keys(slotState)]);
      const snapshotSlots: unknown[] = [];
      for (const name of names) {
        const live = name in occ.live;
        const status = live ? (occ.live[name] ? 'occupied' : 'vacant') : 'unknown';
        const lastKnown = !live && name in occ.stale ? (occ.stale[name] ? 'occupied' : 'vacant') : null;
        const payload = {
          id: slotDocId(name), lot: lotId, slot_number: name, sensor_id: name,
          status, live, last_known_status: lastKnown, last_updated: new Date().toISOString(),
        };
        snapshotSlots.push(payload);
        const key = `${status}|${lastKnown}`;
        if (slotState[name] !== key) { slotState[name] = key; emit('slot_update', payload); }
      }
      if (first && snapshotSlots.length) emit('slots_snapshot', snapshotSlots);
      first = false;
    };

    const unsub = onValue(ref(rtdb, 'devices'), snapshot => {
      devices = (snapshot.val() as Record<string, RtdbDevice> | null) ?? {};

      for (const [deviceId, d] of Object.entries(devices)) {
        if (deviceLot(d) !== lotId) continue;
        const online = isOnline(d);
        const prev = memory[deviceId];
        const s = d.sensors ?? {};
        const next: SensorMemory = {
          slots: {}, entrance: !!s.entrance?.detected, exit: !!s.exit?.detected, fire: !!s.smoke?.alert,
        };
        // Vehicle-detected events only from a live controller, on a rising edge.
        if (online && prev) {
          if (next.entrance && !prev.entrance) emit('entrance_detected', { device_id: deviceId, lot: lotId });
          if (next.exit && !prev.exit) emit('exit_detected', { device_id: deviceId, lot: lotId, gate_name: 'exit gate' });
        }
        if (next.fire && (!prev || !prev.fire)) {
          const alert = {
            id: `fire-${deviceId}-${Date.now()}`, lot: lotId, alert_type: 'fire',
            message: online
              ? `Smoke detected by ${d.info?.name || deviceId} (level ${s.smoke?.value ?? '?'})`
              : `Last reading from ${d.info?.name || deviceId} (now OFFLINE) reported smoke — check on site`,
            is_resolved: false, created_at: new Date().toISOString(),
          };
          emit('alert', alert);
          emit('fire_alert', alert);
        }
        memory[deviceId] = next;
      }
      publishSlots();
    }, err => console.error('[live] devices listener error', err));

    // Heartbeats expire without any database change, so re-evaluate periodically.
    const timer = setInterval(publishSlots, 3_000);
    return () => { unsub(); clearInterval(timer); };
  }, [lotId, emit]);

  // ── Dashboard-to-dashboard feed ─────────────────────────────────────────────
  useEffect(() => {
    if (!lotId) return;
    const since = serverNow() - 2_000; // only new events, not history
    const q = query(ref(rtdb, `lots/${lotId}/feed`), orderByChild('ts'), startAt(since));
    const unsub = onChildAdded(q, snap => {
      const msg = snap.val() as { type?: WSMessageType; payload?: unknown } | null;
      if (msg?.type) emit(msg.type, msg.payload);
    }, err => console.error('[live] feed listener error', err));
    return () => unsub();
  }, [lotId, emit]);

  const send = useCallback((msg: Record<string, unknown>) => {
    const { type, payload, ...rest } = msg as { type?: WSMessageType; payload?: unknown };
    if (type) publishLotEvent(lotId, type, payload ?? rest);
  }, [lotId]);

  return { send };
}
