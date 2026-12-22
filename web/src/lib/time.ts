/** Wall-clock times in a named zone. Posts keep "21:30 in Kolkata"; the UTC moment is worked out from it. */
const parts = (ms: number, tz: string) => {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(ms)) o[p.type] = p.value;
  return o as { year: string; month: string; day: string; hour: string; minute: string; second: string };
};
const offsetMs = (ms: number, tz: string) => {
  const p = parts(ms, tz);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
};

/** "2026-01-05", "21:30", zone -> epoch ms, or null for a time the clocks skip. A time that happens twice means the first. */
export function wallToMs(date: string, time: string, tz: string): number | null {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(wall)) return null;
  for (const guess of [wall - offsetMs(wall - 864e5, tz), wall - offsetMs(wall + 864e5, tz)]) {
    if (localTime(guess, tz) === time && localDate(guess, tz) === date) return guess;
  }
  return null;
}
export const localDate = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
export const localTime = (ms: number, tz: string) => { const p = parts(ms, tz); return `${p.hour}:${p.minute}`; };

/** Day arithmetic on "YYYY-MM-DD", free of zones and clock changes. */
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
/** Monday of that week. */
export const weekStart = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

const day = (o: Intl.DateTimeFormatOptions) => (date: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(Date.parse(`${date}T00:00:00Z`));
export const fmtDay = day({ weekday: "short", day: "numeric", month: "short" });
export const fmtDayLong = day({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const fmtWeekday = day({ weekday: "short" });
export const fmtDayMonth = day({ day: "numeric", month: "short" });
export const fmtMonth = day({ month: "long", year: "numeric" });
export const fmtMoment = (ms: number, tz: string) => `${fmtDay(localDate(ms, tz))} ${localTime(ms, tz)}`;
/** "Kolkata", for saying which zone a time is in. */
/** Some browsers still list cities under their old names. */
const RENAMED: Record<string, string> = { "Asia/Calcutta": "Asia/Kolkata", "Asia/Saigon": "Asia/Ho_Chi_Minh", "Asia/Katmandu": "Asia/Kathmandu", "Asia/Rangoon": "Asia/Yangon", "Europe/Kiev": "Europe/Kyiv" };
export const modernZone = (z: string) => RENAMED[z] ?? z;
/** The zone this browser is in. */
export const myZone = () => modernZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
export const zoneCity = (tz: string) => (modernZone(tz).split("/").pop() ?? tz).replace(/_/g, " ");

/** How the platforms print a post's age. */
export function age(postMs: number, atMs: number, platform: "linkedin" | "x", tz?: string): string {
  const m = Math.floor((atMs - postMs) / 6e4);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  const d = Math.floor(m / 1440);
  if (platform === "x") {
    const p = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz }).format(postMs);
    return d < 7 ? `${d}d` : p;
  }
  if (d < 7) return `${d}d`;
  if (d < 30) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}yr`;
}
