/** The link of a post that is out, and when it went out. Also corrects both on a post already logged. */
import { useState } from "react";
import { usePostActions } from "@/lib/data";
import { useNow } from "@/lib/now";
import { SITE } from "@/lib/states";
import { localDate, localTime, wallToMs, zoneCity } from "@/lib/time";
import type { Post } from "@/lib/types";
import { Button, Field, useToast } from "@/ui";
import "./today.css";

export function PasteLink({ post, done }: { post: Post; done?: () => void }) {
  const actions = usePostActions(), toast = useToast(), now = useNow(), logged = post.status === "published";
  const [url, setUrl] = useState(post.url), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<{ day: string; time: string } | null>(null);

  const planned = post.status === "handed_over" && post.scheduled_at ? Date.parse(post.scheduled_at) : Infinity, asPlanned = planned <= now;
  // the same choice the server makes when no time is sent
  const known = logged ? (post.published_at ? Date.parse(post.published_at) : null) : asPlanned ? planned : now;
  const { day, time } = picked ?? (known === null ? { day: "", time: "" } : { day: localDate(known, post.tz), time: localTime(known, post.tz) });
  const ms = picked && day && time ? wallToMs(day, time, post.tz) : null;
  const wrong = !picked ? "" : !day || !time ? "Give both a day and a time." : ms === null ? "The clocks skip that time. Pick another." : ms > Date.now() ? "That time hasn't come yet." : "";
  const same = logged && !picked && url.trim() === post.url;
  const needsUrl = !logged || !!post.url; // one imported without a link can have its date set first

  return (
    <form className="live-link" onSubmit={async (e) => {
      e.preventDefault();
      if (wrong) return;
      setBusy(true); setError("");
      try { await actions.published(post.id, url.trim(), ms === null ? undefined : new Date(ms).toISOString()); done?.(); toast.say(logged ? "Corrected" : "Logged as posted"); }
      catch (err) { setError(err instanceof Error ? err.message : "That didn't work."); }
      finally { setBusy(false); }
    }}>
      <input className="input" type="url" inputMode="url" required={needsUrl} aria-label={`Link of the ${SITE[post.platform]} post`} placeholder={post.platform === "x" ? "https://x.com/you/status/…" : "https://www.linkedin.com/posts/…"} value={url} onChange={(e) => setUrl(e.target.value)} />
      <div className="live-out">
        <Field label="Day it went out"><input className="input" type="date" max={localDate(now, post.tz)} value={day} aria-invalid={!!wrong} onChange={(e) => setPicked({ day: e.target.value, time })} /></Field>
        <Field label={`Time (${zoneCity(post.tz)})`}><input className="input" type="time" value={time} aria-invalid={!!wrong} onChange={(e) => setPicked({ day, time: e.target.value })} /></Field>
      </div>
      {!logged && asPlanned && !picked && <p className="small muted">This is the planned time. Change it if it went out at another time.</p>}
      {(wrong || error) && <span className="live-error" role="alert">{wrong || error}</span>}
      <Button look="quiet" type="submit" disabled={busy || (needsUrl && !url.trim()) || !!wrong || same}>{logged ? "Save changes" : "Save link"}</Button>
    </form>
  );
}
