/**
 * Skeleton loaders + initial-load state helpers.
 *
 * - Shimmer is a subtle moving highlight; it is switched off for users who
 *   prefer reduced motion (the blocks stay as static placeholders).
 * - `tone="dark"` is for the dark display screens / sidebars.
 * - Skeletons only stand in for content that is being *read*. Actions
 *   (login, payment, ticket issue, gate commands) use disabled buttons with
 *   explicit text instead, so an operator is never left guessing whether a
 *   transaction or a command happened.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';

// ── one-time CSS ────────────────────────────────────────────────────────────
const CSS = `
.sk{position:relative;overflow:hidden;background:#e5e7eb;border-radius:6px;flex-shrink:0}
.sk.sk-dark{background:rgba(255,255,255,.09)}
.sk::after{content:'';position:absolute;inset:0;transform:translateX(-100%);
  background:linear-gradient(90deg,transparent,rgba(255,255,255,.6),transparent);
  animation:sk-shimmer 1.4s ease-in-out infinite}
.sk.sk-dark::after{background:linear-gradient(90deg,transparent,rgba(255,255,255,.08),transparent)}
@keyframes sk-shimmer{100%{transform:translateX(100%)}}
@keyframes pulseDot{0%,100%{opacity:.3}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.sk::after{animation:none;display:none}}
.sk-wait{visibility:hidden}
.sk-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px}
.sk-slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:8px}
@media (max-width:700px){.sk-side{display:none!important}.sk-main{padding:14px!important}}
`;
if (typeof document !== 'undefined' && !document.getElementById('sk-css')) {
  const el = document.createElement('style');
  el.id = 'sk-css';
  el.textContent = CSS;
  document.head.appendChild(el);
}

type Tone = 'light' | 'dark';
const card = (tone: Tone): React.CSSProperties => tone === 'dark'
  ? { background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)', borderRadius: 12, padding: 16 }
  : { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: 16 };

// ── primitives ──────────────────────────────────────────────────────────────
export function Skeleton({ w = '100%', h = 14, r = 6, tone = 'light', style }:
  { w?: number | string; h?: number | string; r?: number | string; tone?: Tone; style?: React.CSSProperties }) {
  return <div aria-hidden="true" className={`sk${tone === 'dark' ? ' sk-dark' : ''}`}
              style={{ width: w, height: h, borderRadius: r, ...style }} />;
}

export function SkText({ lines = 3, tone = 'light', gap = 8, last = '60%' }:
  { lines?: number; tone?: Tone; gap?: number; last?: string }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap }}>
    {Array.from({ length: lines }, (_, i) =>
      <Skeleton key={i} tone={tone} h={12} w={i === lines - 1 && lines > 1 ? last : '100%'} />)}
  </div>;
}

export const SkHeading = ({ w = '38%', tone = 'light' }: { w?: string; tone?: Tone }) =>
  <Skeleton w={w} h={22} r={8} tone={tone} />;

export const SkCircle = ({ size = 36, tone = 'light' }: { size?: number; tone?: Tone }) =>
  <Skeleton w={size} h={size} r="50%" tone={tone} />;

// ── composites ──────────────────────────────────────────────────────────────
export function SkStatCards({ count = 4, tone = 'light' }: { count?: number; tone?: Tone }) {
  return <div className="sk-stats">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} style={{ ...card(tone), display: 'flex', gap: 12, alignItems: 'center' }}>
        <Skeleton w={40} h={40} r={10} tone={tone} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton w="55%" h={10} tone={tone} />
          <Skeleton w="40%" h={20} tone={tone} />
        </div>
      </div>))}
  </div>;
}

export function SkTable({ rows = 5, cols = 4, tone = 'light', title = true }:
  { rows?: number; cols?: number; tone?: Tone; title?: boolean }) {
  return <div style={card(tone)}>
    {title && <div style={{ marginBottom: 14 }}><Skeleton w="30%" h={16} tone={tone} /></div>}
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols},1fr)`, gap: 12, paddingBottom: 10, borderBottom: '1px solid rgba(0,0,0,.06)' }}>
      {Array.from({ length: cols }, (_, i) => <Skeleton key={i} w="60%" h={10} tone={tone} />)}
    </div>
    {Array.from({ length: rows }, (_, r) => (
      <div key={r} style={{ display: 'grid', gridTemplateColumns: `repeat(${cols},1fr)`, gap: 12, padding: '12px 0', borderBottom: r < rows - 1 ? '1px solid rgba(0,0,0,.04)' : 'none' }}>
        {Array.from({ length: cols }, (_, c) => <Skeleton key={c} w={c === 0 ? '80%' : `${50 + ((r + c) % 3) * 15}%`} h={12} tone={tone} />)}
      </div>))}
  </div>;
}

export function SkChart({ h = 170, bars = 12, tone = 'light' }: { h?: number; bars?: number; tone?: Tone }) {
  return <div style={card(tone)}>
    <div style={{ marginBottom: 14 }}><Skeleton w="35%" h={16} tone={tone} /></div>
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: h }}>
      {Array.from({ length: bars }, (_, i) =>
        <Skeleton key={i} tone={tone} w={`${100 / bars}%`} h={`${30 + ((i * 37) % 60)}%`} r={4} />)}
    </div>
  </div>;
}

export function SkForm({ fields = 4, tone = 'light' }: { fields?: number; tone?: Tone }) {
  return <div style={{ ...card(tone), display: 'flex', flexDirection: 'column', gap: 16 }}>
    <Skeleton w="40%" h={16} tone={tone} />
    {Array.from({ length: fields }, (_, i) => (
      <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <Skeleton w="25%" h={10} tone={tone} />
        <Skeleton h={38} r={8} tone={tone} />
      </div>))}
    <Skeleton w="45%" h={40} r={10} tone={tone} />
  </div>;
}

export function SkNav({ items = 6, tone = 'dark' }: { items?: number; tone?: Tone }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
    {Array.from({ length: items }, (_, i) => (
      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px' }}>
        <Skeleton w={20} h={20} r={6} tone={tone} />
        <Skeleton w={`${50 + (i % 3) * 12}%`} h={12} tone={tone} />
      </div>))}
  </div>;
}

export function SkSlotGrid({ count = 12, tone = 'light', title = true }: { count?: number; tone?: Tone; title?: boolean }) {
  return <div style={card(tone)}>
    {title && <div style={{ marginBottom: 14 }}><Skeleton w="28%" h={16} tone={tone} /></div>}
    <div className="sk-slots">
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} h={56} r={10} tone={tone} />)}
    </div>
  </div>;
}

export function SkDeviceCards({ count = 2, tone = 'light' }: { count?: number; tone?: Tone }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))', gap: 14 }}>
    {Array.from({ length: count }, (_, i) => (
      <div key={i} style={{ ...card(tone), display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <SkCircle size={38} tone={tone} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Skeleton w="60%" h={14} tone={tone} /><Skeleton w="35%" h={10} tone={tone} />
          </div>
          <Skeleton w={64} h={22} r={11} tone={tone} />
        </div>
        <SkText lines={3} tone={tone} />
      </div>))}
  </div>;
}

export function SkTicket({ tone = 'light' }: { tone?: Tone }) {
  return <div style={{ ...card(tone), display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 420 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><Skeleton w="40%" h={18} tone={tone} /><Skeleton w="22%" h={18} tone={tone} /></div>
    {Array.from({ length: 5 }, (_, i) => (
      <div key={i} style={{ display: 'flex', justifyContent: 'space-between' }}>
        <Skeleton w="30%" h={12} tone={tone} /><Skeleton w={`${25 + (i % 3) * 10}%`} h={12} tone={tone} />
      </div>))}
    <Skeleton h={1} tone={tone} />
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><Skeleton w="25%" h={20} tone={tone} /><Skeleton w="35%" h={20} tone={tone} /></div>
  </div>;
}

/** Content area of a dashboard: stat row, slot map and a table. */
export function SkDashboardContent({ stats = 4, slots = 6, tone = 'light' }: { stats?: number; slots?: number; tone?: Tone }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }} role="status" aria-label="Loading">
    <SkStatCards count={stats} tone={tone} />
    <SkSlotGrid count={slots} tone={tone} />
    <SkTable rows={4} cols={4} tone={tone} />
  </div>;
}

