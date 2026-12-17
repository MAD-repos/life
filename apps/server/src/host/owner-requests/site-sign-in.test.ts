import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHROME } from "../../core/platform";
import { signInOnSite } from "./site-sign-in";

// A card's site sign-in against a made-up HTTPS site (a self-signed certificate made for the test): real Chrome over
// its pipe, a synthetic account and password. Skipped where Chrome or openssl is missing (hosted Linux runners).

const ACCOUNT = "avery@example.com";
const PASSWORD = "synthetic-Pa55-marker-7f3c";
const CODE = "424242";
const OK = 200;
const FOUND = 302;
const TEST_MS = 60_000;
const OPENSSL = "/usr/bin/openssl";
const IGNORE_CERTS = ["--ignore-certificate-errors"];

const hasTools: boolean =
  CHROME !== undefined &&
  CHROME !== "" &&
  (await Bun.file(CHROME).exists()) &&
  (await Bun.file(OPENSSL).exists());

interface Tls {
  cert: string;
  key: string;
}

/** A self-signed certificate for 127.0.0.1, made for this run. */
const makeTls = async (): Promise<Tls> => {
  const dir = await mkdtemp(join(tmpdir(), "site-sign-in-"));
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  const made = Bun.spawn(
    [
      OPENSSL,
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stderr: "ignore", stdout: "ignore" }
  );
  await made.exited;
  return { cert: await Bun.file(cert).text(), key: await Bun.file(key).text() };
};

const page = (body: string): Response =>
  new Response(`<!doctype html><html><body>${body}</body></html>`, {
    headers: { "content-type": "text/html" },
    status: OK,
  });

const LOGIN = `<form method="post" action="/login"><input name="email" type="email" autocomplete="username"><input name="pw" type="password"><button>Go</button></form>`;
const CODE_FORM = `<form method="post" action="/code"><input name="otp" autocomplete="one-time-code"><button>Go</button></form>`;
const INVOICES = "<p>Invoices</p>";

interface Site {
  posts: string[];
  stop: () => void;
  url: string;
}

/** A made-up site: `/login` signs in with the synthetic account, `/coded` asks a code after, `/away` sends the browser to `elsewhere`. */
const serveSite = (tls: Tls, elsewhere = ""): Site => {
  const posts: string[] = [];
  let isAskingCode = false;
  const answerPost = (pathname: string, body: string): Response => {
    posts.push(body);
    const form = new URLSearchParams(body);
    if (pathname === "/code") {
      return page(form.get("otp") === CODE ? INVOICES : CODE_FORM);
    }
    const isRight =
      form.get("email") === ACCOUNT && form.get("pw") === PASSWORD;
    if (!isRight) {
      return page(`<p>Wrong password</p>${LOGIN}`);
    }
    return page(isAskingCode ? CODE_FORM : INVOICES);
  };
  const server = Bun.serve({
    fetch: async (req: Request): Promise<Response> => {
      const { pathname } = new URL(req.url);
      if (req.method === "POST") {
        return answerPost(pathname, await req.text());
      }
      if (pathname === "/away") {
        return new Response(undefined, {
          headers: { location: `${elsewhere}/login` },
          status: FOUND,
        });
      }
      if (pathname === "/login" || pathname === "/coded") {
        isAskingCode = pathname === "/coded";
      }
      return page(LOGIN);
    },
    hostname: "127.0.0.1",
    port: 0,
    tls,
  });
  return {
    posts,
    stop: (): void => {
      server.stop(true);
    },
    url: `https://127.0.0.1:${server.port}`,
  };
};

/** Signs in to `url` with the synthetic account, the test site's certificate allowed. */
const signIn = (
  url: string,
  password = PASSWORD
): ReturnType<typeof signInOnSite> =>
  signInOnSite({
    account: ACCOUNT,
    chromeArgs: IGNORE_CERTS,
    password,
    url,
  });

describe("a site sign-in's outcomes", () => {
  test(
    "signs in with the right password, refuses a wrong one, and steps through a code",
    async () => {
      // On the Mac the test always runs; a runner without Chrome or openssl skips it.
      expect(hasTools || process.platform !== "darwin").toBe(true);
      if (!hasTools) {
        return;
      }
      const site = serveSite(await makeTls());
      const signedIn = await signIn(`${site.url}/login`);
      await signedIn.session?.close();
      const wrong = await signIn(`${site.url}/login`, "not-the-password");
      const coded = await signIn(`${site.url}/coded`);
      const afterCode = await coded.session?.enterCode(CODE);
      await coded.session?.close();
      site.stop();
      expect([
        signedIn.outcome,
        wrong.outcome,
        coded.outcome,
        afterCode?.outcome,
      ]).toStrictEqual(["signedIn", "failed", "codeNeeded", "signedIn"]);
      expect(wrong.why).not.toContain("not-the-password");
    },
    TEST_MS
  );
});

describe("a site sign-in's destination", () => {
  test(
    "never fills a site the browser was sent to instead, nor a plain http one",
    async () => {
      await expect(
        signInOnSite({ password: PASSWORD, url: "http://example.com/login" })
      ).rejects.toThrow("a sign-in goes only to an https site");
      if (!hasTools) {
        return;
      }
      const tls = await makeTls();
      const elsewhere = serveSite(tls);
      const site = serveSite(tls, elsewhere.url);
      const moved = await signIn(`${site.url}/away`);
      site.stop();
      elsewhere.stop();
      expect(moved.outcome).toBe("unknown");
      expect(moved.session).toBeUndefined();
      expect(elsewhere.posts.join("")).not.toContain("synthetic-Pa55");
      expect(site.posts).toStrictEqual([]);
    },
    TEST_MS
  );
});
