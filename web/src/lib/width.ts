import { useLayoutEffect, useState } from "react";

/** How wide an element is, kept up to date. Give the first value to its `ref`. `fallback` stands in until it is measured. */
export function useWidth(fallback: number) {
  const [el, setEl] = useState<HTMLElement | null>(null), [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, width || fallback] as const;
}
