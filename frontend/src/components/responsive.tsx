/**
 * Responsive layer shared by every dashboard shell.
 *
 *  Desktop  (>= 1024px): full sidebar (unchanged look).
 *  Tablet   (768-1023):  sidebar starts collapsed to icons; can be expanded.
 *  Mobile   (<  768px):  sidebar becomes an off-canvas drawer opened from a
 *                        compact top bar (hamburger); it closes on navigation.
 *
 * The dashboards are styled with inline styles, so the global rules below
 * (scoped to [data-shell]) adapt the common inline grid / table patterns on
 * small screens instead of rewriting every view.
 */
import React, { useEffect, useState } from 'react';

export const BP = { mobile: 768, desktop: 1024 } as const;

export function useViewport() {
  const get = () => (typeof window === 'undefined' ? 1280 : window.innerWidth);
  const [w, setW] = useState(get);
  useEffect(() => {
    const on = () => setW(get());
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => { window.removeEventListener('resize', on); window.removeEventListener('orientationchange', on); };
  }, []);
  return { w, isMobile: w < BP.mobile, isTablet: w >= BP.mobile && w < BP.desktop };
}

/** Extra style for the <aside>: turns it into a drawer on phones. */
export function drawerStyle(mobile: boolean, open: boolean, width = 264): React.CSSProperties {
  if (!mobile) return {};
  return {
    position: 'fixed', left: 0, top: 0, bottom: 0, height: '100dvh', width,
    transform: open ? 'translateX(0)' : 'translateX(-105%)',
    visibility: open ? 'visible' : 'hidden',
    transition: 'transform .22s ease, visibility .22s', zIndex: 3000,
    boxShadow: open ? '0 0 40px rgba(0,0,0,.35)' : 'none',
  };
}

export function DrawerBackdrop({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [onClose]);
  return <div onClick={onClose} aria-hidden="true"
              style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 2990 }} />;
}

/** Compact sticky top bar for phones. */
export function MobileTopBar({ title, subtitle, onMenu, accent = '#14532d', right }:
  { title: string; subtitle?: string; onMenu: () => void; accent?: string; right?: React.ReactNode }) {
  return (
    <div className="m-topbar" style={{
      position: 'sticky', top: 0, zIndex: 500, display: 'flex', alignItems: 'center', gap: 10,
      background: '#fff', borderBottom: '1px solid #e5e7eb', padding: '8px 12px', minHeight: 56,
    }}>
      <button onClick={onMenu} aria-label="Open navigation menu" style={{
        width: 44, height: 44, flexShrink: 0, border: '1px solid #e5e7eb', borderRadius: 10, background: '#fff',
        display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: accent,
      }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: '#16a34a', letterSpacing: .4, textTransform: 'uppercase' }}>IUIU Smart Parking</div>
        <div style={{ fontSize: 16, fontWeight: 800, color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</div>
        {subtitle && <div style={{ fontSize: 11, color: '#6b7280', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{subtitle}</div>}
      </div>
      {right}
    </div>
  );
}

// ── global responsive CSS ───────────────────────────────────────────────────
const CSS = `
html, body { max-width: 100%; }
:focus-visible { outline: 3px solid #16a34a; outline-offset: 2px; }
[data-shell] img, [data-shell] video, [data-shell] canvas { max-width: 100%; }
[data-shell] select, [data-shell] input, [data-shell] textarea { max-width: 100%; }

@media (max-width: 1023px) {
  /* two-column content splits stack on tablets and phones */
  [data-shell] main [style*="grid-template-columns: 1fr 1fr;"],
  [data-shell] main [style*="grid-template-columns: 2fr 1fr"],
  [data-shell] main [style*="grid-template-columns: 1fr 2fr"],
  [data-shell] main [style*="grid-template-columns: 3fr 2fr"],
  [data-shell] main [style*="grid-template-columns: 1.4fr 1fr"],
  [data-shell] main [style*="grid-template-columns: 1fr 380px"],
  [data-shell] main [style*="grid-template-columns: 1fr 360px"],
  [data-shell] main [style*="grid-template-columns: 1fr 340px"] { grid-template-columns: minmax(0, 1fr) !important; }
}

@media (max-width: 767px) {
  [data-shell] { max-width: 100vw; }
  /* metric cards: two compact columns, one on very narrow screens */
  [data-shell] main [style*="repeat(4, 1fr)"],
  [data-shell] main [style*="repeat(3, 1fr)"],
  [data-shell] main [style*="repeat(auto-fill, minmax(160px, 1fr))"],
  [data-shell] main [style*="repeat(auto-fill, minmax(150px, 1fr))"],
  [data-shell] main [style*="repeat(auto-fill, minmax(180px, 1fr))"],
  [data-shell] main [style*="repeat(auto-fit, minmax(160px, 1fr))"],
  [data-shell] main [style*="repeat(auto-fit, minmax(180px, 1fr))"] { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 10px !important; }
  [data-shell] main [style*="grid-template-columns: 1fr 1fr 1fr"] { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
  [data-shell] .stat-card { padding: 12px !important; }
  [data-shell] .stat-card .stat-value { font-size: 20px !important; }
  /* tables: contained horizontal scroll, never the whole page */
  [data-shell] main table { display: block; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  [data-shell] main th, [data-shell] main td { white-space: nowrap; }
  /* touch-friendly controls; 16px inputs stop mobile browsers zooming */
  [data-shell] main input:not([type=checkbox]):not([type=radio]), [data-shell] main select, [data-shell] main textarea { font-size: 16px !important; min-height: 44px; }
  [data-shell] main button { min-height: 40px; }
  [data-shell] main h1 { font-size: 18px !important; }
  [data-shell] main h2 { font-size: 18px !important; }
  [data-shell] .hide-mobile { display: none !important; }
  /* dialogs fit the screen */
  [data-shell] [style*="position: fixed"][style*="inset: 0"] > div { max-width: calc(100vw - 16px) !important; max-height: calc(100dvh - 16px) !important; }
}
@media (max-width: 359px) {
  [data-shell] main [style*="repeat(2, minmax(0, 1fr))"] { grid-template-columns: minmax(0, 1fr) !important; }
}
@media (prefers-reduced-motion: reduce) {
  [data-shell] *, [data-shell] *::before, [data-shell] *::after { transition-duration: .01ms !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; }
}
`;
if (typeof document !== 'undefined' && !document.getElementById('rsp-css')) {
  const el = document.createElement('style'); el.id = 'rsp-css'; el.textContent = CSS; document.head.appendChild(el);
}
