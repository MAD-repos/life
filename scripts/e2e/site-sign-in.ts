import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHROME } from "@life/server/src/core/platform";
import { signInOnSite } from "@life/server/src/host/owner-requests/site-sign-in";

// Life's sign-in browser end to end: real Chrome over its pipe against a made-up HTTPS site (a self-signed certificate
// made for this run), a synthetic account and password. A real browser and socket, so it is a proof run by hand, never
// a unit test (scripts/gates/real-time-in-tests.test.ts). Usage: `bun run e2e:sign-in` on a Mac with Chrome.

const ACCOUNT = "avery@example.com";
const PASSWORD = "synthetic-Pa55-marker-7f3c";
const CODE = "424242";
const OK = 200;
const FOUND = 302;
const OPENSSL = "/usr/bin/openssl";
const IGNORE_CERTS = ["--ignore-certificate-errors"];

const hasTools: boolean =
  CHROME !== undefined &&
  (await Bun.file(CHROME).exists()) &&
  (await Bun.file(OPENSSL).exists());
if (!hasTools) {
  throw new Error(`needs Chrome and ${OPENSSL} on this Mac`);
}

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

/** Fails the proof with what was seen when `seen` is not `want`. */
const expectSame = (what: string, seen: unknown, want: unknown): void => {
  if (JSON.stringify(seen) !== JSON.stringify(want)) {
    throw new Error(
      `${what}: saw ${JSON.stringify(seen)}, want ${JSON.stringify(want)}`
    );
  }
};

const proveOutcomes = async (tls: Tls): Promise<void> => {
  const site = serveSite(tls);
  const signedIn = await signIn(`${site.url}/login`);
  await signedIn.session?.close();
  const wrong = await signIn(`${site.url}/login`, "not-the-password");
  const coded = await signIn(`${site.url}/coded`);
  const afterCode = await coded.session?.enterCode(CODE);
  await coded.session?.close();
  site.stop();
  expectSame(
    "outcomes",
    [signedIn.outcome, wrong.outcome, coded.outcome, afterCode?.outcome],
    ["signedIn", "failed", "codeNeeded", "signedIn"]
  );
  expectSame(
    "a wrong password in its reason",
    wrong.why?.includes("not-the-password") === true,
    false
  );
};

const proveDestination = async (tls: Tls): Promise<void> => {
  const elsewhere = serveSite(tls);
  const site = serveSite(tls, elsewhere.url);
  const moved = await signIn(`${site.url}/away`);
  site.stop();
  elsewhere.stop();
  expectSame(
    "a moved sign-in",
    [moved.outcome, moved.session === undefined],
    ["unknown", true]
  );
  expectSame(
    "the password elsewhere",
    elsewhere.posts.join("").includes("synthetic-Pa55"),
    false
  );
  expectSame("posts to the card's site", site.posts, []);
};

const RUN_TLS: Tls = await makeTls();
await proveOutcomes(RUN_TLS);
await proveDestination(RUN_TLS);
process.stdout.write(
  "site sign-in: signedIn, failed, codeNeeded then signedIn; a moved sign-in filled nothing\n"
);
