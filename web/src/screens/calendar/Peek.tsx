import { createPortal } from "react-dom";
import type { Post, Project } from "@/lib/types";
import { postMs } from "@/lib/data";
import { FeedPost } from "@/previews";

/** How the top of the post looks in the feed, beside its card. */
export function Peek({ post, rect, project, now }: { post: Post; rect: DOMRect; project: Project; now: number }) {
  const width = Math.min(360, window.innerWidth - 16);
  const right = rect.right + 8, left = right + width <= window.innerWidth - 8 ? right : rect.left - width - 8;
  return createPortal(
    <div className="cal-peek" role="tooltip" style={{ width, left: Math.max(8, left), top: Math.max(8, Math.min(rect.top, window.innerHeight - 380)) }}>
      <FeedPost platform={post.platform} parts={post.parts} profiles={project.profiles} slug={project.slug} postedMs={postMs(post)} atMs={postMs(post) ?? now} device="phone" foldOnly
        theme={document.documentElement.dataset.theme === "dark" ? "dark" : "light"} />
    </div>, document.body);
}
