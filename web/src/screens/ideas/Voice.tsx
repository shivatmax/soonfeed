/** The person's own voice: past posts they paste, and one rule at a time learned from their edits. */
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { useSlug } from "@/lib/data";
import { SITE } from "@/lib/states";
import type { Platform } from "@/lib/types";
import { Button, Segmented, useToast } from "@/ui";
import { useSuggestion, useVoiceActions } from "./api";
import "./ideas.css";

export interface Past { platform: Platform; text: string }
export const onePast = (): Past[] => [{ platform: "linkedin", text: "" }];
export const pasted = (list: Past[]) => list.filter((p) => p.text.trim());

export function PastPosts({ value, onChange }: { value: Past[]; onChange: (v: Past[]) => void }) {
  const put = (i: number, p: Partial<Past>) => onChange(value.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="ideas-past">
      {value.map((p, i) => (
        <fieldset key={i}>
          <legend>Past post {i + 1}</legend>
          <Segmented label={`Where post ${i + 1} went out`} value={p.platform} onChange={(platform) => put(i, { platform })} options={[{ value: "linkedin", label: SITE.linkedin }, { value: "x", label: SITE.x }]} />
          <textarea className="input" rows={4} maxLength={6000} aria-label={`Words of past post ${i + 1}`} value={p.text} onChange={(e) => put(i, { text: e.target.value })} />
        </fieldset>
      ))}
      {value.length < 5 && <Button look="plain" onClick={() => onChange([...value, { platform: value[value.length - 1]!.platform, text: "" }])}>Add another</Button>}
    </div>
  );
}

export function Suggestion() {
  const slug = useSlug(), found = useSuggestion(), actions = useVoiceActions(), toast = useToast();
  const [busy, setBusy] = useState(false);
  const s = found.data;
  if (!s?.rule) return null;
  const answer = (accept: boolean) => {
    setBusy(true);
    actions.decide(s.key, accept).then(() => toast.say(accept ? "Added to your voice" : "Not added, and not asked again"), toast.fail).finally(() => setBusy(false));
  };
  return (
    <section className="ideas-rule" aria-label="A rule from your edits">
      <h3>A rule from your edits</h3>
      <p>{s.rule}</p>
      <p className="small muted">You made this change in {s.posts.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link to={`/${slug}/write/${p.id}`}>{p.title || "a post"}</Link></span>)}.</p>
      <div className="ideas-row">
        <Button look="soft" disabled={busy} onClick={() => answer(true)}>Add to my voice</Button>
        <Button look="plain" disabled={busy} onClick={() => answer(false)}>No thanks</Button>
      </div>
    </section>
  );
}

export function YourVoice() {
  const actions = useVoiceActions(), toast = useToast();
  const [list, setList] = useState(onePast), [busy, setBusy] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    actions.gold(pasted(list)).then(() => { setList(onePast()); toast.say("Saved in your gold posts"); }, toast.fail).finally(() => setBusy(false));
  };
  return (
    <>
      <h2 id="set-voice">Your voice</h2>
      <p>The writer studies posts you are proud of, for how you sound. Never for facts.</p>
      <details className="ideas-watching">
        <summary>Paste past posts</summary>
        <form className="ideas-watching-body" onSubmit={submit}>
          <PastPosts value={list} onChange={setList} />
          <div className="ideas-row"><Button type="submit" look="soft" disabled={busy || !pasted(list).length}>Save posts</Button></div>
        </form>
      </details>
      <Suggestion />
    </>
  );
}
