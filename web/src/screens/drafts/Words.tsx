import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWidth } from "@/lib/width";

/** The first lines of some words, with the rest one press away. Words that fit are shown as written. Shortened ones leave out empty lines, so
    those take no room. */
export function Words({ text, lines, name }: { text: string; lines: number; /** What the words are of, for the button. */ name: string }) {
  const [open, setOpen] = useState(false), [box, width] = useWidth(0), el = useRef<HTMLParagraphElement>(null);
  const key = `${width}/${lines}/${text}`, [seen, setSeen] = useState<{ key: string; cut: boolean } | null>(null);
  const known = seen?.key === key, cut = !known || seen.cut; // until measured they are drawn short
  useLayoutEffect(() => {
    const p = el.current;
    if (p && !open && !known) setSeen({ key, cut: p.scrollHeight > p.clientHeight + 1 });
  }, [key, known, open]);
  useEffect(() => {
    let here = true;
    void document.fonts?.ready.then(() => { if (here) setSeen(null); }); // the words reflow when the typeface arrives
    return () => { here = false; };
  }, []);
  if (!text.trim()) return <p className="muted">Nothing written yet.</p>;
  const short = cut && !open;
  return (
    <div ref={box} className="drafts-words">
      <p ref={el} dir="auto" className={short ? "drafts-clamp" : ""} style={{ WebkitLineClamp: short ? lines : undefined }}>{short ? text.trim().replace(/\n\s*\n/g, "\n") : text.trim()}</p>
      {(cut || open) && <button type="button" className="drafts-more" aria-expanded={open} aria-label={`${open ? "Show less" : "Show all"} of ${name}`} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</button>}
    </div>
  );
}
