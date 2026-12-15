import type { MatterStepNow } from "./matter-steps";

/** Window for revisiting a changed matter policy. */
export const POLICY_LOOKBACK_DAYS = 14;

/** The steps he owes, that a card asks: a task of his (`to_do`), a promise, an item open in his to-do list; never a wait on someone. */
export const OWED_BY_HIM: MatterStepNow["kind"][] = [
  "promise",
  "to_do",
  "todo_item",
];

/** Whether a step of `kind` is one he owes (`OWED_BY_HIM`), whatever record holds it. */
export const isOwedByHim = (kind: string) =>
  (OWED_BY_HIM as readonly string[]).includes(kind);
