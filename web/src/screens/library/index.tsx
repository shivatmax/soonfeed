import { useState } from "react";
import { NavLink, Navigate, useParams } from "react-router";
import { useSlug } from "@/lib/data";
import { PageHead } from "@/shell/PageHead";
import Evidence from "./Evidence";
import Files from "./Files";
import { HeadSlot } from "./head";
import Make from "./make/Make";
import Memory from "./Memory";
import "./library.css";

const TABS = { 
  files: ["Files", Files, "Every picture, video and PDF your posts can use."],
  make: ["Make", Make, "Make a card, a picture or a video for your posts."],
  memory: ["Memory", Memory, "Plain text your writer reads before every draft."],
  evidence: ["Evidence", Evidence, "Saved research, with its numbers and its source."],
 } as const;

export default function Library() {
  const slug = useSlug(), { tab = "files" } = useParams(), [slot, setSlot] = useState<HTMLElement | null>(null);
  if (!(tab in TABS)) return <Navigate to={`/${slug}/library`} replace />;
  const [, Tab, lead] = TABS[tab as keyof typeof TABS];
  return (
    <div className="lib">
      <PageHead title="Library" lead={lead}><div className="lib-acts" ref={setSlot} /></PageHead>
      <nav className="lib-tabs" aria-label="Library sections">
        {Object.entries(TABS).map(([key, [label]]) => (
          <NavLink key={key} to={`/${slug}/library/${key}`} aria-current={key === tab ? "page" : undefined} className={key === tab ? "on" : ""}>{label}</NavLink>
        ))}
      </nav>
      {slot && <HeadSlot.Provider value={slot}><Tab /></HeadSlot.Provider>}
    </div>
  );
}
