/** The place around a post: a phone with the platform's app, or a browser window with its page.

    Everything but the posts is our own simple drawing and hidden from screen readers. Parts we cannot know
    (other people, news, numbers) are grey bars, never made up.
    A computer needs room: when there is less, the sides go first, and then the whole page is drawn smaller. */
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from "react";
import type { Platform, Project } from "@/lib/types";
import { useWidth } from "@/lib/width";
import { Avatar } from "./shared";
import "./frame.css";

type Device = "phone" | "desktop";
export interface FrameProps {
  platform: Platform;
  device: Device;
  theme?: "light" | "dark";
  profiles: Project["profiles"];
  slug: string;
  /** What the phone's clock says: the moment being shown. */
  clock?: string | null;
  /** Which post is on top. When another one takes its place the frame shows the top again, so it is not missed. */
  newest?: number | string;
  children: ReactNode;
}

/** The widths each page needs with no, one and two sides around the post. */
const NEEDS = { linkedin: [587, 812, 1120], x: [600, 676, 1010] } as const;
export function fit(platform: Platform, width: number): { sides: 0 | 1 | 2; zoom: number } {
  const [none, one, two] = NEEDS[platform];
  // one side is worth being a little smaller for: it is what makes the page look like the page
  const sides = width >= two ? 2 : width >= one * 0.74 ? 1 : 0;
  const need = sides === 2 ? two : sides === 1 ? one : none;
  return { sides, zoom: Math.min(1, Math.floor((width / need) * 1000) / 1000) };
}

const PATHS = {
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M18 14.5c2 .8 3 2.7 3 5.5",
  plus: "M4 4h16v16H4zM12 8v8M8 12h8",
  bell: "M6 16v-5a6 6 0 1 1 12 0v5l2 2H4zM10 21h4",
  work: "M3 8h18v11H3zM9 8V5h6v3M3 13h18",
  chat: "M4 5h16v11H11l-5 4v-4H4z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  mail: "M3 6h18v13H3zM3 7l9 7 9-7",
  save: "M6 4h12v16l-6-4-6 4z",
  me: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3-6.5 8-6.5s8 2.5 8 6.5",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M5.6 18.4l2.2-2.2M16.2 7.8l2.2-2.2",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
} as const;
type Glyph = keyof typeof PATHS;
const G = ({ n, on }: { n: Glyph; on?: boolean }) => <svg className={`pf-g ${on ? "on" : ""}`} viewBox="0 0 24 24" focusable="false"><path d={PATHS[n]} /></svg>;
const Mark = ({ platform }: { platform: Platform }) => platform === "x"
  ? <svg className="pf-mark" viewBox="0 0 20 20" focusable="false"><path stroke="currentColor" strokeWidth="2" fill="none" d="M4 4l12 12.5M16 4L4.5 16.5" /></svg>
  : <svg className="pf-mark" viewBox="0 0 20 20" focusable="false"><rect width="20" height="20" rx="3" fill="#0a66c2" /><path fill="#fff" d="M5 8h2v7H5zM6 4.6a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zM8.6 8h1.9v1c.4-.7 1.2-1.2 2.3-1.2 1.9 0 2.6 1.2 2.6 3.1V15h-2v-3.6c0-1-.3-1.7-1.2-1.7s-1.6.7-1.6 1.8V15h-2z" /></svg>;
/** Grey bars where other people's words would be. */
const Bars = ({ rows }: { rows: number[] }) => <span className="pf-bars">{rows.map((w, i) => <i key={i} style={{ width: `${w}%` }} />)}</span>;
const Others = ({ n }: { n: number }) => <>{Array.from({ length: n }, (_, i) => <span key={i} className="pf-other"><i className="pf-face" /><Bars rows={i % 2 ? [70, 45] : [55, 80]} /></span>)}</>;

type Around = Pick<FrameProps, "platform" | "profiles" | "slug">;
const who = ({ platform, profiles }: Around) => (platform === "x" ? { ...profiles.x, sub: `@${profiles.x.handle.replace(/^@/, "") || "handle"}` } : { ...profiles.linkedin, sub: profiles.linkedin.headline });
const Me = (p: Around) => { const me = who(p); return <Avatar slug={p.slug} url={me.avatar} name={me.name || "Your name"} small />; };

