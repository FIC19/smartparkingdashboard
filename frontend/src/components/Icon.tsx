/**
 * One icon system for the whole interface (Lucide, 2px stroke).
 *
 * The views keep their existing `icon: '🚗'` data; <UiIcon e="🚗"/> renders the
 * matching Lucide icon, so no business data or logic changes. Status dots
 * (🟢 🔴 🟠 ⚫ ⚪) become solid coloured dots so their meaning is preserved.
 */
import React from 'react';
import {
  LayoutDashboard, Car, SquareParking, Search, Users, UserCog, Banknote, Flame, ClipboardList,
  Router, Settings, MonitorPlay, Ticket, ReceiptText, ShieldCheck, Ban, DoorOpen, IdCard,
  CircleCheck, User, HardHat, Bike, Truck, Bus, Motorbike, Smartphone, Wallet, CalendarDays,
  TriangleAlert, LogOut, ChartColumn, TrendingUp, Clock, Siren, CircleHelp, Coins, Bell,
  ScrollText, Camera, Printer, ScanLine, Gauge, Wifi, LockOpen, ChartPie, NotebookPen, MessageSquare,
  Building2, X, Pencil, ChevronLeft, ChevronRight, type LucideIcon,
} from 'lucide-react';

const MAP: Record<string, LucideIcon> = {
  '📊': LayoutDashboard, '🏠': LayoutDashboard, '🚗': Car, '🚙': Car, '🅿': SquareParking,
  '🔍': Search, '👥': Users, '👷': UserCog, '👤': User, '💰': Coins, '💵': Banknote, '💳': Wallet,
  '🔥': Flame, '🚨': Siren, '📋': ClipboardList, '📡': Router, '⚙': Settings, '📺': MonitorPlay,
  '🎫': Ticket, '🧾': ReceiptText, '🛡': ShieldCheck, '🚫': Ban, '🚪': DoorOpen, '🪪': IdCard,
  '✅': CircleCheck, '🦺': HardHat, '🚲': Bike, '🚚': Truck, '🚐': Bus, '🚌': Bus, '🏍': Motorbike,
  '📱': Smartphone, '📅': CalendarDays, '🗓': CalendarDays, '⚠': TriangleAlert, '⬅': LogOut,
  '📈': TrendingUp, '📉': ChartColumn, '🕐': Clock, '⏱': Clock, '⏰': Clock, '❔': CircleHelp, '?': CircleHelp,
  '🔔': Bell, '📜': ScrollText, '📷': Camera, '📸': Camera, '🖨': Printer, '📟': ScanLine,
  '🔓': LockOpen, '🥧': ChartPie, '🚛': Truck, '📝': NotebookPen, '💬': MessageSquare, '🏢': Building2,
  '🎟': Ticket, '❓': CircleHelp, '✕': X, '✏': Pencil,
  '◀': ChevronLeft, '▶': ChevronRight,
  '🔧': Settings, '🛠': Settings, '📶': Wifi, '⏲': Gauge, '◆': Gauge,
};
const DOTS: Record<string, string> = {
  '🟢': '#16a34a', '🔴': '#dc2626', '🟠': '#ea580c', '🟡': '#ca8a04', '⚫': '#6b7280', '⚪': '#9ca3af', '🔵': '#2563eb',
};

const norm = (e: string) => e.replace(/\uFE0F/g, '').trim();

export function hasIcon(e?: string) { if (!e) return false; const k = norm(e); return !!MAP[k] || !!DOTS[k]; }

export function UiIcon({ e, size = 20, color, label, strokeWidth = 2, style }:
  { e?: string; size?: number | string; color?: string; label?: string; strokeWidth?: number; style?: React.CSSProperties }) {
  if (!e) return null;
  const k = norm(e);
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true as const };
  if (DOTS[k]) {
    const d = typeof size === 'number' ? Math.max(8, Math.round(size * 0.6)) : '0.6em';
    return <span {...a11y} style={{ display: 'inline-block', width: d, height: d, borderRadius: '50%', background: DOTS[k], flexShrink: 0, verticalAlign: 'middle', ...style }} />;
  }
  const I = MAP[k];
  if (!I) return <span {...a11y} style={style}>{e}</span>;
  return <I size={size} strokeWidth={strokeWidth} color={color ?? 'currentColor'} {...a11y}
            style={{ flexShrink: 0, verticalAlign: 'middle', ...style }} />;
}

const LEAD = /^\s*((?:\p{Extended_Pictographic}|\u{1F17F}|[⚠◆])\uFE0F?)\s*/u;

/** Split "📊 Dashboard" into an icon + text; plain strings pass through. */
export function splitIcon(text: string): [string | undefined, string] {
  const m = typeof text === 'string' ? text.match(LEAD) : null;
  return m && hasIcon(m[1]) ? [m[1], text.slice(m[0].length)] : [undefined, text];
}

export function IconText({ text, size = '1.1em', gap = 8, color }: { text: string; size?: number | string; gap?: number; color?: string }) {
  const [e, rest] = splitIcon(text);
  if (!e) return <>{text}</>;
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap }}><UiIcon e={e} size={size} color={color} />{rest}</span>;
}
