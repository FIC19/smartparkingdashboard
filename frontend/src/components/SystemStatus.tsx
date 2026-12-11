/**
 * Small fixed status pill shown on every signed-in screen.
 * Keeps the two connections separate:
 *   • Firebase — is this browser connected to the Realtime Database?
 *   • ESP32    — has the parking controller sent a heartbeat recently?
 */
import React, { useEffect, useState } from 'react';
import { ref, onValue } from 'firebase/database';
import { rtdb } from '../firebase';
import { isOnline, serverNow, type RtdbDevice } from '../live';
import { useAuth } from '../context/AuthContext';
import { useViewport } from './responsive';
import { Database, Cpu } from 'lucide-react';

function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export default function SystemStatus() {
  const { isAuthenticated } = useAuth();
  const [connected, setConnected] = useState<boolean | null>(null);
  const [devices, setDevices] = useState<Record<string, RtdbDevice>>({});
  const [, tick] = useState(0);
  const { isMobile } = useViewport();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    const u1 = onValue(ref(rtdb, '.info/connected'), s => setConnected(s.val() === true));
    const u2 = onValue(ref(rtdb, 'devices'), s => setDevices((s.val() as Record<string, RtdbDevice>) ?? {}),
                       () => setDevices({}));
    const t = setInterval(() => tick(n => n + 1), 3_000);
    return () => { u1(); u2(); clearInterval(t); };
  }, [isAuthenticated]);

  if (!isAuthenticated) return null;

  const list = Object.entries(devices);
  const online = list.filter(([, d]) => isOnline(d));
  const newest = Math.max(0, ...list.map(([, d]) => d.status?.last_seen ?? 0));

  const fb = connected === null ? { c: '#9ca3af', t: 'Firebase: connecting…' }
           : connected          ? { c: '#16a34a', t: 'Firebase: connected' }
           :                      { c: '#dc2626', t: 'Firebase: disconnected' };
  const esp = list.length === 0     ? { c: '#9ca3af', t: 'ESP32: not registered' }
            : online.length > 0     ? { c: '#16a34a', t: `ESP32: online (${online.length}/${list.length})` }
            : newest                ? { c: '#dc2626', t: `ESP32: OFFLINE · last seen ${age(serverNow() - newest)} ago` }
            :                         { c: '#dc2626', t: 'ESP32: OFFLINE · never connected' };

  const dot = (c: string) => (
    <span style={{ width: 8, height: 8, borderRadius: '50%', background: c, display: 'inline-block', flexShrink: 0 }} />
  );

  const hint = online.length === 0 ? 'Slot readings are unavailable and gate commands are disabled until the ESP32 reconnects.' : undefined;
  const base: React.CSSProperties = {
    position: 'fixed', right: 12, bottom: 12, zIndex: 2500,
    background: 'rgba(255,255,255,0.96)', border: '1px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    fontFamily: "'Inter', system-ui, sans-serif", fontSize: 11, fontWeight: 600, color: '#374151',
  };

  // Phones: a compact two-dot button that expands on tap, so it never covers actions.
  if (isMobile && !expanded) {
    return (
      <button onClick={() => setExpanded(true)} aria-label={`${fb.t}. ${esp.t}. Tap for details.`}
        style={{ ...base, borderRadius: 999, height: 36, padding: '0 12px', display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
        <Database size={14} aria-hidden="true" />{dot(fb.c)}<Cpu size={14} aria-hidden="true" style={{ marginLeft: 4 }} />{dot(esp.c)}
      </button>
    );
  }
  return (
    <div role="status" title={hint} onClick={isMobile ? () => setExpanded(false) : undefined}
      style={{ ...base, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center',
        padding: isMobile ? '10px 14px' : '6px 12px', borderRadius: isMobile ? 12 : 999, maxWidth: 'calc(100vw - 24px)',
        flexDirection: isMobile ? 'column' : 'row', alignContent: 'flex-start', cursor: isMobile ? 'pointer' : 'default' }}>
      <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><Database size={13} aria-hidden="true" />{dot(fb.c)}{fb.t}</span>
      <span style={{ display: 'flex', gap: 5, alignItems: 'center' }}><Cpu size={13} aria-hidden="true" />{dot(esp.c)}{esp.t}</span>
      {isMobile && hint && <span style={{ fontWeight: 500, color: '#6b7280', maxWidth: 260 }}>{hint}</span>}
    </div>
  );}
