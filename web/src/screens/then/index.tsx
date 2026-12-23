/** The Feed screen (its address is /then): both feeds as they will be at the moment on the time bar. Read only. */
import { memo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { fileUrl } from "@/lib/api";
import { usePosts, useProject, useSlug } from "@/lib/data";
import { useMedia } from "@/lib/media";
import { useNow } from "@/lib/now";
import { SITE } from "@/lib/states";
import { hourOf } from "@/lib/dayparts";
import { age, fmtDay, localDate, localTime, weekStart } from "@/lib/time";
import type { Platform, Post, Project } from "@/lib/types";
import { DeviceFrame, FeedPost } from "@/previews";
import { useSkyHour } from "@/shell/Backdrop";
import { PageHead } from "@/shell/PageHead";
import { Button, Empty, Failed, Icon, Loading, PlatformMark, Segmented } from "@/ui";
import { type FeedItem, feedAt, inWords, pictureOf, timed, upcoming, wallWarnings } from "./feed";
import { type Device, type Look, setView, useDrafts, useLiveAt } from "./live";
import { Scrubber } from "./Scrubber";
import { SIZES, useDevice, useLook } from "./size";
import { headline, lead } from "./words";
import "./then.css";

const PLATFORMS: Platform[] = ["linkedin", "x"];
const PAGE = 10;

const say = (ms: number, tz: string) => `${fmtDay(localDate(ms, tz))}, ${localTime(ms, tz)}`;

interface CardProps { item: FeedItem; atMs: number; tz: string; slug: string; profiles: Project["profiles"]; device: Device; look: Look; fresh: boolean }

/** One post as the platform would show it. A card redraws only when what it prints changes, so dragging stays smooth. */
const Card = memo(function Card({ item: { post, at, parts, mark }, atMs, tz, slug, profiles, device, look, fresh }: CardProps) {
  const go = useNavigate(), to = `/${slug}/write/${post.id}`;
  return (
    <li className={`then-item ${fresh ? "then-new" : ""}`}>
      <div className="then-meta">
        {mark && <b className={`then-mark ${mark === "Draft" ? "draft" : "needs"}`}>{mark}</b>}
        <span>{post.status === "published" ? "Posted" : post.status === "handed_over" ? "Handed over for" : "Planned for"} {say(at, tz)}</span>
        <span className="then-links">
          <Link to={to} aria-label={`Open in Write: ${post.title}`}>Open</Link>
          {post.status !== "published" && <Link to={`/${slug}/calendar?week=${weekStart(localDate(at, tz))}`} aria-label={`Move it in the calendar: ${post.title}`}>Move</Link>}
        </span>
      </div>
      <div className="then-preview" onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button,video,input,summary,[role=button]") && !window.getSelection()?.toString()) go(to); }}>
        <FeedPost platform={post.platform} parts={parts} profiles={profiles} slug={slug} postedMs={at} atMs={atMs} tz={tz} device={device} theme={look} />
      </div>
    </li>
  );
}, (a, b) => a.item.post === b.item.post && a.item.parts.length === b.item.parts.length && a.item.mark === b.item.mark && a.device === b.device && a.look === b.look && a.fresh === b.fresh
  && a.profiles === b.profiles && a.tz === b.tz && a.slug === b.slug && age(a.item.at, a.atMs, a.item.post.platform, a.tz) === age(b.item.at, b.atMs, b.item.post.platform, b.tz));

function Earlier({ posts, slug }: { posts: Post[]; slug: string }) {
  const [all, setAll] = useState(false);
  if (!posts.length) return null;
  return (
    <section className="then-earlier">
      <h3>Earlier</h3>
      <p className="small muted">Already out. The exact date is not known.</p>
      <ul>{(all ? posts : posts.slice(0, 5)).map((p) => <li key={p.id}><Link to={`/${slug}/write/${p.id}`} title={p.title}>{p.title}</Link></li>)}</ul>
      {posts.length > 5 && <Button look="plain" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${posts.length}`}</Button>}
    </section>
  );
}

function Wall({ platform, list, slug, tz }: { platform: Platform; list: FeedItem[]; slug: string; tz: string }) {
  const next = list.slice(0, 12);
  return (
    <section className="then-wall" aria-label={`Next posts on ${SITE[platform]}`}>
      <h3><PlatformMark platform={platform} /> {SITE[platform]}</h3>
      {wallWarnings(next).map((w) => <p key={w} className="then-warn small">{w}</p>)}
      {!next.length ? <p className="muted">Nothing planned after this moment.</p> : (
        <ol>{next.map((item) => {
          const media = pictureOf(item), asset = media?.asset?.kind === "video" ? media.poster : media?.asset;
          return (
            <li key={item.post.id}>
              <Link to={`/${slug}/write/${item.post.id}`} title={item.post.title}>
                {asset && asset.kind === "image" ? <img src={fileUrl(slug, asset)} alt={media!.alt_text || item.post.title} loading="lazy" /> : null}
                <span className="then-text">{media && !asset && <b>{media.asset?.kind === "video" ? "Video" : "File"}</b>}{item.post.title}</span>
                <span className="then-tile-when small">{say(item.at, tz)}{item.mark ? `, ${item.mark.toLowerCase()}` : ""}</span>
              </Link>
            </li>
          );
        })}</ol>
      )}
    </section>
  );
}

/** The next post as an empty slot at the top of its feed. */
function NextSlot({ item, platform, atMs, tz, slug }: { item: FeedItem | undefined; platform: Platform; atMs: number; tz: string; slug: string }) {
  const go = useNavigate();
  if (!item) return <p className="then-next none">Nothing planned after this.</p>;
  const to = new Date(Math.ceil(item.at / 60_000) * 60_000).toISOString().slice(0, 16);
  return (
    <button type="button" className="then-next" onClick={() => go(`/${slug}/then?at=${to}Z`, { replace: true })}>
      <span><strong>Next: {item.post.title}</strong><span className="small">{SITE[platform]}, {say(item.at, tz)}, {inWords(item.at - atMs).replace(/(\d) /, "$1\u00a0")}{item.mark ? ` (${item.mark.toLowerCase()})` : ""}</span></span>
      <span className="then-there">Go there<Icon name="next" size={18} /></span>
    </button>
  );
}

export default function Then() {
  const slug = useSlug(), project = useProject(), posts = usePosts(), now = useNow();
  const [params] = useSearchParams(), live = useLiveAt(), drafts = useDrafts();
  const asked = Date.parse(params.get("at") ?? ""), address = Number.isNaN(asked) ? now : asked, atMs = live ?? address, go = useNavigate();
  const device = useDevice(), look = useLook(), phone = useMedia("(max-width: 699px)");
  const [shown, setShown] = useState<Platform>("linkedin");
  const [more, setMore] = useState<Record<Platform, number>>({ linkedin: PAGE, x: PAGE });
  // what was on screen a moment ago, so that only what just went live slides in
  const [trail, setTrail] = useState({ at: atMs, from: atMs });
  if (trail.at !== atMs) setTrail({ at: atMs, from: trail.at });

  useSkyHour(project.data ? hourOf(localTime(atMs, project.data.tz)) : null);

  const plain = <PageHead title="Your feed" lead="Pick a day and see your posts as if they are out." />;
  if (project.error) return <>{plain}<Failed what="This project" error={project.error} retry={() => project.refetch()} /></>;
  if (posts.error && !posts.data) return <>{plain}<Failed what="Your posts" error={posts.error} retry={() => posts.refetch()} /></>;
  if (!project.data || !posts.data) return <>{plain}<Loading /></>;

  const { tz, profiles } = project.data;
  const options = { includeDrafts: drafts };
  const feed = feedAt(posts.data, atMs, options), coming = upcoming(posts.data, atMs, options);
  // a computer needs the whole width, two phones fit side by side
  const one = phone || device === "desktop", columns = one ? [shown] : PLATFORMS;
  const fresh = timed(posts.data, options).filter((t) => t.at > now && t.at <= atMs).length;

  return (
    <div className="then-page">
      <PageHead title={headline(atMs, now, tz)} lead={lead(atMs, now, fresh)} />
      <Scrubber atMs={address} onClose={() => go(`/${slug}/today`)} onChange={(ms) => go(`/${slug}/then?at=${new Date(ms).toISOString().slice(0, 16)}Z`, { replace: true })} />

      {posts.data.length === 0 ? (
        <Empty title="No posts yet" action={<Link to={`/${slug}/ideas`}>Start with an idea</Link>}>Once a post has a day and time, you can see it here as if it were out.</Empty>
      ) : (
        <>
          <div className="then-pick">
            <Segmented label="Preview size" value={device} onChange={(d) => setView({ device: d })} options={SIZES} />
            {one && <Segmented label="Platform" value={shown} onChange={setShown} options={PLATFORMS.map((p) => ({ value: p, label: `${SITE[p]} ${feed[p].items.length}` }))} />}
          </div>
          <div className={`then-columns ${one ? "one" : ""}`}>
            {columns.map((p) => {
              const { items, earlier } = feed[p];
              return (
                <section key={p} className="then-column" aria-label={`${SITE[p]} at this moment`}>
                  <h2 className={one ? "sr" : ""}><PlatformMark platform={p} size={26} /> {SITE[p]}</h2>
                  <NextSlot item={coming[p][0]} platform={p} atMs={atMs} tz={tz} slug={slug} />
                  <DeviceFrame platform={p} device={device} theme={look} profiles={profiles} slug={slug} clock={localTime(atMs, tz)} newest={items[0]?.post.id}>
                    {items.length === 0 && <p className="then-none">Nothing is out on {SITE[p]} at this moment.</p>}
                    <ol>{items.slice(0, more[p]).map((item) => (
                      <Card key={item.post.id} item={item} atMs={atMs} tz={tz} slug={slug} profiles={profiles} device={device} look={look} fresh={item.at > trail.from && item.at <= atMs} />
                    ))}</ol>
                    {items.length > more[p] && <p className="then-older"><Button look="quiet" onClick={() => setMore({ ...more, [p]: more[p] + PAGE })}>Show {Math.min(PAGE, items.length - more[p])} older</Button></p>}
                  </DeviceFrame>
                  <Earlier posts={earlier} slug={slug} />
                </section>
              );
            })}
          </div>
          <section className="then-walls" aria-labelledby="then-walls">
            <h2 id="then-walls">Next 12 posts</h2>
            <p className="muted">After this moment, soonest first. Look for runs of the same kind.</p>
            <div>{PLATFORMS.filter((p) => !phone || p === shown).map((p) => <Wall key={p} platform={p} list={coming[p]} slug={slug} tz={tz} />)}</div>
          </section>
        </>
      )}
    </div>
  );
}
