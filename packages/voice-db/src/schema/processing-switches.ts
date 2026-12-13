import { clock } from "@life/server/src/core/clock";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { boolean, instant } from "./columns";

// Who transcribes a block: ElevenLabs Scribe whole, or the speech service with Scribe for the turns
// it routes (route-turns.ts). The owner's switch picks it; a job keeps the one it was sent with.
export const transcribers = ["scribe", "speech"] as const;
// The language mode, the owner's `transcriber` switch: `scribe`, `speech`, or `local` (the speech
// service alone, nothing routed to Scribe: every language heard is within its set).
export const transcriberChoices = [...transcribers, "local"] as const;
export const macEngines = ["claude", "codex"] as const;
export type MacEngine = (typeof macEngines)[number];

// The owner's switches, one row (switches.ts). Transcription: audio to ElevenLabs and voices to
// apps/identity. AI: summaries on the Mac. Off, that work waits. No row: `switches.ts` DEFAULTS.
export const processingSwitches = sqliteTable("processing_switches", {
  ai: boolean("ai").notNull(),
  // Retained for existing databases. No longer read as a processing choice.
  dictationHeard: text("dictation_heard", { enum: ["mac", "instant"] })
    .notNull()
    .default("mac"),
  engine: text("engine", { enum: macEngines }).notNull().default("claude"),
  id: integer("id").primaryKey().default(1),
  // Minutes the Pendant's audio may wait on the phone before the server asks the owner to open
  // the app (latency.ts); 0 is off. Its default is `switches.ts` DEFAULTS.
  openAppAfterMinutes: integer("open_app_after_minutes").notNull(),
  transcriber: text("transcriber", { enum: transcriberChoices })
    .notNull()
    .default("scribe"),
  transcription: boolean("transcription").notNull(),
  updatedAt: instant("updated_at").notNull().$defaultFn(clock),
});
