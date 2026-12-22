import type { State } from "./types";

/** The words people see. "Planned" on purpose: nothing goes out by itself until it is handed over. */
export const STATE_WORD: Record<State, string> = {
  idea: "Option", draft: "Draft", needs: "Needs you", approved: "Approved", planned: "Planned", handed_over: "Handed over", posted: "Posted", missed: "Missed", skipped: "Set aside",
};
export const SITE = { linkedin: "LinkedIn", x: "X" } as const;
