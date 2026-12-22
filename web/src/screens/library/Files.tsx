import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { fileUrl } from "@/lib/api";
import { useAssets, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import type { Asset } from "@/lib/types";
import { Button, Empty, Failed, Icon, Loading, Segmented } from "@/ui";
import { LibHead } from "./head";
import { Inspector, nameOf } from "./Inspector";
import { justify, neighbour, type Placed, ratioOf } from "./justify";
import { useUploads } from "./upload";

const KINDS = [{ value: "", label: "All" }, { value: "image", label: "Images" }, { value: "video", label: "Video" }, { value: "pdf", label: "PDF" }] as const;
const GAP = 12;

export default function Files() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "", kind = params.get("kind") ?? "", open = Number(params.get("file")) || null;
  const set = (key: string, value: string, replace = true) => setParams((p) => { const n = new URLSearchParams(p); if (value) n.set(key, value); else n.delete(key); return n; }, { replace });
  const found = useAssets(q, kind), everything = useAssets();
  const previous = useRef<Asset[] | undefined>(undefined);
  if (found.data) previous.current = found.data;
  const assets = found.data ?? previous.current; // keep the pictures up while a search loads
  const uploads = useUploads(), [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null);
  const shown = everything.data?.find((a) => a.id === open) ?? assets?.find((a) => a.id === open);

  const opened = useRef<number | null>(null);
  useEffect(() => { // after the sheet has gone, the keyboard is back on the tile it came from
    if (!open && opened.current) document.querySelector<HTMLElement>(`[data-asset="${opened.current}"]`)?.focus();
    opened.current = open;
  }, [open]);

  const { add } = uploads;
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => { if (files(e)) { e.preventDefault(); depth++; setOver(true); } };
    const move = (e: DragEvent) => { if (files(e)) e.preventDefault(); };
    const leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const drop = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth = 0; setOver(false); add(e.dataTransfer!.files); };
    const all = [["dragenter", enter], ["dragover", move], ["dragleave", leave], ["drop", drop]] as const;
    all.forEach(([n, f]) => window.addEventListener(n, f));
    return () => all.forEach(([n, f]) => window.removeEventListener(n, f));
  }, [add]);

  const addButton = (look: "main" | "dark") => <Button look={look} onClick={() => input.current?.click()}><Icon name="plus" size={20} />Add files</Button>;
  return (
    <div className="lib-files">
      <LibHead tab="files">{addButton("main")}</LibHead>
      <div className="lib-bar">
        <input className="input lib-search" type="search" aria-label="Search files" placeholder="Search files" value={q} onChange={(e) => set("q", e.target.value)} />
        <Segmented label="Kind of file" value={kind} options={KINDS} onChange={(v) => set("kind", v)} />
        <input ref={input} type="file" multiple hidden accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.mov,.m4v,.webm,.pdf" onChange={(e) => { uploads.add(e.target.files ?? []); e.target.value = ""; }} />
      </div>

      {uploads.list.length > 0 && (
        <section className="lib-uploads" aria-label="Uploads">
          <ul>{uploads.list.map((u) => (
            <li key={u.id}>
              <span className="lib-up-name">{u.name}</span>
              {u.status === "failed" ? <span className="lib-bad" role="alert">{u.error}</span>
                : u.status === "done" ? <span>Added</span>
                : <><progress max={100} value={u.percent} aria-label={`Uploading ${u.name}`} /><span className="small muted">{u.status === "waiting" ? "Waiting" : `${u.percent}%`}</span></>}
            </li>
          ))}</ul>
          <Button look="plain" onClick={uploads.clear}>Clear finished</Button>
        </section>
      )}

      {found.error ? <Failed what="Your files" error={found.error} retry={() => found.refetch()} />
        : !assets ? <Loading />
        : assets.length === 0 ? (q || kind
          ? <Empty title="Nothing matches" action={<Button look="quiet" onClick={() => setParams({}, { replace: true })}>Clear search</Button>}>Try fewer words or another kind.</Empty>
          : <Empty title="No files yet" action={addButton("dark")}>Drop pictures, videos or PDFs anywhere on this page. They are copied into the project folder.</Empty>)
        : <Grid assets={assets} open={(id) => set("file", String(id), false)} />}
      {!!assets?.length && <p className="lib-hint">You can also drag files anywhere onto this page.</p>}
      {assets && assets.length >= 300 && <p className="small muted">Showing the newest 300. Search to find older ones.</p>}

      {over && <div className="lib-drop" aria-hidden="true"><p>Drop to add to the library</p></div>}
      {shown && <Inspector key={shown.id} asset={shown} onClose={() => set("file", "")} />}
    </div>
  );
}

