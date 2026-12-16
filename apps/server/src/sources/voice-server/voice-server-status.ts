import { z } from "zod";
import { isTimeZone } from "../../core/time-zone";
import { call, voiceServerMissing } from "./voice-server-call";

/** Absent-or-null string fields in voice-server and Gmail API payload shapes. */
export const looseString = () => z.string().nullish();

/** What Life reads of the voice server's `GET /status/live`: the Pendant and the phone as last reported, every field may be absent or null. */
export const VoiceServerStatus = z.object({
  pendant: z
    .object({
      batteryPercent: z.number().nullish(),
      connection: looseString(),
      knownAt: looseString(),
      recording: looseString(),
      recordingKnownAt: looseString(),
    })
    .nullish(),
  phoneHeartbeat: z
    .object({
      backlog: z.object({ pages: z.number().nullish() }).nullish(),
      build: z
        .object({
          appBuild: looseString(),
          executableUUID: looseString(),
        })
        .nullish(),
      focus: z.boolean().nullish(),
      observedAt: looseString(),
      onCall: z.boolean().nullish(),
      timeZone: looseString(),
    })
    .nullish(),
});
export const readVoiceServerStatus = async () =>
  VoiceServerStatus.parse(await call("/status/live", { timeoutS: 15 }));

/**
 * The phone's zone, from its newest heartbeat; null when the voice server is not set up or that heartbeat names no zone Intl
 * knows. Throws when the voice server can't be read.
 */
export async function readPhoneZone() {
  if (voiceServerMissing()) {
    return null;
  }
  const beat = (await readVoiceServerStatus()).phoneHeartbeat;
  return beat?.timeZone && isTimeZone(beat.timeZone) ? beat.timeZone : null;
}
