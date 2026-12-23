/** How the feeds are shown: drafts, size, colours, zones. One button, so the row above the feeds stays short. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useMedia } from "@/lib/media";
import { fmtDay, localDate, localTime, modernZone, myZone, zoneCity } from "@/lib/time";
import { Button, Icon, Segmented } from "@/ui";
import { type Device, setDrafts, setView, useDrafts, useView } from "./live";

const ZONE_KEY = "soonfeed.then.zone";
const readZone = () => { try { return localStorage.getItem(ZONE_KEY) || "America/New_York"; } catch { return "America/New_York"; } };
const zones = (): string[] => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone").map(modernZone) ?? ["America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo"];
const say = (ms: number, tz: string) => `${fmtDay(localDate(ms, tz))}, ${localTime(ms, tz)}`;

/** The size feeds are drawn at: what was picked, else what fits this screen. */
export function useDevice(): Device {
  const narrow = useMedia("(max-width: 1279px)"), { device } = useView();
  return device ?? (narrow ? "phone" : "desktop");
}

export function Drafts() {
  return <label className="then-check"><input type="checkbox" checked={useDrafts()} onChange={(e) => setDrafts(e.target.checked)} /> Include drafts</label>;
}

/** `children` are the controls that belong to the time bar itself. */
export function Options({ at, tz, phone, children }: { at: number; tz: string; phone: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), id = useId();
  const { look } = useView(), device = useDevice(), reader = myZone(), [zone, setZone] = useState(readZone);
  useEffect(() => {
    if (!open) return;
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); button.current?.focus(); } }; // Esc closes this first, not the screen
    window.addEventListener("pointerdown", out, true);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("pointerdown", out, true); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return (
    <div ref={box} className="then-options">
      <button ref={button} type="button" className={`btn quiet ${phone ? "icon" : ""}`} aria-expanded={open} aria-controls={id} aria-label={phone ? "Options" : undefined} onClick={() => setOpen(!open)}><Icon name="settings" size={20} />{!phone && "Options"}</button>
      {open && (
        <div id={id} className="then-panel" role="group" aria-label="Options">
          {phone && <Drafts />}
          {!phone && <div className="then-row"><span>Size</span><Segmented label="Preview size" value={device} onChange={(d) => setView({ device: d })} options={[{ value: "desktop", label: "Desktop" }, { value: "phone", label: "Phone" }]} /></div>}
          <div className="then-row"><span>Colours</span><Segmented label="Preview colours" value={look} onChange={(l) => setView({ look: l })} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></div>
          {children}
          <div className="then-zones">
            <p><b>Times are in {zoneCity(tz)}.</b>{say(at, reader) !== say(at, tz) && <> For you it is {say(at, reader)} ({zoneCity(reader)}).</>}</p>
            <label>Also in <select className="input" value={zone} onChange={(e) => { setZone(e.target.value); try { localStorage.setItem(ZONE_KEY, e.target.value); } catch { /* private window: keep it for now */ } }}>
              {[...new Set([zone, "America/New_York", ...zones()])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
            </select></label>
            <b>{say(at, zone)}</b>
          </div>
          {phone && <Button look="soft" onClick={() => setOpen(false)}>Done</Button>}
        </div>
      )}
    </div>
  );
}
