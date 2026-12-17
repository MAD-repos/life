import { describe, expect, test } from "bun:test";
import { signInOnSite } from "./site-sign-in";

// Real Chrome against a made-up HTTPS site is a proof run by hand: `bun run e2e:sign-in` (scripts/e2e/site-sign-in.ts).

describe("a site sign-in's destination", () => {
  test("never signs in to a plain http site", async () => {
    await expect(
      signInOnSite({
        password: "synthetic-Pa55",
        url: "http://example.com/login",
      })
    ).rejects.toThrow("a sign-in goes only to an https site");
  });
});
