import { Command } from "cmdk";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { tinykeys } from "tinykeys";
import { usePosts, useSlug } from "@/lib/data";
import { STATE_WORD } from "@/lib/states";
import { fmtDay } from "@/lib/time";
import { Icon, type IconName, IconButton, PlatformMark } from "@/ui";
import "./palette.css";

const PLACES: [to: string, icon: IconName, name: string][] = [["today", "today", "Today"], ["calendar", "calendar", "Calendar"], ["drafts", "drafts", "Drafts"], ["then", "then", "Feed: see it on a later day"], ["ideas", "ideas", "Ideas"], ["campaigns", "campaigns", "Campaigns"], ["library", "library", "Library"], ["settings", "settings", "Settings"]];

/** ⌘K: find a post by any word in it, or go somewhere. */
export function CommandPalette() {
  const [open, setOpen] = useState(false), slug = useSlug(), go = useNavigate(), posts = usePosts();
  useEffect(() => tinykeys(window, { "$mod+k": (e) => { e.preventDefault(); setOpen((o) => !o); } }), []);
  const jump = (to: string) => { setOpen(false); go(`/${slug}/${to}`); };
  return (
    <>
      <button type="button" className="btn quiet top-search" aria-label="Search (⌘K)" title="Search (⌘K)" onClick={() => setOpen(true)}><Icon name="search" size={20} /><span>Search</span><kbd>⌘K</kbd></button>
      <Command.Dialog open={open} onOpenChange={setOpen} label="Search" className="palette" overlayClassName="palette-back" filter={(value, search) => (search.toLowerCase().split(/\s+/).every((w) => value.includes(w)) ? 1 : 0)}>
        <div className="palette-top">
          <Icon name="search" />
          <Command.Input placeholder="Find a post or a page" />
          <IconButton label="Close" onClick={() => setOpen(false)}><Icon name="close" /></IconButton>
        </div>
        <Command.List>
          <Command.Empty>No post has those words.</Command.Empty>
          <Command.Group heading="Go to">{PLACES.map(([to, icon, name]) => <Command.Item key={to} value={`go ${name.toLowerCase()}`} onSelect={() => jump(to)}><Icon name={icon} size={20} />{name}</Command.Item>)}</Command.Group>
          <Command.Group heading="Posts">{posts.data?.map((p) => (
            <Command.Item key={p.id} value={`${p.id} ${p.title} ${p.platform} ${STATE_WORD[p.state]} ${p.parts.map((x) => x.text).join(" ")}`.toLowerCase()} onSelect={() => jump(`write/${p.id}`)}>
              <PlatformMark platform={p.platform} />
              <span className="palette-words"><span className="t">{p.title}</span><span className="small muted">{STATE_WORD[p.state]}{p.local_date ? `, ${fmtDay(p.local_date)}` : ""}</span></span>
            </Command.Item>))}</Command.Group>
        </Command.List>
      </Command.Dialog>
    </>
  );
}