/** Full page: sidebar (hidden on phones) + header + dashboard content. */
export function SkPage({ sidebar = '#14532d', bg = '#f0fdf4' }: { sidebar?: string; bg?: string }) {
  return <div style={{ display: 'flex', minHeight: '100vh', background: bg, fontFamily: "'Inter', system-ui, sans-serif" }}
              role="status" aria-label="Loading">
    <aside className="sk-side" style={{ width: 220, background: sidebar, padding: '18px 14px', display: 'flex', flexDirection: 'column', gap: 22, flexShrink: 0 }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Skeleton w={34} h={34} r={8} tone="dark" />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}><Skeleton w="70%" h={11} tone="dark" /><Skeleton w="50%" h={9} tone="dark" /></div>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><SkCircle size={32} tone="dark" /><Skeleton w="55%" h={11} tone="dark" /></div>
      <SkNav items={5} />
    </aside>
    <main className="sk-main" style={{ flex: 1, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}><SkHeading /><Skeleton w="22%" h={10} /></div>
        <Skeleton w={110} h={28} r={14} />
      </div>
      <Skeleton h={110} r={16} />
      <SkDashboardContent />
    </main>
  </div>;
}

// ── loading-state helpers ───────────────────────────────────────────────────

/**
 * Tracks only the FIRST load of a view. Background refreshes after a
 * successful load never bring the skeleton back and never replace good
 * content with an error (they are just logged).
 */
export function useInitialLoad() {
  const loaded = useRef(false);
  const [state, setState] = useState<{ loading: boolean; error: unknown }>({ loading: true, error: null });
  const [attempt, setAttempt] = useState(0);
  const done = useCallback(() => { loaded.current = true; setState({ loading: false, error: null }); }, []);
  const fail = useCallback((e: unknown) => {
    if (loaded.current) { console.warn('[sync] background refresh failed', e); return; }
    setState({ loading: false, error: e });
  }, []);
  const retry = useCallback(() => { setState({ loading: true, error: null }); setAttempt(a => a + 1); }, []);
  return { ...state, done, fail, retry, attempt };
}

/**
 * Hides the skeleton for the first `delay` ms (space is still reserved, so the
 * layout does not jump). Fast responses therefore never flash a skeleton.
 */
export function Delayed({ children, delay = 180 }: { children: React.ReactNode; delay?: number }) {
  const [show, setShow] = useState(delay <= 0);
  useEffect(() => { const t = setTimeout(() => setShow(true), delay); return () => clearTimeout(t); }, [delay]);
  return <div className={show ? undefined : 'sk-wait'}>{children}</div>;
}

export function describeLoadError(e: unknown): { title: string; detail: string } {
  const code = String((e as any)?.code ?? (e as any)?.response?.status ?? '');
  const msg = String((e as any)?.message ?? '');
  if (/permission|denied|403/i.test(code + ' ' + msg))
    return { title: 'Access denied', detail: 'Your account is not permitted to view this data. Contact the administrator if this is unexpected.' };
  if (/unavailable|network|offline|deadline|failed to fetch|timeout/i.test(code + ' ' + msg) || (typeof navigator !== 'undefined' && !navigator.onLine))
    return { title: 'Cannot reach Firebase', detail: 'Check the internet connection, then try again.' };
  return { title: 'Could not load data', detail: msg || 'An unexpected error occurred.' };
}

export function LoadError({ error, onRetry, tone = 'light' }: { error: unknown; onRetry?: () => void; tone?: Tone }) {
  const { title, detail } = describeLoadError(error);
  const dark = tone === 'dark';
  return <div role="alert" style={{
    border: `1.5px solid ${dark ? 'rgba(248,113,113,.5)' : '#fecaca'}`, background: dark ? 'rgba(127,29,29,.35)' : '#fef2f2',
    color: dark ? '#fecaca' : '#991b1b', borderRadius: 12, padding: '18px 20px', display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap',
  }}>
    <span style={{ fontSize: 22 }}>⚠</span>
    <div style={{ flex: 1, minWidth: 200 }}>
      <div style={{ fontWeight: 800, fontSize: 15 }}>{title}</div>
      <div style={{ fontSize: 13, marginTop: 4, opacity: .9 }}>{detail}</div>
    </div>
    {onRetry && <button onClick={onRetry} style={{
      background: dark ? '#fecaca' : '#991b1b', color: dark ? '#7f1d1d' : '#fff', border: 'none', borderRadius: 8,
      padding: '8px 16px', fontWeight: 700, cursor: 'pointer',
    }}>Try again</button>}
  </div>;
}
