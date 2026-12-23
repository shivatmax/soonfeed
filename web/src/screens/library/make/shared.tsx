import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, fileUrl, projectPath } from "@/lib/api";
import { keys, useAssets, usePostActions, useSlug } from "@/lib/data";
import { isBusy, type Job, useCancelJob, useJobDone, useJobs, useStartJob } from "@/lib/jobs";
import type { Asset, Platform } from "@/lib/types";
import { Button, Icon, Menu, PlatformMark, useToast } from "@/ui";
import { type Options, THEMES } from "./api";

export function useOptions() {
  const slug = useSlug();
  return useQuery({ queryKey: ["p", slug, "make-options"], queryFn: () => api<Options>(projectPath(slug, "/make/options")) });
}

/** One kind of job for this screen: start it, follow it, stop it. */
export function useWork(kind: "card" | "picture" | "video" | "video_plan", done?: (j: Job) => void) {
  const jobs = useJobs(kind), start = useStartJob(), cancel = useCancelJob(), qc = useQueryClient(), slug = useSlug(), toast = useToast();
  const [mine, setMine] = useState<number | null>(null);
  const job = jobs.data?.find((j) => j.id === mine) ?? jobs.data?.find(isBusy) ?? (start.data?.id === mine ? start.data : undefined);
  useJobDone(jobs.data, (j) => {
    void qc.invalidateQueries({ queryKey: keys.assets(slug) });
    void qc.invalidateQueries({ queryKey: ["p", slug, "make-options"] });
    if (j.status === "done") done?.(j);
  });
  return {
    job, busy: start.isPending || (!!job && isBusy(job)),
    run: (input: object) => start.mutate({ kind, input }, { onSuccess: (j) => setMine(j.id), onError: toast.fail }),
    stop: () => job && cancel.mutate(job.id, { onError: toast.fail }),
  };
}
export type Work = ReturnType<typeof useWork>;

