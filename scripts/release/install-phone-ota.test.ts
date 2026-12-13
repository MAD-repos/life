import { describe, expect, test as it } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import project from "../../apps/ios/project.yml";
import {
  exportOptionsPlist,
  otaInstallLink,
  otaManifestPlist,
  otaTargetsOf,
  parseChanges,
  parseCliArgs,
  parseOtaTarget,
  publishOtaFeed,
  verifyOtaFeed,
} from "./install-phone-ota";
import type { OtaBuild, OtaEvent } from "./ota-server";
import { otaHandlerOf, otaLandingHtml, statusOf } from "./ota-server";

import { normalizeHexSerial } from "./ota-signing";

it("otaTargetsOf defines the full Life app targets", () => {
  expect(otaTargetsOf("com.example.life").map((t) => t.bundleId)).toEqual([
    "com.example.life",
    "com.example.life.widgets",
    "com.example.life.notification-service",
    "com.example.life.notification-content",
    "com.example.life.watchkitapp",
    "com.example.life.watchkitapp.widgets",
  ]);
});

it("otaTargetsOf covers every transitive target dependency of Life in project.yml", () => {
  const baseBundleId: string = project.settings.base.PHONE_BUNDLE_ID;
  const targets = project.targets as Record<
    string,
    {
      dependencies?: { target?: string }[];
      settings?: { base?: { PRODUCT_BUNDLE_IDENTIFIER?: string } };
      type?: string;
    }
  >;
  const expected = new Set<string>();
  const visit = (name: string) => {
    const spec = targets[name];
    if (!spec) {
      return;
    }
    const rawId = spec.settings?.base?.PRODUCT_BUNDLE_IDENTIFIER;
    // A static framework is linked into its host's binary: no bundle of its own to sign.
    if (rawId && spec.type !== "framework.static") {
      expected.add(rawId.replace("$(PHONE_BUNDLE_ID)", baseBundleId));
    }
    for (const dep of spec.dependencies ?? []) {
      if (dep.target) {
        visit(dep.target);
      }
    }
  };
  visit("Life");
  const actual = otaTargetsOf(baseBundleId).map((t) => t.bundleId);
  expect(actual.toSorted()).toEqual([...expected].toSorted());
});

it("parseCliArgs defaults to Release and accepts debug, port and notes overrides", () => {
  const prod = parseCliArgs([]);
  expect(prod.configuration).toBe("Release");
  expect(prod.port).toBe(8445);

  const prodDebug = parseCliArgs([
    "--debug",
    "--port",
    "9000",
    "--notes",
    "test",
  ]);
  expect(prodDebug.configuration).toBe("Debug");
  expect(prodDebug.port).toBe(9000);
  expect(prodDebug.notes).toBe("test");
});

it("exportOptionsPlist targets manual release-testing with sorted multi-profile mapping", () => {
  const xml = exportOptionsPlist({
    profiles: Object.fromEntries([
      ["com.example.life.widgets", "Life Widgets AdHoc"],
      ["com.example.life", "Life AdHoc"],
    ]),
    teamId: "TEAM123456",
  });
  expect(xml).toContain("<string>release-testing</string>");
  expect(xml).toContain("<string>manual</string>");
  expect(xml).toContain("<string>Apple Distribution</string>");
  expect(xml).toContain("<key>com.example.life</key>");
  expect(xml).toContain("<string>Life AdHoc</string>");
  expect(xml).toContain("<key>com.example.life.widgets</key>");
  expect(xml).toContain("<string>Life Widgets AdHoc</string>");
  expect(xml.indexOf("com.example.life</key>")).toBeLessThan(
    xml.indexOf("com.example.life.widgets</key>")
  );
  expect(xml).toContain("<string>TEAM123456</string>");
});

it("otaManifestPlist escapes XML and includes bundle id, version, and ipa url", () => {
  const xml = otaManifestPlist({
    bundleId: "com.example.life",
    ipaUrl: "https://mac.example.test:8445/Life-1.ipa?a=1&b=2",
    title: 'Life <&> "phone\'s"',
    version: "1.0.20261202.0300",
  });
  expect(xml).toContain(
    "<string>Life &lt;&amp;&gt; &quot;phone&#x27;s&quot;</string>"
  );
  expect(xml).toContain("<string>com.example.life</string>");
  expect(xml).toContain("<string>1.0.20261202.0300</string>");
  expect(xml).toContain(
    "<string>https://mac.example.test:8445/Life-1.ipa?a=1&amp;b=2</string>"
  );
});

it("otaInstallLink encodes the manifest URL inside itms-services", () => {
  expect(
    otaInstallLink("https://mac.example.test:8445/manifest.plist?v=123")
  ).toBe(
    "itms-services://?action=download-manifest&url=https%3A%2F%2Fmac.example.test%3A8445%2Fmanifest.plist%3Fv%3D123"
  );
});

