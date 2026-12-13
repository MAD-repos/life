import { describe, expect, it } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type { OtaBuild, OtaEvent } from "./ota-server";
import { otaHandlerOf, otaLandingHtml, statusOf } from "./ota-server";

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const STALE_MINUTES = 10;
const HALF_MINUTE = 0.5;
const SAMPLE_SENT = 5;
const SAMPLE_TOTAL = 10;
const SAMPLE_BYTES = 42;
const IPA_BYTES = 1000;
const HTTP_NOT_FOUND = 404;

const noop = (): undefined => undefined;

class PageElement {
  busy = false;
  hidden = false;
  href = "";
  textContent = "";
  classList = {
    remove: (): void => {
      this.busy = false;
    },
    toggle: (_: string, isBusy: boolean): void => {
      this.busy = isBusy;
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
  page: { refresh: () => Promise<void>; render: (status: object) => boolean };
}

const sampleBuild = (build: string, at: string): OtaBuild => ({
  build,
  builtAt: at,
  bytes: SAMPLE_BYTES,
  changes: [],
  commit: "abc",
  installUrl: "itms-services://example",
});

const makePageFixture = (): PageFixture => {
  const html = otaLandingHtml({ hint: "", title: "Life" });
  const elements = new Map<string, PageElement>();
  const element = (id: string): PageElement => {
    const el = elements.get(id) ?? new PageElement();
    elements.set(id, el);
    return el;
  };
  const at = new Date().toISOString();
  const latest = sampleBuild("2", at);
  const context = {
    AbortController,
    addEventListener: noop,
    clearTimeout: noop,
    document: { addEventListener: noop, getElementById: element },
    fetch: async (): Promise<{ ok: boolean }> => ({ ok: false }),
    setTimeout: (): number => 0,
  };
  const page: PageFixture["page"] = runInNewContext(
    `${html.split("<script>")[1]?.split("</script>")[0]}\n;({render,refresh})`,
    context
  );
  page.render({ latest });
  return { at, element, latest, page };
};

const setupHandlerFixture = async (): Promise<{
  eventsPath: string;
  req: (path: string, init?: RequestInit) => Promise<Response>;
}> => {
  const dir = await mkdtemp(join(tmpdir(), "ota-server-"));
  await Promise.all([
    Bun.write(
      join(dir, "manifest.plist"),
      "<string>https://my-mac.tailnet.ts.net:8445/Life-1.2.ipa</string>"
    ),
    Bun.write(join(dir, "Life-1.2.ipa"), "x".repeat(IPA_BYTES)),
    Bun.write(
      join(dir, "build.json"),
      JSON.stringify({ build: "1.2", commit: "abc" })
    ),
  ]);
  const eventsPath = join(dir, "events.jsonl");
  const handle = otaHandlerOf({
    eventsPath,
    hint: "",
    ipaPrefix: "Life",
    port: 0,
    publicDir: dir,
    title: "Life",
  });
  return {
    eventsPath,
    req: (path: string, init?: RequestInit): Promise<Response> =>
      Promise.resolve(handle(new Request(`http://127.0.0.1${path}`, init))),
  };
};

describe("ota-server html and status", (): void => {
  it("otaLandingHtml reads status.json on every show and writes only text", (): void => {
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

  it("statusOf records active progress and clears on build mismatch or staleness", (): void => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    const at = (min: number): string =>
      new Date(now - min * MINUTE_MS).toISOString();
    const latest = sampleBuild("2", at(0));
    const events: OtaEvent[] = [
      { at: at(HOUR_MINUTES), build: "1", commit: "a", kind: "downloaded" },
      { at: at(1), build: "2", kind: "asked" },
      { at: at(HALF_MINUTE), build: "2", kind: "downloading" },
    ];
    const sending = { sent: SAMPLE_SENT, total: SAMPLE_TOTAL };
    expect(
      statusOf({ ...latest, build: "3" }, events, now, sending).progress
    ).toBeNull();
    expect(statusOf(latest, events, now, sending)).toStrictEqual({
      lastDownload: { at: at(HOUR_MINUTES), build: "1", commit: "a" },
      latest,
      progress: {
        at: at(HALF_MINUTE),
        kind: "downloading",
        sent: SAMPLE_SENT,
        total: SAMPLE_TOTAL,
      },
    });
    expect(
      statusOf(latest, events, now + STALE_MINUTES * MINUTE_MS, null).progress
    ).toBeNull();
  });

  it("statusOf clears progress on completion and handles empty builds", (): void => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    const at = new Date(now).toISOString();
    const latest = sampleBuild("2", at);
    const status = statusOf(
      latest,
      [{ at, build: "2", kind: "downloaded" }],
      now,
      null
    );
    expect(status.lastDownload?.build).toBe("2");
    expect(status.progress).toBeNull();
    expect(statusOf(null, [], now, null)).toStrictEqual({
      lastDownload: null,
      latest: null,
      progress: null,
    });
  });
});

describe("ota-server page and routes", (): void => {
  it("shows transfer progress only after Install and resets on completion", (): void => {
    const { element, latest, page } = makePageFixture();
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
      page.render({ lastDownload: { at, build: latest.build }, latest })
    ).toBe(false);
    expect(element("progress").textContent).toContain("Download complete");
    expect(install.busy).toBe(false);
  });

  it("stops tracking after a cut or a replacement build", (): void => {
    const { element, latest, page } = makePageFixture();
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

  it("shared downloads never establish phone state and a failed refresh removes Install", async (): Promise<void> => {
    const { at, element, latest, page } = makePageFixture();
    const assertIdle = (event: object): void => {
      expect(page.render({ ...event, latest })).toBe(false);
      expect(element("state").textContent).toBe("Latest build 2");
      expect(element("install").busy).toBe(false);
      expect(element("install").href).toBe(latest.installUrl);
      expect(element("progress").textContent).toBe("");
    };
    await page.refresh();
    assertIdle({ progress: { at, kind: "asked" } });
    assertIdle({ lastDownload: { at, build: "2" } });
    await page.refresh();
    expect(element("install").hidden).toBe(true);
    expect(element("install").href).toBe("");
  });
});

describe("ota-server routes", (): void => {
  it("otaHandlerOf rejects unknown routes and skips probe and HEAD events", async (): Promise<void> => {
    const { eventsPath, req } = await setupHandlerFixture();
    expect((await req("/build.json")).status).toBe(HTTP_NOT_FOUND);
    expect((await req("/Other-1.2.ipa")).status).toBe(HTTP_NOT_FOUND);
    expect((await req("/../secret")).status).toBe(HTTP_NOT_FOUND);
    await req("/manifest.plist", { headers: { "X-Life-OTA-Probe": "1" } });
    await req("/manifest.plist", { method: "HEAD" });
    await req("/Life-1.2.ipa", { method: "HEAD" });
    expect(await Bun.file(eventsPath).exists()).toBe(false);
  });

  it("otaHandlerOf logs a full download and exposes lastDownload in status.json", async (): Promise<void> => {
    const { eventsPath, req } = await setupHandlerFixture();
    await (await req("/manifest.plist")).text();
    expect(await (await req("/Life-1.2.ipa")).text()).toHaveLength(IPA_BYTES);
    const kinds = (await Bun.file(eventsPath).text())
      .trim()
      .split("\n")
      .map((line: string): string => JSON.parse(line).kind);
    expect(kinds).toStrictEqual(["asked", "downloading", "downloaded"]);
    const status: { lastDownload: { build: string }; progress: unknown } =
      await (await req("/status.json")).json();
    expect(status.lastDownload.build).toBe("1.2");
    expect(status.progress).toBeNull();
  });
});
