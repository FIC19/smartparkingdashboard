/**
 * IUIU Smart Parking — live ESP32 device status over Firebase Realtime Database.
 * Emits `device_status` on every heartbeat, and `device_online` / `device_offline`
 * when a device starts or stops sending heartbeats.
 */
import { useEffect, useRef, useCallback } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import { ONLINE_WINDOW_MS, sendDeviceCommand, serverNow, type EspCommand, type RtdbDevice } from '../live';
import type { WSMessageType } from '../types';

type Handler<T = unknown> = (payload: T) => void;
type HandlerMap = Partial<Record<WSMessageType, Handler<any>>>;

export function useDeviceWebSocket(handlers: HandlerMap) {
  const handlersRef = useRef<HandlerMap>(handlers);
  useEffect(() => { handlersRef.current = handlers; }, [handlers]);

  useEffect(() => {
    const lastSeen: Record<string, number> = {};
    const online: Record<string, boolean> = {};
    const emit = (type: WSMessageType, payload: unknown) => handlersRef.current[type]?.(payload);

    const unsub = onValue(ref(rtdb, 'devices'), snap => {
      const devices = (snap.val() as Record<string, RtdbDevice> | null) ?? {};
      for (const [device_id, d] of Object.entries(devices)) {
        const seen = d.status?.last_seen ?? 0;
        if (seen && seen !== lastSeen[device_id]) {
          lastSeen[device_id] = seen;
          emit('device_status', {
            device_id, last_seen: new Date(seen).toISOString(),
            ip_address: d.status?.ip ?? null, uptime_ms: d.status?.uptime_ms ?? 0,
          });
        }
      }
    });

    // Detect devices going silent (no heartbeat within the window)
    const timer = setInterval(() => {
      const now = serverNow();
      for (const [device_id, seen] of Object.entries(lastSeen)) {
        const isOnline = now - seen < ONLINE_WINDOW_MS;
        if (online[device_id] !== isOnline) {
          online[device_id] = isOnline;
          emit(isOnline ? 'device_online' : 'device_offline', { device_id });
        }
      }
    }, 2_000);

    return () => { unsub(); clearInterval(timer); };
  }, []);

  const send = useCallback((msg: Record<string, unknown>) => {
    const { command, device_id, ...rest } = msg as { command?: EspCommand; device_id?: string };
    if (command) sendDeviceCommand(command, rest, device_id);
  }, []);

  return { send };
}
