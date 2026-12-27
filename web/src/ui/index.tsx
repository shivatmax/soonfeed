/** The app's small set of shared controls. Prefer these over new ones; platform previews never use them. */
import { type ButtonHTMLAttributes, createContext, type CSSProperties, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { hourOf, partOf } from "@/lib/dayparts";
import { STATE_WORD, SITE } from "@/lib/states";
import { fmtDayMonth, fmtWeekday } from "@/lib/time";
import type { Platform, State } from "@/lib/types";
import "./ui.css";

/** main: the one next step on a screen. soft: the usual button. quiet: outlined. plain: words only. */
export function Button({ look = "main", className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "main" | "soft" | "quiet" | "plain" | "danger" }) {
  return <button type="button" {...p} className={`btn ${look} ${className}`} />;
}
export function IconButton({ label, look = "plain", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; look?: "plain" | "quiet" }) {
  return <button type="button" title={label} aria-label={label} {...p} className={`btn icon ${look} ${p.className ?? ""}`} />;
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value}><input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>
      ))}
    </div>
  );
}

const STATE_ICON: Record<State, IconName> = { idea: "ideas", draft: "edit", needs: "you", approved: "check", planned: "clock", handed_over: "hand", posted: "check", missed: "bang", skipped: "minus" };
export const StateBadge = ({ state }: { state: State }) => <span className={`badge ${state}`}><Icon name={STATE_ICON[state]} size={15} />{STATE_WORD[state]}</span>;

export function PlatformMark({ platform, size = 20 }: { platform: Platform; size?: number }) {
  const li = platform === "linkedin";
  return (
    <svg className={`mark ${platform}`} role="img" aria-label={SITE[platform]} width={size} height={size} viewBox="0 0 20 20">
      <rect width="20" height="20" rx="4" fill={li ? "#0A66C2" : "#0F1419"} />
      {li ? <path fill="#fff" d="M5 8h2v7H5zM6 4.6a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zM8.6 8h1.9v1c.4-.7 1.2-1.2 2.3-1.2 1.9 0 2.6 1.2 2.6 3.1V15h-2v-3.6c0-1-.3-1.7-1.2-1.7s-1.6.7-1.6 1.8V15h-2z" />
        : <path stroke="#fff" strokeWidth="1.7" d="M5.2 5l9.6 10M14.6 5l-9.2 10" />}
    </svg>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <span className="small muted">{hint}</span>}{error && <span className="error" role="alert">{error}</span>}</label>;
}

/** A button with a list of actions. Arrow keys move, Esc closes and gives focus back. */
export function Menu({ label, trigger, children, align = "end", className = "btn icon plain" }: { label: string; trigger: ReactNode; children: ReactNode; align?: "start" | "end"; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("[role=menu] :is(button,a):not(:disabled)")?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div className="menu-wrap" ref={box} onKeyDown={(e) => {
      if (!open) return;
      if (e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); }
      if (e.key === "Tab") setOpen(false);
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) {
        e.preventDefault();
        const items = [...(box.current?.querySelectorAll<HTMLElement>("[role=menu] :is(button,a):not(:disabled)") ?? [])];
        items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
      }
    }}>
      <button ref={btn} type="button" className={className} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{trigger}</button>
      {open && <div className={`menu ${align}`} role="menu" aria-label={label} onClick={(e) => { e.stopPropagation(); if ((e.target as HTMLElement).closest("button,a")) { setOpen(false); btn.current?.focus(); } }}>{children}</div>}
    </div>
  );
}

/** A real <dialog>: focus stays inside, Esc closes. Comes up from the bottom on a phone. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => {
    const d = ref.current, from = document.activeElement as HTMLElement | null;
    if (d && !d.open) d.showModal?.();
    return () => { d?.close?.(); setTimeout(() => { if (from?.isConnected && (!document.activeElement || document.activeElement === document.body)) from.focus(); }); }; // back to the button that opened it
  }, []);
  return (
    <dialog ref={ref} className={`sheet ${wide ? "wide" : ""}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <header><h2 id={id}>{title}</h2><IconButton label="Close" onClick={onClose}><Icon name="close" /></IconButton></header>
      <div className="content">{children}</div>
    </dialog>
  );
}

/** The day a post goes out, as a page of a tear-off calendar. Decoration: the words beside it say the same. */
export function Leaf({ date, time, icon = "clock" }: { date: string | null | undefined; time?: string | null; /** What an undated one shows. */ icon?: IconName }) {
  if (!date) return <span className="leaf none" aria-hidden="true"><Icon name={icon} size={20} /></span>;
  const [day, month] = fmtDayMonth(date).split(" ");
  return <span className="leaf" aria-hidden="true" style={time ? { "--hue": `var(--part-${partOf(hourOf(time)).id})` } as CSSProperties : undefined}><b>{fmtWeekday(date)}</b><strong>{day}</strong><small>{month}</small></span>;
}

