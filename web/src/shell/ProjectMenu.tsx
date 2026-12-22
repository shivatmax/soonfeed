import { Link, useNavigate } from "react-router";
import { useProject, useProjects, useSlug } from "@/lib/data";
import { applyTheme, useTheme } from "@/lib/theme";
import { Icon, Menu } from "@/ui";

export function ProjectMenu() {
  const slug = useSlug(), go = useNavigate(), { data } = useProject(), all = useProjects(), theme = useTheme();
  return (
    <Menu label="Projects and settings" align="start" className="project" trigger={<><span className="dot" style={{ background: data?.color }} /><span className="name">{data?.name ?? slug}</span><Icon name="down" size={18} /></>}>
      {all.data?.filter((p) => p.slug !== slug).map((p) => <button key={p.slug} type="button" role="menuitem" disabled={!!p.error} title={p.error} onClick={() => go(`/${p.slug}/today`)}><span className="dot" style={{ background: p.color }} />{p.name}</button>)}
      <button type="button" role="menuitem" onClick={() => go("/new")}><Icon name="plus" size={18} /> New project</button>
      <hr />
      <Link role="menuitem" to={`/${slug}/settings`}><Icon name="settings" size={18} /> Project settings</Link>
      <button type="button" role="menuitem" onClick={() => applyTheme(theme === "dark" ? "light" : "dark")}><Icon name={theme === "dark" ? "sun" : "moon"} size={18} /> {theme === "dark" ? "Light look" : "Dark look"}</button>
    </Menu>
  );
}
