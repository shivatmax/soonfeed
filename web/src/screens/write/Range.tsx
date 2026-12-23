/** From your own numbers: what posts like a planned one got, or what this one did. Never part of the preview. */
import { useQuery } from "@tanstack/react-query";
import { api, projectPath } from "@/lib/api";
import { useSlug } from "@/lib/data";
import type { Post } from "@/lib/types";
import { happened, type Result } from "../today/After";

interface Got { range: { low: number; high: number; n: number; age: string } | null; result: Result | null }

export function Range({ post }: { post: Post }) {
  const slug = useSlug(), out = post.status === "published";
  const { data } = useQuery({
    queryKey: ["p", slug, "range", post.id, post.version], enabled: out || !!post.scheduled_at,
    queryFn: () => api<Got>(projectPath(slug, `/posts/${post.id}/range`)),
  });
  const range = data?.range, result = data?.result;
  if (!range && !result) return null;
  const views = range && (range.low === range.high ? range.low.toLocaleString("en-GB") : `${range.low.toLocaleString("en-GB")} to ${range.high.toLocaleString("en-GB")}`);
  return (
    <section className="write-card write-card-in" aria-label={range ? "From your numbers" : "How it did"}>
      <h2>{range ? "From your numbers" : "How it did"}</h2>
      {range && <><p>Posts like this one got {views} views ({range.n} posts).</p><p className="small muted">Your own past numbers at {range.age}. Not a promise.</p></>}
      {result && <>{result.tests && <p>Tried: {result.tests}</p>}{happened(result).map((line) => <p key={line} className="small">{line}</p>)}</>}
    </section>
  );
}