it("otaLandingHtml reads status.json on every show and writes only text", () => {
  const html = otaLandingHtml({
    hint: "Tailscale <only>",
    title: 'Life "phone\'s"',
  });
  expect(html).toContain("Install Life");
  expect(html).toContain('content="Life &quot;phone&#x27;s&quot;"');
  expect(html).toContain("Tailscale &lt;only&gt;");
  expect(html).toContain('fetch("/status.json"');
  expect(html).toContain("visibilitychange");
  expect(html).not.toContain("innerHTML");
});

it("parseChanges keeps tabs inside a subject", () => {
  expect(
    parseChanges("abc1234\t2026-12-06T10:00:00+07:00\tFix\tthe pad\n\n")
  ).toEqual([
    {
      at: "2026-12-06T10:00:00+07:00",
      sha: "abc1234",
      subject: "Fix\tthe pad",
    },
  ]);
});

it("statusOf: lastDownload records the last whole download; an install under way shows until done or stale", () => {
  const latest = { build: "2" } as OtaBuild;
  const now = Date.parse("2026-12-06T10:00:00Z");
  const minute = 60_000;
  const at = (min: number): string =>
    new Date(now - min * minute).toISOString();
  const events: OtaEvent[] = [
    { at: at(60), build: "1", commit: "a", kind: "downloaded" },
    { at: at(1), build: "2", kind: "asked" },
    { at: at(0.5), build: "2", kind: "downloading" },
  ];
  const sending = { sent: 5, total: 10 };
  expect(
    statusOf({ ...latest, build: "3" }, events, now, sending).progress
  ).toBeNull();
  expect(statusOf(latest, events, now, sending)).toEqual({
    lastDownload: { at: at(60), build: "1", commit: "a" },
    latest,
    progress: { at: at(0.5), kind: "downloading", sent: 5, total: 10 },
  });
  expect(statusOf(latest, events, now + 10 * 60_000, null).progress).toBeNull();
  const done: OtaEvent[] = [
    ...events,
    { at: at(0), build: "2", kind: "downloaded" },
  ];
  const status = statusOf(latest, done, now, null);
  expect(status.lastDownload?.build).toBe("2");
  expect(status.progress).toBeNull();
  expect(statusOf(null, [], now, null)).toEqual({
    lastDownload: null,
    latest: null,
    progress: null,
  });
});

const DEFAULT_PORT = 8445;
const statusJson =
  '{"BackendState":"Running","Self":{"DNSName":"my-mac.tailnet.ts.net.","TailscaleIPs":["::1","100.64.0.2"]}}';
const target = parseOtaTarget(statusJson, DEFAULT_PORT);

describe("private phone downloads", () => {
  it("normalizeHexSerial strips leading zeroes and punctuation", () => {
    expect(normalizeHexSerial("00:08:ec:f3")).toBe("8ECF3");
    expect(normalizeHexSerial("08ECF3")).toBe("8ECF3");
  });
  it("pins the self IP only for the private HTTPS name", () => {
    expect(target).toStrictEqual({
      baseUrl: "https://my-mac.tailnet.ts.net:8445",
      resolve: "my-mac.tailnet.ts.net:8445:100.64.0.2",
    });
    expect(() =>
      parseOtaTarget(statusJson.replace("Running", "Stopped"), DEFAULT_PORT)
    ).toThrow("Stopped");
    expect(() =>
      parseOtaTarget(statusJson.replace("DNSName", "Missing"), DEFAULT_PORT)
    ).toThrow("MagicDNS");
    expect(() =>
      parseOtaTarget(
        statusJson.replace("TailscaleIPs", "Missing"),
        DEFAULT_PORT
      )
    ).toThrow("IPv4");
  });

  it("rejects redirected, stale and incomplete downloads", async () => {
    const build = { build: "1", commit: "abc", bytes: 12 };
    const ok = `${JSON.stringify({ latest: build })}\n200`;
    const manifest = `<string>${target.baseUrl}/Life-1.ipa</string>\n200`;
    await Promise.all(
      [
        ["redirect\n302"],
        ["{}\n200"],
        [ok, "wrong\n200", "Content-Length: 12\n200"],
        [ok, manifest, "Content-Length: 11\n200"],
      ].map(async (responses): Promise<void> => {
        await expect(
          verifyOtaFeed(target, build, async () => responses.shift() ?? "")
        ).rejects.toThrow();
      })
    );
  });
});

const noop = (): undefined => undefined;
class PageElement {
  busy = false;
  hidden = false;
  href = "";
  textContent = "";
  classList = {
    toggle: (_: string, isBusy: boolean): void => {
      this.busy = isBusy;
    },
    remove: (): void => {
      this.busy = false;
    },
  };
  getAttribute = (): string => this.href;
  removeAttribute = (): void => {
    this.href = "";
  };
  replaceChildren = noop;
  click: () => void = noop;
  addEventListener = (event: string, action: () => void): void => {
    if (event === "click") {
      this.click = action;
    }
  };
}