function Grid({ assets, open }: { assets: Asset[]; open: (id: number) => void }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [at, setAt] = useState(0);
  const phone = useMedia("(max-width: 699px)"), wide = useMedia("(min-width: 1100px)");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const rows: Placed[][] = justify(assets.map(ratioOf), width, phone ? 170 : wide ? 320 : 240, GAP);
  const current = Math.min(at, assets.length - 1);
  const keys = (e: KeyboardEvent) => {
    const from = Number((e.target as HTMLElement).dataset.index);
    if (Number.isNaN(from) || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    const to = neighbour(rows, from, e.key, GAP);
    setAt(to);
    box.current?.querySelector<HTMLElement>(`[data-index="${to}"]`)?.focus();
  };
  return (
    <div ref={box} className="lib-grid" role="list" aria-label="Files" onKeyDown={keys}>
      {rows.map((row) => (
        <div key={assets[row[0]!.index]!.id} className="lib-row" role="presentation">
          {row.map((p) => <Tile key={assets[p.index]!.id} asset={assets[p.index]!} place={p} tab={p.index === current ? 0 : -1} open={open} focus={() => setAt(p.index)} />)}
        </div>
      ))}
    </div>
  );
}

function Tile({ asset, place, tab, open, focus }: { asset: Asset; place: Placed; tab: 0 | -1; open: (id: number) => void; focus: () => void }) {
  const slug = useSlug(), src = fileUrl(slug, asset), name = nameOf(asset);
  const [playing, setPlaying] = useState(false), [broken, setBroken] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const shared = { "data-index": place.index, "data-asset": asset.id, tabIndex: tab, onFocus: focus } as const;
  const play = () => { setPlaying(true); void video.current?.play()?.catch(() => {}); };
  return (
    <div className="lib-tile" role="listitem" style={{ width: place.width }}>
      <div className="lib-frame" style={{ height: place.height }}>
      {asset.kind === "video" ? (
        <>
          <video ref={video} src={`${src}#t=0.1`} preload="metadata" playsInline controls={playing} aria-label={name} onError={() => setBroken(true)} />
          {!playing && (
            <button type="button" className="lib-hit lib-play" {...shared} aria-label={`Play ${name}. Press Enter for details.`} onClick={play}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); open(asset.id); } }}><span aria-hidden="true" /></button>
          )}
          <button type="button" className="lib-more" aria-label={`Details of ${name}`} onClick={() => open(asset.id)} {...(playing ? shared : {})}><Icon name="more" size={20} /></button>
        </>
      ) : (
        <button type="button" className="lib-hit" {...shared} aria-label={asset.kind === "pdf" ? `PDF, ${name}` : name} onClick={() => open(asset.id)}>
          {asset.kind === "image" && !broken ? <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
            : <span className="lib-doc"><strong>{asset.kind === "pdf" ? "PDF" : "File"}</strong><span>{name}</span></span>}
        </button>
      )}
      {broken && asset.kind !== "pdf" && <span className="lib-flag lib-gone">File can't be shown</span>}
      {asset.ai_made && <span className="lib-flag">Made with AI</span>}
      </div>
      <span className="lib-name" aria-hidden="true">{name}</span>
    </div>
  );
}
