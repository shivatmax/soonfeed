import { type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api, ApiError, fileUrl, projectPath } from "@/lib/api";
import { useAssets, useSlug } from "@/lib/data";
import BoxPick from "./BoxPick";
import { LibHead } from "../head";
import { Button, Field, IconButton, Icon, Segmented } from "@/ui";
import { type CardForm, cardRequest, FIELDS, FRAMES, PICTURES, type Preview, type Size, SIZES, TEMPLATES, type Template, type Theme } from "./api";
import { AssetPick, JobState, LOOKS, Results, ShapeChecks, Tiles, useMade, useOptions, useWork } from "./shared";

/** A tiny drawing of each kind of card. */
const ART: Record<Template, string> = {
  quote: "M8 12h8v7l-4 5M22 12h8v7l-4 5M8 30h32", number: "M16 8l-3 22M28 8l-3 22M9 15h24M8 23h24M36 30h6",
  checklist: "M8 10l3 3 5-6M22 11h18M8 21l3 3 5-6M22 22h18M8 32l3 3 5-6M22 33h12", screenshot: "M8 7h32v30H8zM8 14h32M14 31l8-9 6 6 4-3 5 6",
  before_after: "M6 9h15v26H6zM27 9h15v26H27zM11 22h5M32 22h5M34.5 19.500v5", carousel: "M14 8h20v28H14zM8 13v18M40 13v18",
};
const art = (d: string) => <svg width="44" height="36" viewBox="0 0 48 44" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;

export default function Card({ form, setForm }: { form: CardForm; setForm: (f: CardForm) => void }) {
  const [theme, setTheme] = useState<Theme>("light"), [sizes, setSizes] = useState<Size[]>(["1x1", "4x5"]);
  const work = useWork("card"), made = useMade(work), options = useOptions(), id = useId();
  const make = form.template === "carousel" ? "carousel" : "card", off = work.busy || !sizes.length;
  const text = (k: string, v: string) => setForm({ ...form, text: { ...form.text, [k]: v } });
  return (
    <>
      <LibHead><Button type="submit" form={id} disabled={off}>Make {make}</Button></LibHead>
      <div className="make-split">
      <div className="make-side">
        <JobState work={work} />
        <Notes result={work.job?.status === "done" ? work.job.result : undefined} />
        <CardPreview card={cardRequest(form, theme, ["1x1"])} sizes={sizes} />
      </div>
      <form id={id} className="make-form make-panel" onSubmit={(e) => { e.preventDefault(); work.run(cardRequest(form, theme, sizes)); }}>
        <Tiles label="Kind of card" value={[form.template]} onChange={([t]) => setForm({ ...form, template: t! })} options={TEMPLATES.map((t) => ({ ...t, art: art(ART[t.value]), name: `${t.label} card` }))} />
        {FIELDS[form.template].map(([k, label, max, long]) => (
          <Field key={k} label={label}>
            {long ? <textarea className="input" rows={3} maxLength={max} value={form.text[k] ?? ""} onChange={(e) => text(k, e.target.value)} />
              : <input className="input" maxLength={max} value={form.text[k] ?? ""} onChange={(e) => text(k, e.target.value)} />}
          </Field>
        ))}
        {(PICTURES[form.template] ?? []).map(([k, label]) => <AssetPick key={k} label={label} kind="image" value={form.pics[k] ?? null} onChange={(id) => setForm({ ...form, pics: { ...form.pics, [k]: id }, focus: null, detail: null })} />)}
        {form.template === "screenshot" && <Shot form={form} setForm={setForm} />}
        {form.template === "checklist" && <Field label="Items" hint="One on each line, up to 8"><textarea className="input" rows={5} value={form.items} onChange={(e) => setForm({ ...form, items: e.target.value })} /></Field>}
        {form.template === "carousel" && (
          <fieldset className="make-list">
            <legend>Inner pages</legend>
            {form.pages.map((p, i) => {
              const set = (patch: Partial<typeof p>) => setForm({ ...form, pages: form.pages.map((q, n) => (n === i ? { ...q, ...patch } : q)) });
              return (
                <div key={i} className="make-item">
                  <input className="input" aria-label={`Page ${i + 1} heading`} placeholder="Heading" maxLength={90} value={p.heading} onChange={(e) => set({ heading: e.target.value })} />
                  <textarea className="input" aria-label={`Page ${i + 1} text`} placeholder="Text" rows={2} maxLength={320} value={p.body} onChange={(e) => set({ body: e.target.value })} />
                  {form.pages.length > 1 && <IconButton label={`Remove page ${i + 1}`} onClick={() => setForm({ ...form, pages: form.pages.filter((_, n) => n !== i) })}><Icon name="trash" /></IconButton>}
                </div>
              );
            })}
            {form.pages.length < 18 && <Button look="quiet" onClick={() => setForm({ ...form, pages: [...form.pages, { heading: "", body: "" }] })}><Icon name="plus" size={20} />Add a page</Button>}
          </fieldset>
        )}
        <div className="make-group"><span>Look</span><Segmented label="Look" value={theme} options={LOOKS} onChange={setTheme} /></div>
        <ShapeChecks label="Sizes to make" options={SIZES} value={sizes} onChange={setSizes} />
        {options.data && !options.data.browser && <p className="make-bad" role="alert">No Chrome or Chromium was found on this computer. Install one to draw cards.</p>}
        <Button type="submit" look="soft" disabled={off}>Make this {make}</Button>
      </form>
      </div>
      <Results ids={made} />
    </>
  );
}

