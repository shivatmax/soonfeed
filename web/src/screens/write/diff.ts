/** A word-level difference: what was taken out of `before` and what was put in to make `after`. */
export interface Bit { op: "same" | "out" | "in"; text: string }
const words = (s: string) => s.match(/\s+|[\p{L}\p{N}\p{M}'’]+|[^\s\p{L}\p{N}\p{M}'’]+/gu) ?? [];

export function wordDiff(before: string, after: string): Bit[] {
  const a = words(before), b = words(after), out: Bit[] = [];
  const add = (op: Bit["op"], text: string) => { const l = out[out.length - 1]; if (l?.op === op) l.text += text; else if (text) out.push({ op, text }); };
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e);
  add("same", a.slice(0, s).join(""));
  if (x.length * y.length > 4e6) { add("out", x.join("")); add("in", y.join("")); } // too long to compare word by word
  else {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { add("same", x[i]!); i++; j++; }
      else if (i < x.length && (j >= y.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) add("out", x[i++]!);
      else add("in", y[j++]!);
    }
  }
  add("same", a.slice(a.length - e).join(""));
  return out;
}