function Phone({ clock, children, ...p }: Around & { clock?: string | null; children: ReactNode }) {
  const x = p.platform === "x";
  return (
    <>
      <div aria-hidden="true">
        <div className="pf-status"><span>{clock}</span><i className="pf-island" /><svg viewBox="0 0 48 14" focusable="false"><path d="M1 13V9h3v4zM6 13V6h3v7zM11 13V3h3v10zM16 13V1h3v12z" /><rect x="25" y="2" width="19" height="10" rx="3" fill="none" stroke="currentColor" /><rect x="27" y="4" width="12" height="6" rx="1" /><path d="M46 5.5v3" stroke="currentColor" strokeWidth="1.5" /></svg></div>
        {x ? <div className="pf-top"><Me {...p} /><Mark platform="x" /><G n="gear" /></div>
          : <div className="pf-top"><Me {...p} /><span className="pf-search"><G n="search" />Search</span><G n="chat" /></div>}
        {x && <div className="pf-for"><b>For you</b><span>Following</span></div>}
      </div>
      <div className="pf-view"><div className="pf-feed">{children}</div></div>
      <div className="pf-tabs" aria-hidden="true">
        {x ? (["home", "search", "bell", "mail"] as const).map((n, i) => <span key={n}><G n={n} on={!i} /></span>)
          : ([["home", "Home"], ["people", "Network"], ["plus", "Post"], ["bell", "Alerts"], ["work", "Jobs"]] as const).map(([n, word], i) => <span key={n} className={i ? "" : "on"}><G n={n} on={!i} />{word}</span>)}
      </div>
      <i className="pf-homebar" aria-hidden="true" />
    </>
  );
}

function Page({ sides, children, ...p }: Around & { sides: 0 | 1 | 2; children: ReactNode }) {
  const me = who(p), name = me.name || "Your name";
  if (p.platform === "x") return (
    <div className="pf-page">
      {sides > 0 && (
        <div className={`pf-left ${sides > 1 ? "wide" : ""}`} aria-hidden="true">
          <Mark platform="x" />
          {([["home", "Home"], ["search", "Explore"], ["bell", "Notifications"], ["mail", "Messages"], ["save", "Bookmarks"], ["me", "Profile"]] as const).map(([n, word], i) => <span key={n} className={i ? "" : "on"}><G n={n} on={!i} />{sides > 1 && word}</span>)}
          <b className="pf-post">{sides > 1 ? "Post" : <G n="plus" />}</b>
        </div>
      )}
      <div className="pf-feed"><div className="pf-for" aria-hidden="true"><b>For you</b><span>Following</span></div>{children}</div>
      {sides > 1 && <div className="pf-right" aria-hidden="true"><span className="pf-search"><G n="search" />Search</span><span className="pf-box"><Bars rows={[60, 90, 75]} /></span><span className="pf-box"><Others n={3} /></span></div>}
    </div>
  );
  return (
    <>
      <div className="pf-top" aria-hidden="true">
        <Mark platform="linkedin" /><span className="pf-search"><G n="search" />Search</span>
        <span className="pf-nav">{([["home", "Home"], ["people", "Network"], ["work", "Jobs"], ["chat", "Messaging"], ["bell", "Alerts"]] as const).map(([n, word], i) => <span key={n} className={i ? "" : "on"}><G n={n} on={!i} />{word}</span>)}</span>
        <Me {...p} />
      </div>
      <div className="pf-page">
        {sides > 0 && (
          <div className="pf-left" aria-hidden="true">
            <span className="pf-box pf-card"><i className="pf-cover" /><Avatar slug={p.slug} url={me.avatar} name={name} /><b>{name}</b>{me.sub && <span className="pf-sub">{me.sub}</span>}</span>
            <span className="pf-box"><Bars rows={[80, 55, 70]} /></span>
          </div>
        )}
        <div className="pf-feed">{children}</div>
        {sides > 1 && <div className="pf-right" aria-hidden="true"><span className="pf-box"><Bars rows={[45, 90, 75, 85, 60]} /></span><span className="pf-box"><Others n={3} /></span></div>}
      </div>
    </>
  );
}

function Computer({ children, ...p }: Around & { children: ReactNode }) {
  const [ref, width] = useWidth(1240);
  const { sides, zoom } = fit(p.platform, width);
  return (
    <>
      <div className="pf-browser" aria-hidden="true"><i /><i /><i /><span className="pf-address"><G n="lock" />{p.platform === "x" ? "x.com/home" : "linkedin.com/feed"}</span></div>
      <div className="pf-view" ref={ref}><div className="pf-zoom" data-sides={sides} style={{ zoom, "--pf-grow": 1 / zoom } as CSSProperties}><Page {...p} sides={sides}>{children}</Page></div></div>
    </>
  );
}

export function DeviceFrame({ device, theme = "light", clock, newest, children, ...p }: FrameProps) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const view = box.current?.querySelector(".pf-view"); if (view) view.scrollTop = 0; }, [newest]);
  const site = p.platform === "x" ? "X" : "LinkedIn";
  return (
    <div ref={box} className={`pf pf-${device} pf-${p.platform === "x" ? "x" : "li"}`} data-theme={theme} role="group" aria-label={`${site} on a ${device === "phone" ? "phone" : "computer"}`}>
      {device === "phone" ? <Phone {...p} clock={clock}>{children}</Phone> : <Computer {...p}>{children}</Computer>}
    </div>
  );
}
