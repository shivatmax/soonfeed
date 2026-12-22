import { NavLink, Navigate, useParams } from "react-router";
import { useSlug } from "@/lib/data";
import { Icon } from "@/ui";
import Evidence from "./Evidence";
import Files from "./Files";
import Make from "./make/Make";
import Memory from "./Memory";
import "./library.css";

const TABS = { files: ["Files", Files, "image"], make: ["Make", Make, "star"], memory: ["Memory", Memory, "ideas"], evidence: ["Evidence", Evidence, "search"] } as const;

export default function Library() {
  const slug = useSlug(), { tab = "files" } = useParams();
  if (!(tab in TABS)) return <Navigate to={`/${slug}/library`} replace />;
  const [, Tab] = TABS[tab as keyof typeof TABS];
  return (
    <div className="lib">
      <nav className="lib-tabs" aria-label="Library sections">
        {Object.entries(TABS).map(([key, [label, , icon]]) => (
          <NavLink key={key} to={`/${slug}/library/${key}`} aria-current={key === tab ? "page" : undefined} className={`lib-tab-${key} ${key === tab ? "on" : ""}`}><span><Icon name={icon} size={18} /></span>{label}</NavLink>
        ))}
      </nav>
      <Tab />
    </div>
  );
}
