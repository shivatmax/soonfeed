import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { tinykeys } from "tinykeys";

/** A place for words, numbers or a choice, which has its own keys. */
export const isField = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.("input:not([type=radio]):not([type=checkbox]):not([type=range]), textarea, select, [contenteditable=true]");
/** True while someone types, so single letters stay letters. */
export const isTyping = (e: Event) => isField(e.target) || !!document.querySelector("dialog[open]");

/** App-wide keys: G then a letter to go somewhere, T for the future, . for now. */
export function useShortcuts(slug: string) {
  const go = useNavigate(), { pathname } = useLocation();
  useEffect(() => {
    let sinceG = 0; // "g t" must not also run "t"
    const on = (fn: () => void) => (e: KeyboardEvent) => { if (!isTyping(e) && !e.repeat) { e.preventDefault(); fn(); } };
    const to = (p: string) => on(() => { sinceG = 0; go(`/${slug}/${p}`); });
    const then = pathname.startsWith(`/${slug}/then`);
    return tinykeys(window, {
      g: (e) => { if (!isTyping(e)) sinceG = Date.now(); },
      "g t": to("today"), "g i": to("ideas"), "g c": to("calendar"), "g p": to("campaigns"), "g l": to("library"),
      t: on(() => { if (Date.now() - sinceG > 1000) go(then ? `/${slug}/today` : `/${slug}/then`); }),
      ".": on(() => { if (then) go(`/${slug}/then`, { replace: true }); }),
    });
  }, [go, pathname, slug]);
}