/** The app's own hills, small, for places with nothing in them yet. */
const EmptyArt = () => (
  <svg className="empty-art" viewBox="0 0 180 112" aria-hidden="true">
    <circle className="o" cx="128" cy="44" r="17" /><path className="a" d="M0 96C38 62 78 58 112 74s50 8 68-6v44H0z" />
    <path className="c" d="M42 92l7-20 7 20zM54 96l9-27 9 27zM146 96l6-18 6 18z" /><path className="b" d="M0 108c44-22 92-22 128-10 22 7 40 4 52-4v18H0z" />
  </svg>
);
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}<EmptyArt /></div>;
export const Failed = ({ what, error, retry }: { what: string; error: unknown; retry?: () => void }) => (
  <div className="empty" role="alert"><h3>{what} didn't load</h3><p>{error instanceof Error ? error.message : "Something went wrong."}</p>{retry && <Button look="quiet" onClick={retry}>Try again</Button>}</div>
);
export const Loading = ({ rows = 3 }: { rows?: number }) => <div role="status" aria-label="Loading" style={{ display: "grid", gap: 12 }}>{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}</div>;

const ICONS = {
  phone: "M7 3h10v18H7zM11 18h2", desktop: "M3 5h18v11H3zM8 20h8M12 16v4",
  then: "M5 4h14v8H5zM5 16h14M5 20h9", menu: "M4 7h16M4 12h16M4 17h16", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.500 2",
  hand: "M4 12h15M13 6l6 6-6 6", bang: "M12 5v9M12 18.500v.1", you: "M7 8.500a5 5 0 1 1 7.500 4.300c-1.700 1-2.500 1.700-2.500 3.200M12 21v.2", minus: "M5 12h14", move: "M4 6h16v14H4zM8 13h8M13 10l3 3-3 3M8 3v4M16 3v4",
  sun: "M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400", moon: "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z",
  close: "M6 6l12 12M18 6L6 18", more: "M5 12h.01M12 12h.01M19 12h.01", plus: "M12 5v14M5 12h14", back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7", down: "M6 9l6 6 6-6", check: "M5 12.5l4.5 4.5L19 7.5",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4", image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01", video: "M4 6h11v12H4zM15 10l5-3v10l-5-3", copy: "M9 9h10v11H9zM5 15V4h10", link: "M10 14l4-4M8.5 11.5L6 14a3.5 3.5 0 0 0 5 5l2.500-2.500M15.500 12.500L18 10a3.500 3.500 0 0 0-5-5l-2.500 2.500",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", today: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", ideas: "M9 18h6M10 21h4M8.500 14.500a6 6 0 1 1 7 0c-.8.6-1 1.200-1 2h-5c0-.8-.2-1.400-1-2z",
  drafts: "M8 7V4h12v13h-4M4 7h12v13H4zM8 12h4M8 16h4", play: "M8 5.500v13l11-6.500z",
  campaigns: "M5 6h.01M5 12h.01M5 18h.01M9 6h10M9 12h10M9 18h6", library: "M4 5h7v7H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 14h7v5H4z", settings: "M5 7h9M18 7h1M5 17h1M10 17h9M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", bell: "M6 16V11a6 6 0 1 1 12 0v5l1.500 2h-15zM10 20.500h4", undo: "M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2", trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13", edit: "M5 19l1-4L16 5l3 3L9 18z", eye: "M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z", drag: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01", star: "M12 4l2.400 5 5.600.7-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9z",
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" || name === "drag" ? 3 : size < 17 ? 2.8 : 2.1} strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>;

/* ---- short messages, with Undo */
type Toast = { id: number; text: string; bad?: boolean; action?: { label: string; run: () => unknown } };
const ToastContext = createContext<{ say: (text: string, action?: Toast["action"]) => void; fail: (e: unknown) => void } | null>(null);
export function useToast() { const t = useContext(ToastContext); if (!t) throw new Error("useToast needs <Toasts>"); return t; }
export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const n = useRef(0);
  const drop = useCallback((id: number) => setList((l) => l.filter((t) => t.id !== id)), []);
  const add = useCallback((t: Omit<Toast, "id">) => {
    const id = ++n.current;
    setList((l) => [...l.slice(-2), { ...t, id }]);
    if (!t.bad) setTimeout(() => drop(id), t.action ? 9000 : 4000); // errors stay until closed
  }, [drop]);
  const value = useMemo(() => ({ say: (text: string, action?: Toast["action"]) => add({ text, action }), fail: (e: unknown) => add({ text: e instanceof Error ? e.message : "That didn't work.", bad: true }) }), [add]);
  return (
    <ToastContext.Provider value={value}>{children}
      <div className="toasts" role="status">{list.map((t) => (
        <div key={t.id} className={`toast ${t.bad ? "bad" : ""}`}><span>{t.text}</span>
          {t.action && <button type="button" onClick={async () => { drop(t.id); try { await t.action?.run(); } catch (e) { value.fail(e); } }}>{t.action.label}</button>}
          {(t.bad || !t.action) && <button type="button" aria-label="Close" onClick={() => drop(t.id)}><Icon name="close" size={18} /></button>}
        </div>))}</div>
    </ToastContext.Provider>
  );
}

/** Copies text, falling back for browsers that refuse. Returns whether it worked. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
