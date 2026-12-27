/** A story in two sizes: the one that goes out on a day, and a smaller card for everything it could be swapped with. */
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { useSlug } from "@/lib/data";
import { SITE } from "@/lib/states";
import type { Part, Platform, Post } from "@/lib/types";
import { Button, Icon, Menu, PlatformMark, Segmented, StateBadge } from "@/ui";
import { clock, gaps, isApproved, isHanded, openEnds, saysTitle, stillNeeds, type Story } from "./logic";
import { BigMedia, SmallMedia } from "./Media";
import type { Refusal } from "./useDesk";
import { Words } from "./Words";

const ROLE = { body: "Post", reply: "Reply", first_comment: "First comment" } as const;

/** What follows the post: its first comment or replies. */
function After({ post, shown }: { post: Post; /** The part whose files are already on view. */ shown?: Part }) {
  const [open, setOpen] = useState(false), rest = post.parts.slice(1);
  if (!rest.length) return null;
  return (
    <div className="drafts-after">
      {(open ? rest : rest.slice(0, 1)).map((part, i) => (
        <div key={part.id ?? i}><p dir="auto" className={open ? "" : "drafts-clamp"}><b>{ROLE[part.role]}</b> {part.text || "Nothing written yet"}</p>
          {part !== shown && part.media.length > 0 && (open ? <BigMedia media={part.media} /> : <p>{part.media.length === 1 ? "1 file" : `${part.media.length} files`} in it</p>)}</div>
      ))}
      {(rest.length > 1 || (rest[0]! !== shown && rest[0]!.media.length > 0) || rest[0]!.text.length > 120) && <button type="button" className="drafts-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : rest.length > 1 ? `Show all ${rest.length} replies` : "Show all of it"}</button>}
    </div>
  );
}

const Needs = ({ post }: { post: Post }) => {
  const list = stillNeeds(post);
  return list.length ? <ul className="drafts-needs" aria-label={`${SITE[post.platform]} still needs`}>{list.map((n) => <li key={n}><Icon name="you" size={15} /><span>{n}</span></li>)}</ul> : null;
};

export function Planned({ story, tz, main, busy, onApprove, onTakeBack, onMove, onOff }: {
  story: Story; tz: string; /** The next thing to do on this screen: its button is filled. */ main: boolean; busy: boolean;
  onApprove: () => Promise<Refusal[]>; onTakeBack: () => void; onMove: () => void; onOff: (keepDay: boolean) => void;
}) {
  const slug = useSlug(), [platform, setPlatform] = useState<Platform>(story.posts[0]!.platform), [refused, setRefused] = useState<Refusal[]>([]);
  const { posts, title } = story, post = posts.find((p) => p.platform === platform) ?? posts[0]!, both = posts.length > 1;
  const drafts = posts.filter((p) => p.status === "draft"), missed = posts.some((p) => p.state === "missed"), handed = isHanded(story), approved = isApproved(story);
  const seen = post.parts.find((p) => p.media.length); // a thread can have its picture further down
  const failed = refused.filter((r) => drafts.some((p) => p.id === r.post.id));
  return (
    <article className="drafts-story" aria-label={title}>
      <header>
        <ul className="drafts-states">{posts.map((p) => <li key={p.id}><PlatformMark platform={p.platform} /><time>{clock(p, tz)}</time><StateBadge state={p.state} /></li>)}</ul>
        {both && <Segmented<Platform> label={`Show ${title} on`} value={post.platform} onChange={setPlatform} options={posts.map((p) => ({ value: p.platform, label: SITE[p.platform] }))} />}
      </header>
      <div className="drafts-show">
        {seen && <BigMedia key={post.id} media={seen.media} from={seen === post.parts[0] ? undefined : seen.role === "reply" ? "In a reply" : "In the first comment"} />}
        <div className="drafts-side">
          <h4 className={saysTitle(post) ? "sr" : ""}>{title}</h4>
          <Words key={post.id} text={post.parts[0]?.text ?? ""} lines={6} name={`the ${SITE[post.platform]} post`} />
          <After key={`after${post.id}`} post={post} shown={seen} />
          {post.note.trim() && <div key={`note${post.id}`} className="drafts-note"><b>Note to you</b><Words text={post.note} lines={4} name={`the note on ${title}`} /></div>}
          <Needs post={post} />
          {both && posts.filter((p) => p !== post && gaps(p).length).map((p) => <p key={p.id} className="small muted">The {SITE[p.platform]} post has a gap to fill too.</p>)}
          {failed.length > 0 && (
            <ul className="drafts-refused" role="alert">{failed.map((r) => <li key={r.post.id}><b>{SITE[r.post.platform]} is not approved.</b> {r.why} <Link to={`/${slug}/write/${r.post.id}`}>Fix it in Write</Link></li>)}</ul>
          )}
          <div className="drafts-acts">
            {missed ? <Button look={main ? "main" : "soft"} disabled={busy} aria-label={`Pick a new time: ${title}`} onClick={onMove}>Pick a new time</Button>
              : drafts.length > 0 ? <Button look={main ? "main" : "soft"} disabled={busy} aria-label={`Approve: ${title}`} onClick={() => { setRefused([]); void onApprove().then(setRefused); }}><Icon name="check" size={20} />Approve</Button>
              : approved && <Button look="quiet" disabled={busy} aria-label={`Take back: ${title}`} onClick={onTakeBack}>Take back</Button>}
            <Link className="btn quiet" to={`/${slug}/write/${post.id}`} aria-label={`Edit: ${title}`}>Edit</Link>
            {!missed && <Button look="quiet" disabled={busy} aria-label={`Move: ${title}`} onClick={onMove}>Move</Button>}
            {!handed && <Menu label={`More for ${title}`} trigger={<Icon name="more" />}>
              {!missed && <button type="button" role="menuitem" onClick={() => onOff(true)}>Take it off this day</button>}
              <button type="button" role="menuitem" onClick={() => onOff(false)}>Back to drafts</button>
              {approved && drafts.length > 0 && <button type="button" role="menuitem" onClick={onTakeBack}>Take back the approval</button>}
            </Menu>}
          </div>
        </div>
      </div>
    </article>
  );
}

export function DraftCard({ story, prefer, lines = 3, level: Title = "h4", children }: { story: Story; /** The site to show first. */ prefer?: Platform | "all"; lines?: number; level?: "h3" | "h4"; /** Its buttons. */ children: ReactNode }) {
  const post = story.posts.find((p) => p.platform === prefer) ?? story.posts[0]!, todo = [...new Set(story.posts.flatMap((p) => openEnds(p)))];
  return (
    <article className="drafts-card" aria-label={story.title}>
      <SmallMedia key={post.id} post={post} />
      <div className="drafts-card-in">
        <p className="drafts-sites">{story.posts.map((p) => <PlatformMark key={p.id} platform={p.platform} size={18} />)}{post.option_group && post.label && <span className="small muted">Option {post.label}</span>}{post.state === "approved" && <StateBadge state="approved" />}</p>
        <Title className={saysTitle(post) ? "sr" : ""}>{story.title}</Title>
        <Words text={post.parts[0]?.text ?? ""} lines={lines} name={story.title} />
        {post.note.trim() && <div className="drafts-note"><b>Note to you</b><Words text={post.note} lines={3} name={`the note on ${story.title}`} /></div>}
        {todo.length > 0 && <ul className="drafts-needs" aria-label="Still needs">{todo.map((n) => <li key={n}><Icon name="you" size={15} /><span>{n}</span></li>)}</ul>}
        <div className="drafts-acts">{children}</div>
      </div>
    </article>
  );
}