/** How a screenshot sits on its card. Cropping and enlarging stay closed until wanted. */
function Shot({ form, setForm }: { form: CardForm; setForm: (f: CardForm) => void }) {
  const slug = useSlug(), assets = useAssets("", "image"), chosen = assets.data?.find((a) => a.id === form.pics.image_id);
  return (
    <>
      <div className="make-group"><span>Frame</span><Segmented label="Frame" value={form.frame ?? "browser"} options={FRAMES} onChange={(frame) => setForm({ ...form, frame })} /></div>
      {chosen && (
        <details className="make-details">
          <summary>Crop and enlarge</summary>
          <BoxPick label="Crop to" src={fileUrl(slug, chosen)} value={form.focus ?? null} onChange={(focus) => setForm({ ...form, focus })} />
          <BoxPick label="Enlarge beside it" src={fileUrl(slug, chosen)} value={form.detail ?? null} onChange={(detail) => setForm({ ...form, detail })} />
        </details>
      )}
    </>
  );
}

/** What the drawing found hard to read, each with what to do. */
function Notes({ result }: { result: unknown }) {
  const notes = (result as { notes?: string[] } | undefined)?.notes;
  if (!notes?.length) return null;
  return <ul className="make-notes small" aria-label="Worth a look">{notes.map((n) => <li key={n}>{n}</li>)}</ul>;
}

/** The same page the server draws, in a frame that can run its own fitting script and nothing else. */
function CardPreview({ card, sizes }: { card: ReturnType<typeof cardRequest>; sizes: Size[] }) {
  const slug = useSlug(), [size, setSize] = useState<Size>("1x1"), [page, setPage] = useState(0);
  const [shown, setShown] = useState<Preview | null>(null), [why, setWhy] = useState(""), [tooLong, setTooLong] = useState(false);
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), [width, setWidth] = useState(480);
  const body = JSON.stringify({ card, size, page: card.template === "carousel" ? page : 0 });

  useEffect(() => {
    const gone = new AbortController();
    const wait = setTimeout(() => {
      api<Preview>(projectPath(slug, "/make/preview"), { json: JSON.parse(body), signal: gone.signal })
        .then((p) => { setShown(p); setWhy(""); setTooLong(false); }, (e) => { if (e instanceof ApiError) { setShown(null); setWhy(e.message); } });
    }, 350);
    return () => { clearTimeout(wait); gone.abort(); };
  }, [body, slug]);
  useEffect(() => {
    const hear = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && e.data?.soonfeed === "fit") setTooLong(e.data.bad.length > 0); };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const scale = shown ? Math.min(width / shown.width, (width < 500 ? 340 : 560) / shown.height) : 1;
  const [w = 1, h = 1] = size.split("x").map(Number);
  const pages = shown?.pages ?? 1, at = Math.min(page, pages - 1);
  return (
    <section className="make-stagebox make-card-stage" aria-label="Preview">
      <div className="make-row">
        <Segmented label="Preview size" value={size} options={SIZES} onChange={setSize} />
        {pages > 1 && <div className="make-pager">
          <IconButton label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)}><Icon name="back" /></IconButton>
          <span>{at + 1} of {pages}</span>
          <IconButton label="Next page" disabled={at === pages - 1} onClick={() => setPage(at + 1)}><Icon name="next" /></IconButton>
        </div>}
      </div>
      <div ref={box} className="make-stage">
        {shown ? (
          <div className="make-scaled" style={{ width: shown.width * scale, height: shown.height * scale }}>
            <iframe ref={frame} title="Card preview" sandbox="allow-scripts" tabIndex={-1} srcDoc={shown.html} style={{ width: shown.width, height: shown.height, transform: `scale(${scale})` }} />
          </div>
        ) : <div className="make-blank" style={{ aspectRatio: `${w} / ${h}`, "--r": w / h } as CSSProperties}><p>{why ? `To see it: ${why}.` : "Drawing the preview"}</p></div>}
      </div>
      {tooLong && <p className="make-bad" role="alert">Too much text for this size. Shorten it.</p>}
      {!sizes.includes(size) && <p className="small make-note">This size is not ticked, so it will not be made.</p>}
    </section>
  );
}
