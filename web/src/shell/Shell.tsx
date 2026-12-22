import { type ReactNode, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { ApiError } from "@/lib/api";
import { usePostActions, usePosts, useProject, useProjects, useSlug } from "@/lib/data";
import { useNow } from "@/lib/now";
import { useShortcuts } from "@/lib/shortcuts";
import { hourOf } from "@/lib/sky";
import { applyTheme, useTheme } from "@/lib/theme";
import { localTime } from "@/lib/time";
import { Scrubber } from "@/screens/then/Scrubber";
import { useLiveAt } from "@/screens/then/live";
import { needsYou } from "@/screens/today/logic";
import { Button, Failed, Icon, type IconName, Menu, PlatformMark, Sheet, useToast } from "@/ui";
import { CommandPalette } from "./CommandPalette";
import { ProjectMenu } from "./ProjectMenu";
import { Sky, SkyBelow, type SkyView } from "./Sky";
import "./shell.css";

/** `wide`: only where there is room; on a phone these are under More. */
const NAV: { to: string; label: string; icon: IconName; wide?: boolean }[] = [
  { to: "today", label: "Today", icon: "today" }, { to: "ideas", label: "Ideas", icon: "ideas" }, { to: "calendar", label: "Calendar", icon: "calendar" },
  { to: "then", label: "Then", icon: "then" }, { to: "campaigns", label: "Campaigns", icon: "campaigns", wide: true }, { to: "library", label: "Library", icon: "library", wide: true },
];

export function NewPost({ label = "New post", look = "main", icon = false }: { label?: string; look?: "main" | "quiet" | "dark"; icon?: boolean }) {
  const actions = usePostActions(), go = useNavigate(), slug = useSlug(), toast = useToast();
  const make = (platform: "linkedin" | "x") => actions.create(platform).then((p) => go(`/${slug}/write/${p.id}`), toast.fail);
  return (
    <Menu label={label} className={`btn ${look} ${icon ? "icon" : ""}`} trigger={<><Icon name="plus" size={20} />{!icon && label}</>}>
      <button type="button" role="menuitem" onClick={() => make("linkedin")}><PlatformMark platform="linkedin" /> LinkedIn post</button>
      <button type="button" role="menuitem" onClick={() => make("x")}><PlatformMark platform="x" /> X post or thread</button>
    </Menu>
  );
}

/** The sky an address has before its screen says more. Places without a time have an hour of their own and no clock. */
function skyFor(place: string, clock: string): SkyView {
  const now = { hour: hourOf(clock), clock };
  switch (place) {
    case "today": return { ...now, size: "tall" };
    case "then": return { ...now, size: "tall" };
    case "write": return { ...now, size: "thin" };
    case "ideas": return { hour: 6.6, size: "short" };
    case "library": return { hour: 12, size: "short" };
    case "campaigns": return { hour: 16.8, size: "short" };
    case "settings": return { hour: 20, size: "thin" };
    default: return { ...now, size: "short" };
  }
}

export function Shell() {
  const slug = useSlug(), project = useProject(), posts = usePosts(), now = useNow(), go = useNavigate(), { pathname } = useLocation(), [params] = useSearchParams();
  const place = pathname.split("/")[2] ?? "today", inThen = place === "then", asked = Date.parse(params.get("at") ?? ""), live = useLiveAt();
  const atMs = Number.isNaN(asked) ? now : asked, tz = project.data?.tz ?? "UTC", shown = inThen ? (live ?? atMs) : now;
  const waiting = needsYou(posts.data ?? []).length;
  useShortcuts(slug);
  useEffect(() => { if (project.data) { localStorage.setItem("soonfeed.project", slug); document.title = `${project.data.name}, Soonfeed`; } }, [project.data, slug]);

  if (project.error) return <main className="page"><Failed what="This project" error={project.error} retry={() => project.refetch()} />{project.error instanceof ApiError && project.error.status === 404 && <Button onClick={() => { localStorage.removeItem("soonfeed.project"); go("/"); }}>All projects</Button>}</main>;
  const view = skyFor(place, localTime(shown, tz));
  if (view.clock && !inThen) { view.onSun = () => go(`/${slug}/then`); view.sunLabel = `It is ${view.clock}. See your feed later`; }
  const top = (
    <TopBar left={<ProjectMenu />} right={<><CommandPalette /><span className="top-new"><NewPost look="dark" /></span><span className="top-new-small"><NewPost look="dark" icon /></span></>}>
      <nav className="nav" aria-label="Main">
        {NAV.map((n) => (
          <NavLink key={n.to} to={`/${slug}/${n.to}`} className={n.wide ? "nav-wide" : undefined}><Icon name={n.icon} /><span>{n.label}</span>{n.to === "today" && waiting > 0 && <span className="count" aria-label={`${waiting} need you`}>{waiting}</span>}</NavLink>
        ))}
        <More active={["campaigns", "library", "settings"].includes(place)} />
      </nav>
    </TopBar>
  );
  return (
    <div className={`shell in-${place}`}>
      <a className="btn skip" href="#main">Skip to content</a>
      <main id="main" tabIndex={-1}>
        <Sky view={view} top={top}>
          {inThen && <SkyBelow><Scrubber atMs={atMs} onClose={() => go(`/${slug}/today`)} onChange={(ms) => go(`/${slug}/then?at=${new Date(ms).toISOString().slice(0, 16)}Z`, { replace: true })} /></SkyBelow>}
          <div className="page"><Outlet /></div>
        </Sky>
      </main>
    </div>
  );
}

/** Clear over the sky; takes the hill colour once the sky has scrolled away under it. */
export function TopBar({ left, right, children }: { left: ReactNode; right?: ReactNode; children?: ReactNode }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const look = () => setStuck(window.scrollY > 24);
    look();
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, []);
  return <header className={`top ${stuck ? "stuck" : ""}`}><div className="top-in"><div className="left">{left}</div>{children}<div className="right">{right}</div></div></header>;
}

/** Phone only: the places that do not fit in the bar. */
function More({ active }: { active: boolean }) {
  const [open, setOpen] = useState(false), slug = useSlug(), all = useProjects(), theme = useTheme(), close = () => setOpen(false);
  const place = (to: string, icon: IconName, label: string) => <Link to={to} onClick={close}><Icon name={icon} />{label}</Link>;
  return (
    <>
      <button type="button" className={`nav-more ${active ? "active" : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}><Icon name="menu" /><span>More</span></button>
      {open && <Sheet title="More" onClose={close}><div className="more-list">
        {place(`/${slug}/campaigns`, "campaigns", "Campaigns")}{place(`/${slug}/library`, "library", "Library")}{place(`/${slug}/settings`, "settings", "Project settings")}
        <button type="button" onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}><Icon name={theme === "dark" ? "sun" : "moon"} />{theme === "dark" ? "Light look" : "Dark look"}</button>
        <h3>Projects</h3>
        {all.data?.filter((p) => p.slug !== slug && !p.error).map((p) => <Link key={p.slug} to={`/${p.slug}/today`} onClick={close}><span className="dot" style={{ background: p.color }} />{p.name}</Link>)}
        {place("/new", "plus", "New project")}
      </div></Sheet>}
    </>
  );
}
