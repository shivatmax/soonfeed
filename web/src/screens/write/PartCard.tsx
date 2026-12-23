/** One post of a thread, a body, a comment or a reply. */
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { type ClipboardEvent, type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { Finding, Platform } from "@/lib/types";
import { X_LIMIT, xCount, xFits } from "@/lib/xcount";
import { Button, Icon, Menu, useToast } from "@/ui";
import { MediaList } from "./Media";
import { canMerge, canMove, type DPart, hasBold, smartSplit } from "./ops";

export const limitFor = (platform: Platform, role: DPart["role"]) => (platform === "x" ? X_LIMIT : role === "body" ? 3000 : 1250);
export const countFor = (platform: Platform, text: string) => (platform === "x" ? xCount(text) : text.length);
export function partName(parts: DPart[], i: number, platform: Platform): string {
  const p = parts[i]!;
  if (platform === "x") return p.delay_min ? `Reply ${i + 1}` : `Post ${i + 1}`;
  if (p.role === "body") return "Post";
  if (p.role === "first_comment") return "First comment";
  return `Reply ${parts.slice(0, i + 1).filter((x) => x.role === "reply").length}`;
}

export interface PartHandlers {
  text: (k: string, text: string, caret: number) => void;
  split: (i: number, pos: number) => void;
  merge: (i: number) => void;
  add: (i: number) => void;
  remove: (i: number) => void;
  move: (from: number, to: number) => void;
  thread: (i: number) => void;
  bold: (k: string, start: number, end: number) => void;
  delay: (k: string, min: number) => void;
  media: (k: string, m: DPart["media"], key?: string) => void;
  removeMedia: (k: string, i: number) => void;
  files: (k: string, files: File[]) => void;
  pick: (k: string, cover?: number) => void;
  frame: (k: string, i: number, f: File) => void;
}

function Counter({ platform, role, text, name }: { platform: Platform; role: DPart["role"]; text: string; name: string }) {
  const limit = limitFor(platform, role), n = countFor(platform, text), left = limit - n;
  const near = platform === "x" ? 20 : 100;
  const [said, setSaid] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSaid(left < 0 ? `${name}: ${-left} over the limit` : left <= near ? `${name}: ${left} characters left` : ""), 700);
    return () => clearTimeout(t);
  }, [left, near, name]);
  return (
    <>
      <span className={`write-count ${left < 0 ? "over" : left <= near ? "near" : ""}`} title={`${n.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")}`}>
        <b className="num">{Math.abs(left).toLocaleString("en-US")}</b> {left < 0 ? "over" : "left"}
      </span>
      <span className="sr" aria-live="polite">{said}</span>
    </>
  );
}

const DRAG = "soonfeed-write-part";