export function JobState({ work }: { work: Work }) {
  const j = work.job, box = useRef<HTMLDivElement>(null), running = j && isBusy(j) ? j.id : null;
  // the button may be far from here: bring the progress into view when a job starts
  useEffect(() => { if (running !== null) box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [running]);
  if (!j) return null;
  return (
    <div ref={box} className="make-job" role="status">
      {isBusy(j) ? <><progress aria-label="Working" /><span>{j.progress || "Working"}</span><Button look="quiet" onClick={work.stop}>Cancel</Button></>
        : j.status === "error" ? <span className="make-bad" role="alert">{j.error}</span>
        : j.status === "cancelled" ? <span>Cancelled. Nothing was added.</span>
        : <span>Done. It is in your library.</span>}
    </div>
  );
}

/** What was just made, with a way to open it or start a post from it. */
export function Results({ ids }: { ids: number[] }) {
  const slug = useSlug(), assets = useAssets(), actions = usePostActions(), go = useNavigate(), toast = useToast();
  const found = ids.map((id) => assets.data?.find((a) => a.id === id)).filter((a): a is Asset => !!a);
  if (!found.length) return null;
  const use = async (a: Asset, platform: Platform) => {
    try {
      const post = await actions.create(platform, { parts: [{ role: "body", text: "", delay_min: 0, media: [{ asset_id: a.id, alt_text: a.alt_text }] }] });
      void go(`/${slug}/write/${post.id}`);
    } catch (e) { toast.fail(e); }
  };
  return (
    <section className="make-results" aria-label="Made just now">
      <h2>Made just now</h2>
      <ul>{found.map((a) => (
        <li key={a.id}>
          <div className="make-thumb">
            {a.kind === "image" ? <img src={fileUrl(slug, a)} alt={a.alt_text} />
              : a.kind === "video" ? <video src={fileUrl(slug, a)} controls preload="metadata" aria-label={a.description} />
              : <span>PDF</span>}
          </div>
          <span className="small">{a.description}</span>
          <div className="make-row">
            <Link className="btn quiet" to={`/${slug}/library/files?file=${a.id}`}>Open in library</Link>
            <Menu label={`Use ${a.description} in a post`} className="btn plain" trigger="Use in a post">
              {(["linkedin", "x"] as const).map((p) => <button key={p} type="button" role="menuitem" onClick={() => void use(a, p)}><PlatformMark platform={p} />{p === "x" ? "X post" : "LinkedIn post"}</button>)}
            </Menu>
          </div>
        </li>
      ))}</ul>
    </section>
  );
}

/** Remembers the files of the last finished job, so they stay on screen. */
export function useMade(work: Work): number[] {
  const [ids, setIds] = useState<number[]>([]);
  const result = work.job?.status === "done" ? (work.job.result as { assets?: number[] }).assets : undefined;
  const text = result?.join(",");
  useEffect(() => { if (text) setIds(text.split(",").map(Number)); }, [text]);
  return ids;
}

export function AssetPick({ label, kind, value, onChange }: { label: string; kind: "image" | "video"; value: number | null; onChange: (id: number | null) => void }) {
  const slug = useSlug(), assets = useAssets("", kind), chosen = assets.data?.find((a) => a.id === value);
  return (
    <>
    <div className="make-pick">
      <label className="field"><span>{label}</span>
        <select className="input" value={value ?? ""} onChange={(e) => onChange(Number(e.target.value) || null)}>
          <option value="">{assets.data?.length === 0 ? `No ${kind === "image" ? "pictures" : "videos"} in the library yet` : "Choose from the library"}</option>
          {assets.data?.map((a) => <option key={a.id} value={a.id}>{`${a.id}. ${a.description || a.url}`}</option>)}
        </select>
      </label>
      {chosen && (chosen.kind === "video" ? <video className="make-picked" src={fileUrl(slug, chosen)} muted preload="metadata" aria-hidden="true" /> : <img className="make-picked" src={fileUrl(slug, chosen)} alt="" />)}
    </div>
    {kind === "video" && assets.data?.length === 0 && <p className="small">To film an app on this computer, use <code>soonfeed record</code>.</p>}
    </>
  );
}

/** A shape drawn at its real proportions, from "4x5" or "4:5". */
export const Shape = ({ ratio }: { ratio: string }) => <i className="make-shape" aria-hidden="true" style={{ aspectRatio: ratio.split(/[x:]/).join(" / ") }} />;
export const SHAPE_WORD: Record<string, string> = { "1x1": "Square", "4x5": "Tall", "16x9": "Wide", "9x16": "Story" };

/** Big pressable tiles: real radios, or real checkboxes when more than one may be chosen. */
export function Tiles<T extends string>({ label, options, value, onChange, many, shapes }: { label: string; options: readonly { value: T; label: string; art: ReactNode; name?: string }[]; value: T[]; onChange: (v: T[]) => void; many?: boolean; shapes?: boolean }) {
  const name = useId();
  return (
    <fieldset className={`make-tiles ${shapes ? "shapes" : ""}`}>
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value}>
          <input type={many ? "checkbox" : "radio"} name={name} aria-label={o.name ?? o.label} checked={value.includes(o.value)}
            onChange={(e) => onChange(!many ? [o.value] : e.target.checked ? options.map((x) => x.value).filter((v) => v === o.value || value.includes(v)) : value.filter((v) => v !== o.value))} />
          <span className="make-art">{o.art}</span><span>{o.label}</span>
          {many && <span className="make-tick" aria-hidden="true"><Icon name="check" size={15} /></span>}
        </label>
      ))}
    </fieldset>
  );
}

export function ShapeChecks<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  return <Tiles many shapes label={label} value={value} onChange={onChange} options={options.map((o) => ({ ...o, art: <Shape ratio={o.value} />, name: `${o.label} ${SHAPE_WORD[o.value] ?? ""}`.trim() }))} />;
}

export const LOOKS = THEMES.map((t) => ({ value: t.value, label: <><i className={`make-swatch ${t.value}`} aria-hidden="true" />{t.label}</> }));