interface PageFixture {
  at: string;
  element: (id: string) => PageElement;
  latest: OtaBuild;
  page: { render: (status: object) => boolean; refresh: () => Promise<void> };
}
const fixture = (): PageFixture => {
  const html = otaLandingHtml({ title: "Life", hint: "" });
  const elements = new Map<string, PageElement>();
  const element = (id: string): PageElement => {
    const el = elements.get(id) ?? new PageElement();
    elements.set(id, el);
    return el;
  };
  const at = new Date().toISOString();
  const latest = {
    build: "2",
    commit: "abc",
    bytes: 42,
    installUrl: "itms-services://example",
    builtAt: at,
    changes: [],
  };
  const context = {
    document: { getElementById: element, addEventListener: noop },
    addEventListener: noop,
    setTimeout: (): number => 0,
    clearTimeout: noop,
    AbortController,
    fetch: async (): Promise<{ ok: boolean }> => ({ ok: false }),
  };
  const page: PageFixture["page"] = runInNewContext(
    `${html.split("<script>")[1]?.split("</script>")[0]}\n;({render,refresh})`,
    context
  );
  page.render({ latest });
  return { at, latest, element, page };
};
describe("phone install page", () => {
  it("shows transfer progress only after Install and resets on completion", () => {
    const { latest, element, page } = fixture();
    const install = element("install");
    install.click();
    const at = new Date().toISOString();
    expect(
      page.render({
        latest,
        progress: { at, kind: "downloading", sent: 1, total: 2 },
      })
    ).toBe(true);
    expect(element("progress").textContent).toBe("Downloading 50%");
    expect(
      page.render({ latest, lastDownload: { at, build: latest.build } })
    ).toBe(false);
    expect(element("progress").textContent).toContain("Download complete");
    expect(install.busy).toBe(false);
  });
  it("stops tracking after a cut or a replacement build", () => {
    const { latest, element, page } = fixture();
    const install = element("install");
    install.click();
    const progress = { at: new Date().toISOString(), kind: "cut" };
    expect(page.render({ latest, progress })).toBe(false);
    expect(element("progress").textContent).toContain("stopped");
    install.click();
    expect(
      page.render({
        latest: { ...latest, build: "3", installUrl: "itms-services://new" },
      })
    ).toBe(false);
    expect(install.href).toBe("itms-services://new");
    expect(element("progress").textContent).toBe("");
  });
  it("shared downloads never establish phone state and a failed refresh removes Install", async () => {
    const { at, latest, element, page } = fixture();
    await page.refresh();
    for (const event of [
      { progress: { at, kind: "asked" } },
      { lastDownload: { at, build: "2" } },
    ]) {
      expect(page.render({ latest, ...event })).toBe(false);
      expect(element("state").textContent).toBe("Latest build 2");
      expect(element("install").busy).toBe(false);
      expect(element("install").href).toBe(latest.installUrl);
      expect(element("progress").textContent).toBe("");
    }
    await page.refresh();
    expect(element("install").hidden).toBe(true);
    expect(element("install").href).toBe("");
  });
});

const verifyFixture = async (
  handle: ReturnType<typeof otaHandlerOf>
): Promise<void> => {
  await verifyOtaFeed(
    target,
    { build: "1.2", commit: "abc", bytes: 1000 },
    async (args): Promise<string> => {
      const url = args.at(-1) ?? "";
      if (
        args[args.indexOf("--resolve") + 1] !== target.resolve ||
        args.includes("--insecure") ||
        !url.startsWith(`${target.baseUrl}/`)
      ) {
        throw new Error("Unexpected publication target");
      }
      const headers = new Headers();
      if (args.includes("X-Life-OTA-Probe: 1") && args.includes("--header")) {
        headers.set("X-Life-OTA-Probe", "1");
      }
      const isHead = args.includes("--head");
      const response = await handle(
        new Request(url, { headers, method: isHead ? "HEAD" : "GET" })
      );
      const body = isHead
        ? `Content-Length: ${response.headers.get("content-length")}\r\n`
        : await response.text();
      return `${body}\n${response.status}`;
    }
  );
};

