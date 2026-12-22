/** Where the arrow keys go. A column is a day; it holds its lanes' post ids, top to bottom. */
export type Columns = number[][][];
export type Arrow = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

export function nextFocus(columns: Columns, id: number, key: Arrow): number | null {
  for (const [c, lanes] of columns.entries()) {
    for (const [l, lane] of lanes.entries()) {
      const i = lane.indexOf(id);
      if (i < 0) continue;
      if (key === "ArrowUp" || key === "ArrowDown") {
        const flat = lanes.flat();
        return flat[flat.indexOf(id) + (key === "ArrowUp" ? -1 : 1)] ?? null;
      }
      const step = key === "ArrowLeft" ? -1 : 1;
      const beyond = columns.filter((_, n) => (step < 0 ? n < c : n > c));
      if (step < 0) beyond.reverse();
      // the same lane first, then anything
      const same = beyond.find((col) => col[l]?.length)?.[l];
      if (same) return same[Math.min(i, same.length - 1)]!;
      return beyond.find((col) => col.flat().length)?.flat()[0] ?? null;
    }
  }
  return null;
}
