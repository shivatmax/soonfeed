/** The five parts of a day. Pure, no DOM. */
export type PartId = "morning" | "midday" | "late" | "evening" | "night";
export interface DayPart { id: PartId; name: string; from: number; to: number; /** the usual time to post in it */ at: string }
/** Each has a dot in the calendar, --part-<id> in tokens.css. Night runs past midnight: 22 to 29. */
export const PARTS: DayPart[] = [
  { id: "morning", name: "Morning", from: 5, to: 11, at: "08:45" }, { id: "midday", name: "Midday", from: 11, to: 15, at: "12:30" },
  { id: "late", name: "Late afternoon", from: 15, to: 18, at: "17:00" }, { id: "evening", name: "Evening", from: 18, to: 22, at: "19:30" },
  { id: "night", name: "Night", from: 22, to: 29, at: "22:30" },
];
export const partOf = (hour: number): DayPart => PARTS.find((p) => (hour >= p.from && hour < p.to) || (hour + 24 >= p.from && hour + 24 < p.to))!;

/** "18:30" -> 18.5 */
export const hourOf = (clock: string) => { const [h = 0, m = 0] = clock.split(":").map(Number); return h + m / 60; };
