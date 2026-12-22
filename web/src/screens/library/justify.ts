/** Rows that fill the width with every picture at its own shape: nothing is cropped. */
export interface Placed { index: number; width: number; height: number }

export function justify(ratios: number[], width: number, target: number, gap: number): Placed[][] {
  const rows: Placed[][] = [];
  let start = 0, sum = 0;
  const close = (end: number, last: boolean) => {
    const n = end - start, fit = (width - gap * (n - 1)) / sum;
    const height = last ? Math.min(target, fit) : fit; // a short last row is not stretched
    rows.push(ratios.slice(start, end).map((r, i) => ({ index: start + i, width: r * height, height })));
    start = end;
    sum = 0;
  };
  if (width <= 0) return rows;
  ratios.forEach((r, i) => {
    sum += r;
    if (sum * target + gap * (i - start) >= width) close(i + 1, false);
  });
  if (start < ratios.length) close(ratios.length, true);
  return rows;
}

/** A tile's shape. Very wide or very tall files are letterboxed inside a calmer tile, never cut. */
export const ratioOf = (a: { kind: string; width: number | null; height: number | null }) =>
  a.width && a.height ? Math.min(3, Math.max(0.45, a.width / a.height)) : a.kind === "video" ? 16 / 9 : a.kind === "pdf" ? 0.77 : 1;

/** Where an arrow key goes from tile `from`. */
export function neighbour(rows: Placed[][], from: number, key: string, gap: number): number {
  const flat = rows.flat();
  if (key === "ArrowLeft") return Math.max(0, from - 1);
  if (key === "ArrowRight") return Math.min(flat.length - 1, from + 1);
  const r = rows.findIndex((row) => row.some((p) => p.index === from));
  const to = rows[r + (key === "ArrowUp" ? -1 : 1)];
  if (r < 0 || !to) return from;
  const middles = (row: Placed[]) => row.map((p, i) => ({ index: p.index, x: row.slice(0, i).reduce((s, q) => s + q.width + gap, 0) + p.width / 2 }));
  const x = middles(rows[r]!).find((m) => m.index === from)!.x;
  return middles(to).reduce((best, m) => (Math.abs(m.x - x) < Math.abs(best.x - x) ? m : best)).index;
}
