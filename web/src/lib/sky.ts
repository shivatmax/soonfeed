/** The sky: what colour the app is at any hour. Pure maths, no DOM. See docs/DESIGN.md. */
export const INK = "#1b1238", PAPER = "#fff8ec", SUN = "#ffd42e", MOON = "#fff0cf";

type Key = [hour: number, colour: string];
type SkyKey = [hour: number, rings: string[], back: string, front: string];

/* hour, six flat rings (nearest the sun first), back hill, front hill */
const SKY_LIGHT: SkyKey[] = [
  [0,    ["#1e7a7a","#1b6488","#234b8b","#2b3780","#2a2468","#1b1648"], "#1d5a6b", "#0f2f4f"],
  [2.2,  ["#3a5a9e","#37529a","#3a4490","#30387f","#2a2a6c","#1c1a4c"], "#2a4070", "#1a2350"],
  [4.5,  ["#8c3e7e","#6a3f92","#4b4396","#38408c","#2b3076","#201f56"], "#3a2a74", "#221650"],
  [5.99, ["#c2483c","#b03a68","#8a3a8a","#603c9a","#3f4399","#27509a"], "#5a2a78", "#331a5c"],
  [6,    ["#ffd98a","#ffb08a","#ff93a0","#e99ad2","#b9a2f2","#8fa9f5"], "#c95c97", "#7c3c8c"],
  [8.5,  ["#ffeba0","#ffc9a0","#ffa9ae","#e3aeeb","#9fc0fa","#6fb4f7"], "#d987be", "#7450ac"],
  [10.3, ["#fff7be","#ffeca0","#d3c8ff","#a3c3fc","#7dbbfb","#6aa6f7"], "#5ba6e0", "#2560a6"],
  [12,   ["#fff6b8","#bff3dc","#7fe6dd","#4fd0ee","#3db2f7","#5a9cf7"], "#3fc58c", "#0b7458"],
  [14.7, ["#fff3a8","#ffe88a","#d2f2a4","#8adff2","#5db9f7","#4c9cf2"], "#4dc27a", "#12704f"],
  [15.7, ["#ffed96","#ffd35f","#ffc27e","#e9b6ee","#a9a8f8","#52aae6"], "#f0865a", "#6f4a86"],
  [16.7, ["#ffe680","#ffbe45","#ff9a3f","#ff8468","#f98bb0","#63c4cf"], "#e4506e", "#a02c68"],
  [17.99,["#ffc94f","#ff9a3d","#ff7f5c","#f7799a","#d98bd9","#8e9df0"], "#c23a6e", "#742470"],
  [18,   ["#c8401a","#c22b4e","#a3297a","#74309a","#46389a","#264a96"], "#6b2478", "#34155c"],
  [20.5, ["#a12c6b","#7e2c86","#57318f","#383489","#223475","#17265c"], "#3e2480", "#1f1450"],
  [22.3, ["#6b3492","#4b3a94","#3a3d92","#2d3485","#262b70","#191f58"], "#30307e", "#182052"],
  [24,   ["#1e7a7a","#1b6488","#234b8b","#2b3780","#2a2468","#1b1648"], "#1d5a6b", "#0f2f4f"],
];
const SKY_DARK: SkyKey[] = [
  [0,    ["#14625f","#12506e","#1b3b72","#212a68","#1f1a54","#130f38"], "#15475a", "#0b2340"],
  [2.2,  ["#2f4a88","#2d4384","#30387a","#282e6c","#23225a","#17153f"], "#22345e", "#141b42"],
  [4.5,  ["#75306a","#57327c","#3c3680","#2c3276","#212562","#181746"], "#2f2162", "#1a1040"],
  [6,    ["#b8452f","#a93a5c","#86397f","#5f3c8f","#413f8e","#2b4a8c"], "#6a2c70", "#3a1a54"],
  [8.5,  ["#a65a1a","#a8474a","#8a4178","#5b4a99","#33599f","#1f6596"], "#1f6e62", "#10463f"],
  [10.3, ["#9a5d10","#8a4a8c","#5b52a4","#3d5aa8","#2260a4","#1f5a9c"], "#187064", "#0c4640"],
  [12,   ["#16804a","#0b7d70","#0a7193","#1062a8","#1c50a6","#2a4096"], "#127252", "#0a4538"],
  [14.7, ["#3e7e1e","#1a8048","#0b7a7c","#0c6b9a","#1b58a8","#2c479e"], "#1f7048", "#0f4534"],
  [15.7, ["#9a5a00","#8a6010","#6a4a9c","#4f50a4","#3a56a8","#2a54a0"], "#803a4c", "#3c1c48"],
  [16.7, ["#b65000","#bf4412","#b83634","#a12f58","#7a2f78","#1b6470"], "#8a2450", "#4c1440"],
  [18,   ["#b9421a","#b52b48","#982870","#6c2d8e","#40348c","#234388"], "#5c2068", "#2b114a"],
  [20.5, ["#8e2860","#6e2776","#4c2b7e","#312d78","#1d2d66","#13204e"], "#352070", "#190f40"],
  [22.3, ["#592a7e","#403080","#30337e","#262c72","#20245e","#141948"], "#28286c", "#131a46"],
  [24,   ["#14625f","#12506e","#1b3b72","#212a68","#1f1a54","#130f38"], "#15475a", "#0b2340"],
];
/* the ground under the horizon */
const GROUND_LIGHT: Key[] = [[0,"#cfd6f8"],[5,"#ddd0f6"],[6.5,"#ffd9d6"],[8.7,"#ffe0dc"],[10.3,"#dfdcff"],[12,"#c4ecfb"],[14.7,"#cff3e0"],[15.7,"#fff0b8"],[16.7,"#ffddb8"],[18,"#ffd3d8"],[19.5,"#edcff3"],[22,"#d5d2f8"],[24,"#cfd6f8"]];
const GROUND_DARK: Key[] = [[0,"#0e1440"],[5,"#211245"],[6.5,"#381232"],[9,"#2a1640"],[12,"#06283f"],[14.7,"#08302e"],[15.7,"#1f1b45"],[16.7,"#3a1030"],[18,"#34103a"],[19.5,"#2a1044"],[22,"#171346"],[24,"#0e1440"]];
/* one colour per hour, for ribbons, lines and stamps */
const HOUR: Key[] = [[0,"#1e2b74"],[4,"#3b2c86"],[5.6,"#a23c8e"],[6.6,"#ff7f86"],[8.5,"#ffa48f"],[10,"#f7b8c8"],[11,"#8ccbf5"],[12.5,"#3fb8f4"],[14,"#5cd3cf"],[15.2,"#ffcb5c"],[16.7,"#ff9436"],[17.8,"#f8584f"],[19,"#b92f86"],[20.5,"#6e2c94"],[22,"#352c82"],[24,"#1e2b74"]];

