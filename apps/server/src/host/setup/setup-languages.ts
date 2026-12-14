import { z } from "zod";
import { SECOND } from "../../core/clock";
import { readOpenRouterKey } from "../../core/secret";
import { settings } from "../../core/settings";
import { ME } from "../../records/people-file";
import { voiceServerMissing } from "../../sources/voice-server/voice-server-call";
import { changeDirectoryEntry } from "../acts/change-directory-entry";
import { hostPlatform } from "../platform/host-platform";
import { reconcileVoiceSwitches } from "../processes/voice-switches";
import { changeSetting } from "../settings/settings-gate";
import { setupLanguageCodesOf, setupLanguageModeOf } from "./computer";

/** The setup tap's labels, before anything is written or allowed through Windows' setup door. */
export function parseSetupLanguages(text: string): string[] {
  const names = z
    .array(z.string().min(1))
    .min(1)
    .max(100)
    .parse(JSON.parse(text));
  const codes = setupLanguageCodesOf(names);
  if (names.some((name, i) => name !== "Other" && codes[i] === undefined)) {
    throw new Error("Unknown setup language.");
  }
  return names;
}

/**
 * Setup's explicit language and transcription choice: writes real language codes via the directory's one writer
 * (never Other), stores the explicit `voice.transcriber` choice (`local`, `hybrid` on capable Macs with non-local
 * languages, or `mai` on incapable computers) after requiring a configured OpenRouter key for cloud choices, then
 * starts/refreshes voice and reconciles switches. Rolls back the stored choice if voice fails to start or answer.
 */
export async function setupLanguages(
  text: string,
  displayedMode: string,
  startVoice: () => Promise<number>,
  opts: { capable?: boolean; windows?: boolean } = {}
) {
  const names = parseSetupLanguages(text);
  const capable = opts.capable ?? hostPlatform.isCapableHere();
  const windows = opts.windows ?? hostPlatform.windows;
  const mode = setupLanguageModeOf(names, capable);
  if (mode !== displayedMode) {
    throw new Error(
      "Transcription settings changed. Review your languages and try again."
    );
  }
  if (mode !== "local" && !readOpenRouterKey()) {
    throw new Error("Connect OpenRouter first to use cloud transcription.");
  }
  const said = `Setup languages: ${names.join(", ")}`;
  const languages = [
    ...new Set(
      setupLanguageCodesOf(names).filter((code) => code !== undefined)
    ),
  ];
  if (languages.length > 0) {
    await changeDirectoryEntry({
      action: "edit",
      id: ME,
      kind: "person",
      languages,
      said,
    });
  }
  const previousTranscriber = settings().voice?.transcriber ?? null;
  const revertTranscriber = async () => {
    try {
      await changeSetting(
        [{ key: "voice.transcriber", value: previousTranscriber }],
        `${said} (reverted)`,
        "setup",
        { by: "tap" }
      );
    } catch {
      // Best-effort rollback if voice failed to start or answer.
    }
  };
  await changeSetting(
    [{ key: "voice.transcriber", value: mode }],
    said,
    "setup",
    { by: "tap" }
  );
  const exitCode = await startVoice();
  if (exitCode !== 0) {
    await revertTranscriber();
    return exitCode;
  }
  const synced = await reconcileVoiceSwitches(settings(), {
    capable,
    tries: windows ? 1 : 5,
    waitMs: SECOND,
  });
  if (!(windows || synced || voiceServerMissing())) {
    await revertTranscriber();
    throw new Error("The voice server is not answering.");
  }
  return 0;
}
