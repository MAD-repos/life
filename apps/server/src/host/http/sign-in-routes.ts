import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { HEADERS, text } from "../connector/connector-http";
import {
  enterCodeByHisWord,
  signInByHisWord,
} from "../owner-requests/sign-in-by-his-word";
import type { Admitted } from "./auth";

// His card's sign-in form (his ruling D1 of 17 Dec 2026): `POST /sign-in` and `POST /sign-in/code`, his phone's app
// only (the `phone` claim), over the Mac link. The body's password and code go to `signInByHisWord` and nowhere else:
// never logged, never echoed, never part of an error. The answer is what the site showed.

const BODY_BYTES = 8192;
const BAD_REQUEST = 400;
const FORBIDDEN = 403;
const CONFLICT = 409;
const TOO_LARGE = 413;
const MAX_FIELD = 512;

const SignInBody = z
  .object({
    account: z.string().min(1).max(MAX_FIELD).optional(),
    cardVersion: z.string().min(1).max(MAX_FIELD),
    password: z.string().min(1).max(MAX_FIELD),
    ref: z.string().min(1).max(MAX_FIELD),
  })
  .strict();
const CodeBody = z
  .object({
    code: z.string().min(1).max(MAX_FIELD),
    ref: z.string().min(1).max(MAX_FIELD),
  })
  .strict();

/** Whether the call is his phone's app: the `phone` claim and no agent. */
const isHisPhone = (c: Context<Admitted>): boolean => {
  const { extra } = c.get("auth");
  return extra?.phone === true && extra.agent === undefined;
};

/** The body as JSON, or undefined when it is not. */
const jsonOf = async (c: Context<Admitted>): Promise<unknown> => {
  const raw = await c.req.text();
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** A refusal's words, Life's own: never the body's secret, scrubbed again should one ever reach them. */
const refusalOf = (error: unknown, secret: string): Response =>
  text(
    (error instanceof Error ? error.message : "not done").replaceAll(
      secret,
      "[hidden]"
    ),
    CONFLICT
  );

/** `POST /sign-in` and `POST /sign-in/code`, his phone's app only. */
const signInRoutes = (): Hono<Admitted> => {
  const limit = bodyLimit({
    maxSize: BODY_BYTES,
    onError: (): Response => text("too large", TOO_LARGE),
  });
  return new Hono<Admitted>()
    .post("/sign-in", limit, async (c: Context<Admitted>) => {
      if (!isHisPhone(c)) {
        return text("his phone's app only", FORBIDDEN);
      }
      const body = SignInBody.safeParse(await jsonOf(c));
      if (!body.success) {
        return text("not a sign-in", BAD_REQUEST);
      }
      try {
        return Response.json(await signInByHisWord(body.data), {
          headers: HEADERS,
        });
      } catch (error: unknown) {
        return refusalOf(error, body.data.password);
      }
    })
    .post("/sign-in/code", limit, async (c: Context<Admitted>) => {
      if (!isHisPhone(c)) {
        return text("his phone's app only", FORBIDDEN);
      }
      const body = CodeBody.safeParse(await jsonOf(c));
      if (!body.success) {
        return text("not a code", BAD_REQUEST);
      }
      try {
        return Response.json(await enterCodeByHisWord(body.data), {
          headers: HEADERS,
        });
      } catch (error: unknown) {
        return refusalOf(error, body.data.code);
      }
    });
};

export { signInRoutes };