it("otaHandlerOf serves only its routes, logs a whole download, and leaves HEAD unlogged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ota-"));
  writeFileSync(
    join(dir, "manifest.plist"),
    `<string>${target.baseUrl}/Life-1.2.ipa</string>`
  );
  writeFileSync(join(dir, "Life-1.2.ipa"), "x".repeat(1000));
  writeFileSync(
    join(dir, "build.json"),
    JSON.stringify({ build: "1.2", commit: "abc" })
  );
  const eventsPath = join(dir, "events.jsonl");
  const handle = otaHandlerOf({
    eventsPath,
    hint: "",
    ipaPrefix: "Life",
    port: 0,
    publicDir: dir,
    title: "Life",
  });
  const get = (path: string, method = "GET") =>
    handle(new Request(`http://127.0.0.1${path}`, { method }));
  expect((await get("/build.json")).status).toBe(404);
  expect((await get("/Other-1.2.ipa")).status).toBe(404);
  expect((await get("/../secret")).status).toBe(404);
  await verifyFixture(handle);
  expect(await Bun.file(eventsPath).exists()).toBe(false);
  expect((await (await get("/status.json")).json()).progress).toBeNull();
  await get("/manifest.plist", "HEAD");
  await get("/Life-1.2.ipa", "HEAD");
  await (await get("/manifest.plist")).text();
  expect((await (await get("/Life-1.2.ipa")).text()).length).toBe(1000);
  const kinds = readFileSync(eventsPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).kind);
  expect(kinds).toEqual(["asked", "downloading", "downloaded"]);
  const status = await (await get("/status.json")).json();
  expect(status.lastDownload.build).toBe("1.2");
  expect(status.progress).toBeNull();
});

describe("install-phone-ota 13", () => {
  it("phone-ota-restores-previous-feed: a failed verify restores metadata and the previous IPA", async () => {
    const { withScratchDir } = await import("../shared/script-cli");
    await withScratchDir("ota-publish-", async (dir) => {
      const publicDir = join(dir, "public");
      const write = async (folder: string, version: string) => {
        await Bun.write(join(folder, "build.json"), version);
        await Bun.write(join(folder, `${version}.ipa`), version);
      };
      await publishOtaFeed(
        publicDir,
        (stage) => write(stage, "old"),
        async () => undefined
      );
      await expect(
        publishOtaFeed(
          publicDir,
          (stage) => write(stage, "new"),
          (isRestored) =>
            isRestored
              ? Promise.resolve()
              : Promise.reject(new Error("verify failed"))
        )
      ).rejects.toThrow("OTA_ROLLBACK_OK");
      expect(await Bun.file(join(publicDir, "build.json")).text()).toBe("old");
      expect(await Bun.file(join(publicDir, "old.ipa")).text()).toBe("old");
      await publishOtaFeed(
        publicDir,
        (stage) => write(stage, "good"),
        async () => undefined
      );
      expect(
        await Bun.file(join(`${publicDir}.previous`, "old.ipa")).text()
      ).toBe("old");
      const { rm } = await import("node:fs/promises");
      await expect(
        publishOtaFeed(
          publicDir,
          (stage) => write(stage, "failed"),
          async () => {
            await rm(`${publicDir}.previous`, { recursive: true, force: true });
            throw new Error("lost recovery copy");
          }
        )
      ).rejects.toThrow("OTA_RECOVERY_FAILED");
    });
  });
});

describe("install-phone-ota 14", () => {
  it("phone-release-one-way: one delivery entry preserves USB defaults and forwards build arguments", async () => {
    const { phoneDeliveryOf } = await import("./install-phone");
    expect(phoneDeliveryOf(["abc123", "--no-watch"])).toStrictEqual([
      "./install-phone-usb.ts",
      "abc123",
      "--no-watch",
    ]);
    expect(phoneDeliveryOf(["--delivery=ota", "--notes", "new"])).toStrictEqual(
      ["./install-phone-ota.ts", "--notes", "new"]
    );
    expect(phoneDeliveryOf(["--delivery", "testflight"])).toStrictEqual([
      "./testflight.ts",
    ]);
    expect(() => phoneDeliveryOf(["--delivery", "wrong"])).toThrow(
      "delivery must"
    );
  });
});

describe("phone delivery output", () => {
  const adapterFailureCode = 7;
  it("phone-release-forwards-output: install result, diagnostic and exit status reach the caller", async () => {
    const { testWorkspace } = await import("../shared/test-workspace");
    using ws = testWorkspace();
    await Bun.write(
      join(ws.path, "bun"),
      "#!/bin/sh\nprintf 'Install page: https://phone.example.invalid/\\n'\nprintf 'test diagnostic\\n' >&2\nexit 7\n"
    );
    const { chmod } = await import("node:fs/promises");
    await chmod(join(ws.path, "bun"), 0o755);
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "install-phone.ts"),
        "--delivery",
        "ota",
      ],
      {
        env: Object.fromEntries([
          ["HOME", ws.path],
          ["PATH", `${ws.path}:/usr/bin:/bin`],
        ]),
        stdout: "pipe",
        stderr: "pipe",
      }
    );
    const [out, error, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(out).toContain("Install page: https://phone.example.invalid/");
    expect(error).toContain("test diagnostic");
    expect(code).toBe(adapterFailureCode);
  });
});