export type PartId = "morning" | "midday" | "late" | "evening" | "night";
export interface DayPart { id: PartId; name: string; from: number; to: number; /** the usual time to post in it */ at: string }
/** Five parts of a day. Colours are --part-<id> and --on-part-<id> in tokens.css. Night runs past midnight: 22 to 29. */
export const PARTS: DayPart[] = [
  { id: "morning", name: "Morning", from: 5, to: 11, at: "08:45" }, { id: "midday", name: "Midday", from: 11, to: 15, at: "12:30" },
  { id: "late", name: "Late afternoon", from: 15, to: 18, at: "17:00" }, { id: "evening", name: "Evening", from: 18, to: 22, at: "19:30" },
  { id: "night", name: "Night", from: 22, to: 29, at: "22:30" },
];
export const partOf = (hour: number): DayPart => PARTS.find((p) => (hour >= p.from && hour < p.to) || (hour + 24 >= p.from && hour + 24 < p.to))!;

/** "18:30" -> 18.5 */
export const hourOf = (clock: string) => { const [h = 0, m = 0] = clock.split(":").map(Number); return h + m / 60; };
export const isNight = (hour: number) => hour < 6 || hour >= 18;
/** 0 at the horizon, 1 at the top. The sun does 6 to 18, the moon 18 to 6. */
export const height = (hour: number) => Math.abs(Math.sin(((hour - 6) / 12) * Math.PI));

/* mixing in OKLab keeps the colours between two hours clean */
type Three = [number, number, number];
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Three;
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), unlin = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const toLab = (hex: string): Three => {
  const [r, g, b] = rgb(hex).map(lin) as Three;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromLab = ([L, a, b]: Three) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return "#" + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((c) => Math.round(255 * Math.min(1, Math.max(0, unlin(Math.max(0, c))))).toString(16).padStart(2, "0")).join("");
};
export const mix = (a: string, b: string, t: number) => { const A = toLab(a), B = toLab(b); return fromLab(A.map((v, i) => v + (B[i]! - v) * t) as Three); };
const between = <K extends [number, ...unknown[]]>(keys: K[], h: number): [K, K, number] => {
  let i = 0;
  while (i < keys.length - 2 && h >= keys[i + 1]![0]) i++;
  const a = keys[i]!, b = keys[i + 1]!;
  return [a, b, Math.min(1, Math.max(0, (h - a[0]) / (b[0] - a[0])))];
};

export interface Sky { rings: string[]; back: string; front: string; ground: string; surface: string; sunken: string; on: string; onInverse: string }
export function skyAt(hour: number, dark: boolean): Sky {
  const [a, b, t] = between(dark ? SKY_DARK : SKY_LIGHT, hour), [ga, gb, gt] = between(dark ? GROUND_DARK : GROUND_LIGHT, hour);
  const ground = mix(ga[1], gb[1], gt), on = dark || isNight(hour) ? PAPER : INK;
  return {
    rings: a[1].map((c, i) => mix(c, b[1][i]!, t)), back: mix(a[2], b[2], t), front: mix(a[3], b[3], t), ground,
    surface: dark ? mix(ground, "#a79ae0", 0.17) : "#ffffff", sunken: dark ? mix(ground, "#a79ae0", 0.09) : mix(ground, INK, 0.07),
    on, onInverse: on === INK ? PAPER : INK,
  };
}
export const hourColour = (hour: number) => { const [a, b, t] = between(HOUR, hour); return mix(a[1], b[1], t); };

/** A stretch of hours as flat, hard-edged slabs: a CSS gradient. `hourAt` gives the hour of day at 0..1 along it. */
export function paintHours(hourAt: (f: number) => number, slabs: number, turn: "to right" | "to bottom" = "to right") {
  const n = Math.max(2, Math.round(slabs));
  return `linear-gradient(${turn}, ${Array.from({ length: n }, (_, i) => `${hourColour(hourAt((i + 0.5) / n))} ${((i / n) * 100).toFixed(2)}% ${(((i + 1) / n) * 100).toFixed(2)}%`).join(", ")})`;
}
