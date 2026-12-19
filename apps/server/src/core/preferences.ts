import { z } from "zod";

// His preferences: how soon Life asks, pushes, wakes and adds, each a setting (`wire/settings/setting-definitions.ts`) changed
// through `changeSetting` (`null` puts one back to its default). Only Life's pacing: a safety rule (the send guard,
// a send only as the exact draft he tapped, what leaves the Mac) is never one.

const FIELDS = {
  /** A step he owes asks him (blocks his inbox) from this many days before its due day (`askOfStep`). */
  askWithinDays: z.number().int().min(0).max(30),
  /** The most to-do items the auto-add permission adds in one of his days (`autoAddRefusal`); 0 pauses it. */
  autoAddDaily: z.number().int().min(0).max(20),
  /** The popup reminder on Life's appointments, minutes before (`appointmentDraft`); 0 is none. */
  calendarReminderMinutes: z.number().int().min(0).max(1440),
  /** How near its deadline an agent's card is never held for a better moment (`gateVerdictOf`). */
  cardDeadlineMarginHours: z.number().int().min(0).max(48),
  /** The longest an agent's card is held for a better moment (`gateVerdictOf`), and how soon a deadline pushes a card that asked no push. */
  cardMaxHoldHours: z.number().int().min(0).max(72),
  /** How long after an agent's turn an event (not his answer) may wake it again, and the longest a burst of events waits (`nextWakeOf`). */
  eventWakeGapMinutes: z.number().int().min(0).max(240),
  /** The least impact a matter needs to interrupt him; below it, quiet (`matterGateOf`). Uncertain stays quiet. */
  minInterruptImpact: z.enum(["low", "medium", "high"]),
  /** How long an agent's card is held when the moment is not right ("not now", `holdsWantedOf`), at most `cardMaxHoldHours`. */
  notNowHoldHours: z.number().int().min(0).max(72),
  /** How long a wake on his own promise waits for him to do it himself (`isOwnPromiseWaitingOf`); 0 wakes at once. */
  ownPromiseWaitHours: z.number().int().min(0).max(72),
  /** A card's push is time-sensitive this many hours before its deadline (`pushLevelOf`); 0 never by deadline alone. */
  urgentWithinHours: z.number().int().min(0).max(48),
  /** How long new events must be quiet before they wake an agent (`nextWakeOf`); a wait's filter may ask longer (`settle_seconds`). */
  wakeSettleSeconds: z.number().int().min(0).max(600),
};

/** As `settings.json` holds them: a key left out is its default, never written (`PREFERENCE_DEFAULTS`). */
export const Preferences = z.object(FIELDS).partial().strict();
export type Preferences = z.infer<typeof Preferences>;

export const PREFERENCE_DEFAULTS: Required<Preferences> = {
  askWithinDays: 3,
  autoAddDaily: 3,
  calendarReminderMinutes: 30,
  cardDeadlineMarginHours: 3,
  cardMaxHoldHours: 12,
  eventWakeGapMinutes: 10,
  minInterruptImpact: "medium",
  notNowHoldHours: 3,
  ownPromiseWaitHours: 3,
  urgentWithinHours: 3,
  wakeSettleSeconds: 60,
};
