/** The soft sky behind the app: which colours an hour has, and where the sun and moon stand. Pure, no DOM. */
export type Hex = string;
/** Sky from top to horizon, then the two hills. */
export type Tones = [top: Hex, middle: Hex, low: Hex, far: Hex, near: Hex];

const LIGHT: [hour: number, tones: Tones][] = [
  [0, ["#d3d8f3", "#e1e4f7", "#eef0fa", "#dcdff2", "#d3d8ee"]],
  [4.5, ["#d6d8f3", "#e6e2f5", "#f3eef7", "#e0dff1", "#d7d8ed"]],
  [6.5, ["#dfdcf5", "#fae3e4", "#fdf1e4", "#f3e2e2", "#ead8de"]],
  [9, ["#d5ebfb", "#e9f5fc", "#fbf7ed", "#e2f0de", "#d5e8d6"]],
  [12.5, ["#cde8fc", "#e4f3fd", "#f6fafc", "#dcf0de", "#cee7d4"]],
  [16, ["#d5e8f9", "#f6f0e4", "#fdf4e4", "#edeacf", "#e2e1c4"]],
  [18.5, ["#e0d4f0", "#fbdcd2", "#fee9d6", "#f3d9d6", "#ead0d6"]],
  [20.5, ["#d6d3f0", "#e6ddf3", "#f5ecf4", "#dfd9ee", "#d7d1ea"]],
];
const DARK: [hour: number, tones: Tones][] = [
  [0, ["#10131f", "#141826", "#181c28", "#1a1f2e", "#151a27"]],
  [4.5, ["#121524", "#181a2a", "#1d1d2b", "#1f2030", "#191b29"]],
  [6.5, ["#1a1a2e", "#282032", "#2c232d", "#2c2430", "#231d29"]],
  [9, ["#13202d", "#172631", "#1c272e", "#1b2a2a", "#162324"]],
  [12.5, ["#122434", "#162a38", "#1a2a34", "#1a2d2e", "#152627"]],
  [16, ["#15212f", "#1f2730", "#28282b", "#292a27", "#212321"]],
  [18.5, ["#1f1a30", "#2e2031", "#33252d", "#30232e", "#271d28"]],
  [20.5, ["#151529", "#1c1a2e", "#221e2e", "#221f31", "#1b1928"]],
];

const mix = (a: Hex, b: Hex, t: number): Hex => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
const day = (hour: number) => ((hour % 24) + 24) % 24;

export function skyAt(hour: number, dark: boolean): Tones {
  const keys = dark ? DARK : LIGHT, h = day(hour), next = keys.findIndex(([at]) => at > h);
  const [from, a] = keys[next === -1 ? keys.length - 1 : next - 1]!, [to, b] = next === -1 ? [24, keys[0]![1]] as const : keys[next]!;
  return a.map((c, i) => mix(c, b[i]!, (h - from) / (to - from))) as Tones;
}

export interface Orb { /** 0 at the left end of its way, 1 at the right. */ along: number; /** 0 at the horizon, 1 at its highest. */ up: number; /** Fades in and out near the horizon. */ seen: number }
const RISE = 5.5, SET = 19.5;
const orb = (along: number): Orb => {
  const t = Math.min(1, Math.max(0, along)), up = Math.sin(Math.PI * t);
  return { along: t, up, seen: Math.min(1, up * 3) };
};
export const sunAt = (hour: number) => orb((day(hour) - RISE) / (SET - RISE));
export const moonAt = (hour: number) => { const h = day(hour); return orb(((h < 12 ? h + 24 : h) - SET) / (24 - SET + RISE)); };
