import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { hourColour } from "@/lib/sky";
import { SITE, STATE_WORD } from "@/lib/states";
import { fmtDay } from "@/lib/time";
import type { Post } from "@/lib/types";
import { Icon, PlatformMark } from "@/ui";
import { chipTime, PostChip } from "@/ui/PostChip";
import { type Ctx, type Plan, planDrop, postHour, type Target } from "./dropRules";

export const Drag = createContext<{ post: Post | null; over: string | null; copy: boolean; ctx: Ctx }>({ post: null, over: null, copy: false, ctx: { projectTz: "UTC", now: 0 } });

function useDraggable(post: Post) {
  const ref = useRef<HTMLElement>(null), [dragging, setDragging] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return draggable({
      element,
      canDrag: ({ input }) => !document.elementFromPoint(input.clientX, input.clientY)?.closest(".chip-more"),
      getInitialData: () => ({ type: "cal-post", id: post.id }),
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  }, [post.id]);
  return { ref, dragging };
}

export function Card({ post, hints, roomy }: { post: Post; hints?: string[]; roomy?: boolean }) {
  const { ref, dragging } = useDraggable(post);
  return (
    <li className={`cal-item ${dragging ? "cal-lifted" : ""}`}>
      <PostChip post={post} roomy={roomy} dragHandleRef={ref} />
      {hints?.map((h) => <p key={h} className="cal-hint"><Icon name="bang" size={14} />{h}</p>)}
    </li>
  );
}

/** The month's small bar: the colour of its hour, then the time and the first words. */
export function Mini({ post, tz, onOpen }: { post: Post; tz: string; onOpen: () => void }) {
  const { ref, dragging } = useDraggable(post);
  return (
    <li className={dragging ? "cal-lifted" : ""}>
      <article ref={ref} className={`chip-card chip-${post.state} cal-mini`} data-post={post.id}>
        <button type="button" className="chip-open" onClick={onOpen} aria-label={`${SITE[post.platform]}, ${chipTime(post, tz)}, ${post.title}, ${STATE_WORD[post.state]}`}>
          <span className="cal-bar" style={{ background: hourColour(postHour(post, tz)) }} />
          <PlatformMark platform={post.platform} size={14} /><time>{chipTime(post, tz)}</time>
          <span className="cal-mini-words">{post.title}</span>
        </button>
      </article>
    </li>
  );
}

const say = (plan: Plan, copy: boolean): string => {
  if (plan.kind === "no") return plan.reason;
  if (plan.kind === "noop") return "Stays here";
  if (plan.kind === "tray") return plan.copy ? "Copy to Unscheduled" : "Unschedule";
  if (plan.kind === "ask") return `${fmtDay(plan.day)}, then choose a time`;
  return `${copy ? "Copy to " : ""}${plan.label}`;
};

export const cellKey = (t: Target) => (t.kind === "tray" ? "tray" : `${t.day}/${t.part ?? ""}`);

/** A place a card can be dropped. While over it, it says what letting go would do. */
export function DropCell({ target, className, style, children }: { target: Target; className: string; style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), latest = useRef(target), drag = useContext(Drag);
  latest.current = target;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => source.data.type === "cal-post",
      getData: () => ({ target: latest.current }),
      getDropEffect: ({ input }) => (input.altKey ? "copy" : "move"),
    });
  }, []);
  const plan = drag.post && drag.over === cellKey(target) ? planDrop(drag.post, target, drag.ctx, drag.copy) : null;
  return (
    <div ref={ref} className={`${className} ${plan ? (plan.kind === "no" ? "cal-refuse" : "cal-over") : ""}`} data-drop={cellKey(target)} style={style}>
      {plan && <p className="cal-drop">{say(plan, drag.copy)}</p>}
      {children}
    </div>
  );
}
