import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { localDate, zoneCity } from "@/lib/time";
import type { Post } from "@/lib/types";
import { Button } from "@/ui";
import { type Ctx, type Plan, planAt } from "./dropRules";

/** A small "which day, what time" box, by the pointer or the menu button. A sheet at the bottom on a phone. */
export function MovePopover({ post, day, time, at, ctx, copy, onDone, onClose }: {
  post: Post; day: string; time: string; at: { x: number; y: number }; ctx: Ctx; copy?: boolean; onDone: (plan: Plan) => void; onClose: () => void;
}) {
  const [d, setD] = useState(day), [t, setT] = useState(time);
  const box = useRef<HTMLFormElement>(null), field = useRef<HTMLInputElement>(null);
  const plan = planAt(post, d, t, ctx, copy);
  useEffect(() => {
    field.current?.focus();
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  const left = Math.max(8, Math.min(at.x, window.innerWidth - 288)), top = Math.max(8, Math.min(at.y, window.innerHeight - 300));
  return createPortal(
    <form ref={box} className="chip-pop" role="dialog" aria-label={copy ? "Copy to" : "Move to"} style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
      onSubmit={(e) => { e.preventDefault(); if (plan.kind !== "no") onDone(plan); }}>
      <strong>{copy ? "Copy to" : "Move to"}</strong>
      <label><span>Day</span><input className="input" type="date" value={d} min={localDate(ctx.now, ctx.projectTz)} onChange={(e) => setD(e.target.value)} required /></label>
      <label><span>Time{post.tz !== ctx.projectTz && `, ${zoneCity(post.tz)}`}</span><input ref={field} className="input" type="time" value={t} onChange={(e) => setT(e.target.value)} required /></label>
      <p className="small chip-pop-say" role="status">{plan.kind === "no" ? plan.reason : "label" in plan ? plan.label : "No change"}</p>
      <div className="chip-pop-acts"><Button look="plain" onClick={onClose}>Cancel</Button><button type="submit" className="btn" disabled={plan.kind === "no"}>{copy ? "Copy" : "Move"}</button></div>
    </form>, document.body);
}
