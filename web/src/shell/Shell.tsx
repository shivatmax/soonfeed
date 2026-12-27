import { type CSSProperties, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { ApiError } from "@/lib/api";
import { usePostActions, usePosts, useProject, useProjects, useSlug } from "@/lib/data";
import { useShortcuts } from "@/lib/shortcuts";
import { applyTheme, useTheme } from "@/lib/theme";
import { needsYou } from "@/screens/today/logic";
import { Button, Failed, Icon, type IconName, Menu, PlatformMark, Sheet, useToast } from "@/ui";
import { useSkyZone } from "./Backdrop";
import { CommandPalette } from "./CommandPalette";
import { ProjectMenu } from "./ProjectMenu";
import "./shell.css";

/** `nav-wide` and `nav-low`: only where there is room; on a phone these are under More. */
const NAV: { to: string; label: string; icon: IconName; /** one of the day's colours */ hue: string; at?: "nav-wide" | "nav-low" }[] = [
  { to: "today", label: "Today", icon: "today", hue: "part-morning" }, { to: "calendar", label: "Calendar", icon: "calendar", hue: "part-late" }, { to: "drafts", label: "Drafts", icon: "drafts", hue: "moss" },
  { to: "then", label: "Feed", icon: "then", hue: "part-night" },
  { to: "ideas", label: "Ideas", icon: "ideas", hue: "part-midday", at: "nav-wide" }, { to: "campaigns", label: "Campaigns", icon: "campaigns", hue: "part-evening", at: "nav-wide" }, { to: "library", label: "Library", icon: "library", hue: "moss", at: "nav-wide" },
  { to: "settings", label: "Settings", icon: "settings", hue: "edge", at: "nav-low" },
];

export function NewPost({ label = "New post", look = "main" }: { label?: string; look?: "main" | "quiet" | "soft" }) {
  const actions = usePostActions(), go = useNavigate(), slug = useSlug(), toast = useToast();
  const make = (platform: "linkedin" | "x") => actions.create(platform).then((p) => go(`/${slug}/write/${p.id}`), toast.fail);
  return (
    <Menu label={label} className={`btn ${look}`} trigger={<><Icon name="plus" size={20} /><span>{label}</span></>}>
      <button type="button" role="menuitem" onClick={() => make("linkedin")}><PlatformMark platform="linkedin" /> LinkedIn post</button>
      <button type="button" role="menuitem" onClick={() => make("x")}><PlatformMark platform="x" /> X post or thread</button>
    </Menu>
  );
}

export function Shell() {
  const slug = useSlug(), project = useProject(), posts = usePosts(), go = useNavigate(), { pathname } = useLocation();
  const place = pathname.split("/")[2] ?? "today", waiting = needsYou(posts.data ?? []).length;
  useShortcuts(slug);
  useSkyZone(project.data?.tz);
  useEffect(() => { if (project.data) { localStorage.setItem("soonfeed.project", slug); document.title = `${project.data.name}, Soonfeed`; } }, [project.data, slug]);

  if (project.error) return <main className="page"><Failed what="This project" error={project.error} retry={() => project.refetch()} />{project.error instanceof ApiError && project.error.status === 404 && <Button onClick={() => { localStorage.removeItem("soonfeed.project"); go("/"); }}>All projects</Button>}</main>;
  return (
    <div className={`shell in-${place}`}>
      <a className="btn main skip" href="#main">Skip to content</a>
      <header className="top">
        <ProjectMenu />
        <div className="top-tools"><CommandPalette /><span className="top-new"><NewPost look="soft" /></span></div>
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={`/${slug}/${n.to}`} className={n.at} style={{ "--hue": `var(--${n.hue})` } as CSSProperties}><i className="nav-art"><Icon name={n.icon} size={20} /></i><span>{n.label}</span>{n.to === "today" && waiting > 0 && <span className="count" aria-label={`${waiting} need you`}>{waiting}</span>}</NavLink>
          ))}
          <More active={["ideas", "campaigns", "library", "settings"].includes(place)} />
        </nav>
      </header>
      <main id="main" tabIndex={-1}><div className="page"><Outlet /></div></main>
    </div>
  );
}

/** Phone only: the places that do not fit in the bar. */
function More({ active }: { active: boolean }) {
  const [open, setOpen] = useState(false), slug = useSlug(), all = useProjects(), theme = useTheme(), close = () => setOpen(false);
  const place = (to: string, icon: IconName, label: string) => <Link to={to} onClick={close}><Icon name={icon} />{label}</Link>;
  return (
    <>
      <button type="button" className={`nav-more ${active ? "active" : ""}`} aria-haspopup="dialog" onClick={() => setOpen(true)}><i className="nav-art"><Icon name="menu" size={20} /></i><span>More</span></button>
      {open && <Sheet title="More" onClose={close}><div className="more-list">
        {place(`/${slug}/ideas`, "ideas", "Ideas")}{place(`/${slug}/campaigns`, "campaigns", "Campaigns")}{place(`/${slug}/library`, "library", "Library")}{place(`/${slug}/settings`, "settings", "Settings")}
        <button type="button" onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}><Icon name={theme === "dark" ? "sun" : "moon"} />{theme === "dark" ? "Light look" : "Dark look"}</button>
        <h3>Projects</h3>
        {all.data?.filter((p) => p.slug !== slug && !p.error).map((p) => <Link key={p.slug} to={`/${p.slug}/today`} onClick={close}><span className="dot" style={{ background: p.color }} />{p.name}</Link>)}
        {place("/new", "plus", "New project")}
      </div></Sheet>}
    </>
  );
}
