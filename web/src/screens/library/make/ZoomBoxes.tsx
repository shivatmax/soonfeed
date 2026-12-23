import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fileUrl, projectPath } from "@/lib/api";
import { useAssets, useSlug } from "@/lib/data";
import { Button, IconButton, Icon } from "@/ui";
import type { Zoom } from "./api";

type Box = Zoom["box"];
const within = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const round = (box: Box) => box.map((v) => Math.round(v * 1000) / 1000) as Box;

/** Arrows move the box, Shift and arrows change its size. Parts of the picture, never past its edge. */
export function nudge([x, y, w, h]: Box, key: string, resize: boolean): Box | null {
  const by = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[key];
  if (!by) return null;
  const [dx, dy] = by as [number, number];
  if (resize) return round([x, y, within(w + dx, 0.05, 1 - x), within(h + dy, 0.05, 1 - y)]);
  return round([within(x + dx, 0, 1 - w), within(y + dy, 0, 1 - h), w, h]);
}

/** The box between two points of a drag. A plain tap moves the box there. */
export function dragged(from: [number, number], to: [number, number], old: Box): Box {
  const w = Math.abs(to[0] - from[0]), h = Math.abs(to[1] - from[1]);
  if (w < 0.03 || h < 0.03) return round([within(to[0] - old[2] / 2, 0, 1 - old[2]), within(to[1] - old[3] / 2, 0, 1 - old[3]), old[2], old[3]]);
  return round([Math.min(from[0], to[0]), Math.min(from[1], to[1]), w, h]);
}

/** Pick a moment of the clip, draw a box on that frame: the video zooms in there. */
export default function ZoomBoxes({ assetId, value, onChange }: { assetId: number; value: Zoom[]; onChange: (v: Zoom[]) => void }) {
  const slug = useSlug(), asset = useAssets("", "video").data?.find((a) => a.id === assetId);
  const video = useRef<HTMLVideoElement>(null), from = useRef<[number, number] | null>(null);
  const [at, setAt] = useState(0), [box, setBox] = useState<Box>([0.3, 0.3, 0.4, 0.4]), [click, setClick] = useState(true);
  const recorded = useQuery({ queryKey: ["moments", slug, assetId], queryFn: () => api<Zoom[]>(projectPath(slug, `/make/moments/${assetId}`)) }).data ?? [];
  if (!asset) return null;
  const point = (e: PointerEvent<HTMLDivElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [within((e.clientX - r.left) / r.width, 0, 1), within((e.clientY - r.top) / r.height, 0, 1)];
  };
  const seek = (s: number) => { setAt(s); if (video.current) video.current.currentTime = s; };
  const key = (e: KeyboardEvent) => {
    const next = nudge(box, e.key, e.shiftKey);
    if (next) { e.preventDefault(); setBox(next); }
  };
  return (
    <details className="make-details">
      <summary>Zoom to the action{value.length ? ` (${value.length})` : ""}</summary>
      <div className="make-zoom">
        {recorded.length > 0 && !value.length && <Button onClick={() => onChange(recorded)}>Use the {recorded.length} recorded moments</Button>}
        <div className="make-zoom-frame" onPointerDown={(e) => { from.current = point(e); e.currentTarget.setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => { if (from.current) { const p = point(e); if (Math.abs(p[0] - from.current[0]) >= 0.03) setBox(dragged(from.current, p, box)); } }}
          onPointerUp={(e) => { if (from.current) setBox(dragged(from.current, point(e), box)); from.current = null; }}
          onPointerCancel={() => { from.current = null; }}>
          <video ref={video} src={fileUrl(slug, asset)} muted playsInline preload="metadata" aria-hidden="true" />
          <div className="make-zoom-box" tabIndex={0} role="group" aria-label="Zoom box. Arrows move it, Shift and arrows resize it." onKeyDown={key}
            style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` }} />
        </div>
        <label className="field"><span>Moment: {at.toFixed(1)} s</span>
          <input className="make-range" type="range" min="0" max={asset.duration_s ?? 60} step="0.1" value={at} onChange={(e) => seek(Number(e.target.value))} />
        </label>
        <label className="make-check"><input type="checkbox" checked={click} onChange={(e) => setClick(e.target.checked)} />Show a click there</label>
        <Button look="soft" onClick={() => onChange([...value.filter((z) => z.at !== at), { at, box, click }].sort((a, b) => a.at - b.at))}>Zoom here</Button>
        {value.length > 0 && (
          <ul aria-label="Zoom moments">
            {value.map((z) => (
              <li key={z.at} className="make-row">
                <button type="button" className="btn plain make-grow" onClick={() => { seek(z.at); setBox(z.box); setClick(z.click); }}>At {z.at.toFixed(1)} s{z.click ? ", with a click" : ""}</button>
                <IconButton label={`Remove the zoom at ${z.at.toFixed(1)} s`} onClick={() => onChange(value.filter((x) => x !== z))}><Icon name="trash" /></IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
