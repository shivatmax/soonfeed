/** Draw a box on a picture: drag with a pointer, or arrow keys to move and Shift with arrows to resize. */
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { Button } from "@/ui";
import type { Part } from "./api";
import "./box.css";

const round = (n: number) => Math.round(n * 1000) / 1000;
const fit = ([x, y, w, h]: Part): Part => {
  const width = Math.min(1, Math.max(0.05, w)), height = Math.min(1, Math.max(0.05, h));
  return [round(Math.min(1 - width, Math.max(0, x))), round(Math.min(1 - height, Math.max(0, y))), round(width), round(height)];
};
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] };

export default function BoxPick({ label, src, value, onChange }: { label: string; src: string; value: Part | null; onChange: (v: Part | null) => void }) {
  const from = useRef<[number, number] | null>(null), [drawing, setDrawing] = useState<Part | null>(null);
  const at = (e: PointerEvent<HTMLDivElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / (r.width || 1))), Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1)))];
  };
  const between = ([ax, ay]: [number, number], [bx, by]: [number, number]): Part => [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)];
  const key = (e: KeyboardEvent) => {
    const step = ARROWS[e.key];
    if (!step) return;
    e.preventDefault();
    if (!value) return onChange([0.25, 0.25, 0.5, 0.5]);
    const [x, y, w, h] = value, [dx, dy] = step;
    onChange(fit(e.shiftKey ? [x, y, w + dx, h + dy] : [x + dx, y + dy, w, h]));
  };
  const box = drawing ?? value;
  return (
    <div className="box-pick">
      <span>{label}</span>
      <div className="box-stage" role="group" tabIndex={0} aria-label={`${label}. Arrow keys move the box, Shift and arrows resize it`} onKeyDown={key}
        onPointerDown={(e) => { from.current = at(e); e.currentTarget.setPointerCapture?.(e.pointerId); }}
        onPointerMove={(e) => { if (from.current) setDrawing(between(from.current, at(e))); }}
        onPointerUp={(e) => {
          if (!from.current) return;
          const [x, y, w, h] = between(from.current, at(e));
          from.current = null;
          setDrawing(null);
          if (w >= 0.05 && h >= 0.05) onChange(fit([x, y, w, h]));
        }}
        onPointerCancel={() => { from.current = null; setDrawing(null); }}>
        <img src={src} alt="" draggable={false} />
        {box && <i style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${box[2] * 100}%`, height: `${box[3] * 100}%` }} />}
      </div>
      {value && <Button look="plain" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)}>Clear</Button>}
    </div>
  );
}
