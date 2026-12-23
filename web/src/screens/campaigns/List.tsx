import { useState } from "react";
import { Link } from "react-router";
import { usePosts, useProject, useSequences, useSlug } from "@/lib/data";
import { addDays, dayDiff, fmtDay, fmtDayMonth, localTime } from "@/lib/time";
import { hourOf } from "@/lib/dayparts";
import { SITE } from "@/lib/states";
import type { Post, Sequence } from "@/lib/types";
import { PageHead } from "@/shell/PageHead";
import { Button, Empty, Failed, Icon, Loading, PlatformMark } from "@/ui";
import { days, posts as postsWord, READY, slot, split } from "./logic";
import NewCampaign from "./NewCampaign";
import { Strip } from "./Strip";
import { useNow } from "@/lib/now";

export function span(placed: Post[]): string {
  if (!placed.length) return "No days yet";
  const a = slot(placed[0]!)!.date, b = slot(placed[placed.length - 1]!)!.date;
  return a === b ? fmtDayMonth(a) : `${fmtDayMonth(a)} to ${fmtDayMonth(b)}`;
}
export const readyWords = (mine: Post[]) => (mine.length ? `${mine.filter((p) => READY.has(p.state)).length} of ${mine.length} ready` : "No posts yet");

function Card({ seq, all }: { seq: Sequence; all: Post[] }) {
  const slug = useSlug(), now = useNow();
  const { mine, placed } = split(all, seq.id);
  const next = placed.find((p) => p.status !== "published" && p.scheduled_at && Date.parse(p.scheduled_at) >= now);
  const needs = mine.filter((p) => p.state === "needs" || p.state === "missed").length;
  const first = placed[0] ? slot(placed[0])!.date : "";
  const total = first ? dayDiff(first, slot(placed[placed.length - 1]!)!.date) + 1 : 0;
  return (
    <li>
      <Link className="camp-card" to={`/${slug}/campaigns/${seq.id}`}>
        <span className="camp-card-top"><h2>{seq.name}</h2>{needs > 0 && <span className="camp-needs">{needs} {needs === 1 ? "needs" : "need"} you</span>}</span>
        <span className="camp-card-facts"><span>{readyWords(mine)}</span>{total > 0 && <span>{days(total)}, {span(placed)}</span>}</span>
        {placed.length > 0 && <Strip label={`${postsWord(placed.length)} over ${days(total)}`} date={(d) => addDays(first, d)}
          blocks={placed.map((p) => ({ day: dayDiff(first, slot(p)!.date), hour: hourOf(slot(p)!.time || localTime(now, p.tz)), platform: p.platform, mark: READY.has(p.state) ? "ready" : p.state === "needs" || p.state === "missed" ? "needs" : undefined }))} />}
        <span className="camp-card-next">
          {next ? <><span className="camp-card-when"><span className="muted">Next</span><PlatformMark platform={next.platform} size={18} /><span className="sr">{SITE[next.platform]}</span><time>{fmtDay(slot(next)!.date)} {slot(next)!.time}</time></span><span className="camp-clip">{next.title}</span></> : <span className="muted">Nothing coming up</span>}
        </span>
      </Link>
    </li>
  );
}

export default function List() {
  const sequences = useSequences(), posts = usePosts(), project = useProject(), now = useNow();
  const [making, setMaking] = useState(false);
  const failed = sequences.error ?? posts.error ?? project.error;
  const ready = sequences.data && posts.data && project.data;
  return (
    <>
      <PageHead title="Campaigns" lead="Posts that belong together, spread over several days. Such as a launch.">
        <Button onClick={() => setMaking(true)}><Icon name="plus" size={18} />New campaign</Button>
      </PageHead>
      {!ready && failed ? <Failed what="Campaigns" error={failed} retry={() => { void sequences.refetch(); void posts.refetch(); void project.refetch(); }} />
        : !ready ? <Loading />
        : !sequences.data.length ? <Empty title="No campaigns yet">Press New campaign to plan your first one. Start blank, or from a template that sets the days for you.</Empty>
        : <ul className="camp-cards">{sequences.data.map((s) => <Card key={s.id} seq={s} all={posts.data} />)}</ul>}
      {making && ready && <NewCampaign posts={posts.data} tz={project.data.tz} now={now} onClose={() => setMaking(false)} />}
    </>
  );
}
