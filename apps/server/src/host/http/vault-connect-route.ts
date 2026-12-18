import type { Context } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { HEADERS, text } from "../connector/connector-http";
import type { OpRunner } from "../owner-requests/one-password-op";
import { defaultOpRunner } from "../owner-requests/one-password-op";
import { connectOnePasswordByHisWord } from "../owner-requests/sign-in-by-his-word";
import type { Admitted } from "./auth";
import {
  isHisPhone,
  signInBodyLimit,
  signInJsonOf,
  signInRefusalOf,
} from "./sign-in-routes";

// Isolated D4 Connect route (`POST /vault/1password/connect`): phone-only under D4 option (a) pending owner ruling.
// Kept in its own small module so it can move to a `LOCAL_PORT` Mac setup step cleanly if he picks D4 option (b).
// The token is verified with `op vault list`, written only to `SECRETS.onePassword` (0600) on success, and scrubbed
// from every error.

const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const MAX_TOKEN = 4096;

const ConnectBody = z
  .object({
    token: z.string().min(1).max(MAX_TOKEN),
  })
  .strict();

/** `POST /vault/1password/connect`, his phone's app only (D4 option (a)). */
const vaultConnectRoute = (op: OpRunner = defaultOpRunner): Hono<Admitted> => {
  const limit = signInBodyLimit();
  return new Hono<Admitted>().post(
    "/vault/1password/connect",
    limit,
    async (c: Context<Admitted>) => {
      if (!isHisPhone(c)) {
        return text("his phone's app only", FORBIDDEN);
      }
      const body = ConnectBody.safeParse(await signInJsonOf(c));
      if (!body.success) {
        return text("not a 1Password token", BAD_REQUEST);
      }
      try {
        return Response.json(
          await connectOnePasswordByHisWord(body.data.token, op),
          { headers: HEADERS }
        );
      } catch (error: unknown) {
        return signInRefusalOf(error, body.data.token, body.data.token.trim());
      }
    }
  );
};

export { vaultConnectRoute };
