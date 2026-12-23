/** How the feeds are shown: drafts, colours, zones. One button, so the row above the feeds stays short. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { projectPath } from "@/lib/api";
import { useSlug } from "@/lib/data";
import { fmtDay, localDate, localTime, modernZone, myZone, zoneCity } from "@/lib/time";
import { Button, Icon, Segmented, Sheet } from "@/ui";
import { setDrafts, setView, useDrafts } from "./live";
import { useLook } from "./size";

const ZONE_KEY = "soonfeed.then.zone";
const readZone = () => { try { return localStorage.getItem(ZONE_KEY) || "America/New_York"; } catch { return "America/New_York"; } };
const zones = (): string[] => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone").map(modernZone) ?? ["America/New_York", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo"];
const say = (ms: number, tz: string) => `${fmtDay(localDate(ms, tz))}, ${localTime(ms, tz)}`;

export function Drafts() {
  return <label className="then-check"><input type="checkbox" checked={useDrafts()} onChange={(e) => setDrafts(e.target.checked)} /> Include drafts</label>;
}

/** One file of the coming days to send to someone. It downloads; nothing is put online. */
function Share({ onClose }: { onClose: () => void }) {
  const slug = useSlug(), [days, setDays] = useState<"7" | "14" | "30">("14"), [drafts, setDraftsToo] = useState(false);
  return (
    <Sheet title="Save as a page to share" onClose={onClose}>
      <div className="then-share" onKeyDown={(e) => e.stopPropagation()}>
        <p>One file with both feeds as they will look. Send it to anyone. It has your words and pictures, not your notes or reasons.</p>
        <div className="then-row"><span>Days ahead</span><Segmented label="Days ahead" value={days} onChange={setDays} options={[{ value: "7", label: "7" }, { value: "14", label: "14" }, { value: "30", label: "30" }]} /></div>
        <label className="then-check"><input type="checkbox" checked={drafts} onChange={(e) => setDraftsToo(e.target.checked)} /> Also drafts you have not approved</label>
        <a className="btn main" href={`/api${projectPath(slug, `/share.html?days=${days}&drafts=${drafts}`)}`} download>Save the page</a>
      </div>
    </Sheet>
  );
}

/** `children` are the controls that belong to the time bar itself. */
export function Options({ at, tz, phone, children }: { at: number; tz: string; phone: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), id = useId();
  const look = useLook(), reader = myZone(), [zone, setZone] = useState(readZone), [sharing, setSharing] = useState(false);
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
          <div className="then-row"><span>Colours</span><Segmented label="Preview colours" value={look} onChange={(l) => setView({ look: l })} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></div>
          {children}
          <div className="then-zones">
            <p><b>Times are in {zoneCity(tz)}.</b>{say(at, reader) !== say(at, tz) && <> For you it is {say(at, reader)} ({zoneCity(reader)}).</>}</p>
            <label>Also in <select className="input" value={zone} onChange={(e) => { setZone(e.target.value); try { localStorage.setItem(ZONE_KEY, e.target.value); } catch { /* private window: keep it for now */ } }}>
              {[...new Set([zone, "America/New_York", ...zones()])].map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
            </select></label>
            <b>{say(at, zone)}</b>
          </div>
          <Button look="quiet" onClick={() => { button.current?.focus(); setOpen(false); setSharing(true); }}>Save as a page to share</Button>
          {phone && <Button look="soft" onClick={() => setOpen(false)}>Done</Button>}
        </div>
      )}
      {sharing && <Share onClose={() => setSharing(false)} />}
    </div>
  );
}
