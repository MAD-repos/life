import { createRoute, z } from "@hono/zod-openapi";
import type { Services } from "../services";
import type { Said } from "../transcribe/index";
import { composerDictation, fieldDictation } from "../transcribe/index";
import {
  ApiError,
  invalidShortOgg,
  json,
  router,
  ShortOggBody,
  shortOggLimit,
  shortOggRefusals,
  shortOggSecondsOf,
} from "./common";

const NOT_KEPT = { "Cache-Control": "no-store" };
const STATUS = {
  identity_busy: 503,
  invalid_audio: 400,
  transcription_failed: 502,
} as const;

const FIELD_DESCRIPTION =
  "A field's dictation from the phone (Ogg Opus, at most 10 minutes): its words, heard ahead of " +
  "all other work. Where a speech service is set it hears the dictation, and Scribe the turns it " +
  "routes as Thai by where the owner is now; with no speech service set (Windows, or speaker " +
  "recognition off) all of it goes to Scribe. The voice server keeps no audio and no words, only " +
  "operational events (its length, route, billable seconds, turns left unheard and Scribe's " +
  "outcome). ElevenLabs keeps what Scribe is sent (all of it, or the Thai turns, with vocabulary " +
  "hints that can name people) under its ordinary retention; zero retention is enterprise-only. " +
  "The words are whole or not given. 503 when the speech service is busy, or transcription is " +
  "off, or the words need Scribe while its credits are out or no slot frees: nothing was billed. " +
  "502 when Scribe failed or left any routed turn without words: the owner says it again. " +
  "The device token only.";

export function dictationRoutes({
  config,
  db,
  worker,
}: Pick<Services, "config" | "db" | "worker">) {
  const field = fieldDictation({ config, db, worker });
  const composer = composerDictation({ config, db });
  const routes = router();
  for (const path of [
    "/dictation/composer",
    "/dictation/transcript",
  ] as const) {
    const isComposer = path === "/dictation/composer";
    const hearOnce = isComposer ? composer : field;

    routes.openapi(
      createRoute({
        description: isComposer
          ? "Life composer. Local Parakeet only. Unsupported or unidentified speech returns empty text. No cloud fallback. Device token only."
          : FIELD_DESCRIPTION,
        method: "post",
        middleware: [shortOggLimit] as const,
        path,
        request: {
          body: ShortOggBody,
        },
        responses: {
          200: json(
            z.object({ text: z.string() }).openapi("DictationWords"),
            "Its words; empty when nothing was heard"
          ),
          ...shortOggRefusals,
          502: json(ApiError, "Some of its words are missing: say it again"),
          503: json(ApiError, "Not now, nothing billed: say it again"),
        },
      }),
      async (c) => {
        const since = performance.now();
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        const seconds = shortOggSecondsOf(bytes);
        const said: Said =
          seconds === null
            ? invalidShortOgg
            : await hearOnce(bytes, seconds, since);
        if ("text" in said) {
          return c.json({ text: said.text }, 200, NOT_KEPT);
        }
        return c.json(said, STATUS[said.error], NOT_KEPT);
      }
    );
  }
  return routes;
}