export function PartCard({ parts, i, platform, readOnly, findings, on, onFinding, register }: {
  parts: DPart[]; i: number; platform: Platform; readOnly: boolean; findings: Finding[]; on: PartHandlers;
  onFinding: (f: Finding, i: number) => void; register: (k: string, el: HTMLTextAreaElement | null) => void;
}) {
  const p = parts[i]!, name = partName(parts, i, platform), limit = limitFor(platform, p.role);
  const card = useRef<HTMLLIElement>(null), handle = useRef<HTMLSpanElement>(null), area = useRef<HTMLTextAreaElement | null>(null);
  const [over, setOver] = useState(false), [pasted, setPasted] = useState(false), [hours, setHours] = useState(p.delay_min > 0 && p.delay_min % 60 === 0);
  const movable = !readOnly && parts.length > 1 && (platform === "x" || p.role === "reply");
  const fits = platform === "x" ? xFits(p.text, limit) : Math.min(p.text.length, limit);
  const toast = useToast();
  const marked = /^[ \t]*---[ \t]*$/m.test(p.text);
  const chunks = platform === "x" && !readOnly && (marked || (pasted && xCount(p.text) > limit)) ? smartSplit(p.text).length : 0;
  const bold = () => {
    const t = area.current;
    if (t && t.selectionStart < t.selectionEnd) on.bold(p.k, t.selectionStart, t.selectionEnd);
    else toast.say("Select some words first, then choose Bold.");
  };

  const live = useRef({ parts, i, on });
  live.current = { parts, i, on };
  useEffect(() => {
    const el = card.current, h = handle.current;
    if (!movable || !el) return;
    const stops = [dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === DRAG && canMove(live.current.parts, source.data.i as number, live.current.i, platform),
      onDragEnter: () => setOver(true), onDragLeave: () => setOver(false),
      onDrop: ({ source }) => { setOver(false); live.current.on.move(source.data.i as number, live.current.i); },
    })];
    if (h) stops.push(draggable({ element: el, dragHandle: h, getInitialData: () => ({ type: DRAG, i: live.current.i }) }));
    return () => stops.forEach((s) => s());
  }, [movable, platform]);

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const t = e.currentTarget;
    if (readOnly || e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey) { e.preventDefault(); on.add(i); }
    else if (e.key === "Backspace" && t.selectionStart === 0 && t.selectionEnd === 0 && canMerge(parts, i, platform)) { e.preventDefault(); on.merge(i); }
  };
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files];
    if (readOnly) return;
    if (files.length && !e.clipboardData.getData("text/plain")) { e.preventDefault(); on.files(p.k, files); }
    else setPasted(true);
  };
  const hasFiles = (e: DragEvent) => !readOnly && [...e.dataTransfer.types].includes("Files");
  const unit = hours ? 60 : 1;

  return (
    <li ref={card} className={`write-part ${over ? "over" : ""}`}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(false); on.files(p.k, [...e.dataTransfer.files]); } }}>
      <div className="write-part-head">
        {movable && <span ref={handle} className="write-handle" title="Drag to move" aria-hidden="true"><Icon name="drag" size={18} /></span>}
        <h3 id={`write-h-${p.k}`}>{name}</h3>
        <Counter platform={platform} role={p.role} text={p.text} name={name} />
        {!readOnly && (
          <Menu label={`Actions for ${name}`} trigger={<Icon name="more" size={18} />}>
            {platform === "x" && <button type="button" role="menuitem" onClick={() => on.split(i, area.current?.selectionStart ?? p.text.length)}>Split at the cursor</button>}
            {canMerge(parts, i, platform) && <button type="button" role="menuitem" onClick={() => on.merge(i)}>Merge with the one above</button>}
            {canMove(parts, i, i - 1, platform) && <button type="button" role="menuitem" onClick={() => on.move(i, i - 1)}>Move up</button>}
            {canMove(parts, i, i + 1, platform) && <button type="button" role="menuitem" onClick={() => on.move(i, i + 1)}>Move down</button>}
            <button type="button" role="menuitem" onClick={bold}>Bold</button>
            <button type="button" role="menuitem" onClick={() => on.pick(p.k)}>Add media</button>
            {parts.length > 1 && (platform === "x" || p.role !== "body") && <button type="button" role="menuitem" className="danger" onClick={() => on.remove(i)}>Remove {name.toLowerCase()}</button>}
          </Menu>
        )}
      </div>
      <div className="write-grow">
        <div className="write-mirror" aria-hidden="true">{p.text.slice(0, fits)}{fits < p.text.length && <mark>{p.text.slice(fits)}</mark>}{"​"}</div>
        <textarea ref={(el) => { area.current = el; register(p.k, el); }} rows={1} value={p.text} readOnly={readOnly} aria-labelledby={`write-h-${p.k}`}
          aria-invalid={countFor(platform, p.text) > limit} placeholder={p.role === "body" ? "What do you want to say?" : p.role === "first_comment" ? "A link or more detail" : "Keep going"}
          onChange={(e) => on.text(p.k, e.target.value, e.target.selectionStart)} onKeyDown={key} onPaste={paste} />
      </div>
      <span className={`write-meter ${countFor(platform, p.text) > limit ? "over" : ""}`} aria-hidden="true"><i style={{ width: `${Math.min(100, (countFor(platform, p.text) / limit) * 100)}%` }} /></span>
      {chunks > 1 && (
        <div className="write-offer" role="status"><span>{marked ? "A line with --- starts a new post." : "This is longer than one post."}</span>
          <Button look="quiet" onClick={() => { setPasted(false); on.thread(i); }}>Split into {chunks} posts</Button>
          {!marked && <Button look="plain" onClick={() => setPasted(false)}>Keep as one</Button>}
        </div>
      )}
      {!readOnly && hasBold(p.text) && <p className="small muted">Bold letters are look-alikes. Screen readers may skip them, search may miss them, and on X each counts as two.</p>}
      {p.role === "reply" && (
        <div className="write-row write-delay">
          <label>Later by <input className="input" type="number" min={0} max={43200 / unit} step="any" inputMode="numeric" readOnly={readOnly} aria-label={`${name} later by`}
            value={p.delay_min ? p.delay_min / unit : ""} placeholder="0" onChange={(e) => on.delay(p.k, Math.min(43200, Math.max(0, Math.round(Number(e.target.value) * unit) || 0)))} /></label>
          <select className="input" aria-label={`${name} delay unit`} value={hours ? "h" : "m"} disabled={readOnly} onChange={(e) => setHours(e.target.value === "h")}>
            <option value="m">minutes</option><option value="h">hours</option>
          </select>
          <span className="small muted">{p.delay_min ? "Goes out after the one above." : "Goes with the one above."}</span>
        </div>
      )}
      <MediaList media={p.media} label={name} readOnly={readOnly} onChange={(m, k) => on.media(p.k, m, k)} onRemove={(j) => on.removeMedia(p.k, j)} onCover={(j) => on.pick(p.k, j)} onFrame={(j, f) => on.frame(p.k, j, f)} />
      {!readOnly && (
        <div className="write-row">
          <Button look="plain" onClick={() => on.pick(p.k)}><Icon name="image" size={18} />Add media</Button>
          {platform === "x" && <Button look="plain" onClick={() => on.add(i)}><Icon name="plus" size={18} />Add post below</Button>}
        </div>
      )}
      <Findings list={findings} onPick={(f) => onFinding(f, i)} label={`Checks for ${name}`} />
    </li>
  );
}

export function Findings({ list, onPick, label }: { list: Finding[]; onPick: (f: Finding) => void; label: string }) {
  if (!list.length) return null;
  return (
    <ul className="write-checks" aria-label={label}>
      {[...list].sort((a, b) => Number(a.severity !== "hard") - Number(b.severity !== "hard")).map((f, j) => (
        <li key={j} className={f.severity}>
          <button type="button" onClick={() => onPick(f)}>
            <b>{f.severity === "hard" ? "Fix" : "Check"}</b> <span>{f.message}{f.quote && <> <q>{f.quote}</q></>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
