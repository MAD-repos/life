import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The install page's server (`install-phone-ota.ts` copies this file beside its `config.json` and runs it under
// launchd): the page, the manifest, the build's .ipa, and `status.json`, what the page shows. It sees what an iPhone
// does with an install: the manifest read once he taps Install (`asked`), the .ipa sent (`downloading`), then all of it
// (`downloaded`, the last step it can see; iOS installs it after). Standalone: it imports nothing of the repo.

export interface OtaBuild {
  build: string;
  builtAt: string;
  bytes: number;
  changes: { at: string; sha: string; subject: string }[];
  commit: string;
  installUrl: string;
  notes?: string;
}

export interface OtaEvent {
  at: string;
  build: string;
  commit?: string;
  kind: "asked" | "cut" | "downloaded" | "downloading";
}

export interface OtaStatus {
  /** Last complete transfer to any client. Only iOS knows whether installation succeeded. */
  lastDownload: { at: string; build: string; commit?: string } | null;
  latest: OtaBuild | null;
  /** The install under way: its last step, when, and how much of the .ipa went. */
  progress: {
    at: string;
    kind: OtaEvent["kind"];
    sent?: number;
    total?: number;
  } | null;
}

/** An install's steps older than this are over, whatever the last one was. */
const PROGRESS_MS = 5 * 60 * 1000;

/** The install page: a shell whose script reads `status.json` each time it shows, so a page kept on the home screen
 * always tells the latest build, its changes and the current transfer after a tap. */
export function otaLandingHtml(opts: { hint: string; title: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="${Bun.escapeHTML(opts.title)}">
  <title>${Bun.escapeHTML(opts.title)}</title>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: -apple-system, system-ui, sans-serif; margin: 0; padding: max(32px, env(safe-area-inset-top)) 20px 32px; }
    main { max-width: 400px; margin: 0 auto; }
    h1 { font-size: 24px; margin: 0 0 4px; }
    .state { font-weight: 600; margin: 0 0 4px; }
    a.install[hidden] { display: none; }
    .meta { opacity: 0.65; font-size: 13px; line-height: 1.5; margin: 0 0 20px; font-variant-numeric: tabular-nums; }
    .notes { background: color-mix(in srgb, currentColor 8%, transparent); border-radius: 12px; padding: 12px 14px; font-size: 14px; margin: 0 0 20px; }
    a.install { display: block; text-align: center; padding: 15px 20px; border-radius: 14px; background: #111; color: #fff; text-decoration: none; font-weight: 600; font-size: 17px; }
    a.install.busy { opacity: 0.6; }
    @media (prefers-color-scheme: dark) { a.install { background: #fff; color: #111; } }
    .progress { font-size: 14px; min-height: 20px; margin: 10px 0 24px; text-align: center; }
    h2 { font-size: 15px; margin: 0 0 8px; }
    ul { list-style: none; padding: 0; margin: 0; font-size: 14px; line-height: 1.4; }
    li { padding: 8px 0; border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    li small { display: block; opacity: 0.55; font-variant-numeric: tabular-nums; }
    .hint { opacity: 0.55; font-size: 12px; margin-top: 20px; }
  </style>
</head>
<body>
  <main>
    <h1>${Bun.escapeHTML(opts.title)}</h1>
    <p class="state" id="state">Checking…</p>
    <p class="meta" id="meta"></p>
    <p class="notes" id="notes" hidden></p>
    <a class="install" id="install" hidden>Install ${Bun.escapeHTML(opts.title)}</a>
    <p class="progress" id="progress"></p>
    <h2 id="changesTitle"></h2>
    <ul id="changes"></ul>
    <p class="hint">${Bun.escapeHTML(opts.hint)}</p>
  </main>
  <script>${OTA_PAGE_SCRIPT}</script>
</body>
</html>
`;
}

/** The page's script: plain text into the page (never HTML), the poll fast while an install runs, slow otherwise. */
const OTA_PAGE_SCRIPT = `
const $ = (id) => document.getElementById(id);
let tappedAt = 0;
let timer = 0;
const ago = (at) => {
  const s = Math.round((Date.now() - Date.parse(at)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
};
let revision = 0;
function unavailable(message) {
  tappedAt = 0;
  $("state").textContent = message;
  $("install").hidden = true;
  $("install").removeAttribute("href");
  $("install").classList.remove("busy");
  $("notes").hidden = true;
  $("changes").replaceChildren();
  for (const id of ["meta", "changesTitle", "progress"]) $(id).textContent = "";
  return false;
}
function render(status) {
  const {latest, lastDownload} = status;
  if (!latest) return unavailable("No build yet");
  if ($("install").getAttribute("href") !== latest.installUrl) tappedAt = 0;
  $("state").textContent = "Latest build " + latest.build;
  $("meta").textContent = latest.commit + " · " + (latest.bytes / 1048576).toFixed(1) + " MB · built " + ago(latest.builtAt);
  $("notes").hidden = !latest.notes;
  $("notes").textContent = latest.notes || "";
  $("install").href = latest.installUrl;
  $("install").hidden = false;
  const changes = latest.changes.slice(0, 10);
  $("changesTitle").textContent = changes.length ? "Latest changes" : "";
  $("changes").replaceChildren(...changes.map((c) => {
    const li = document.createElement("li");
    li.textContent = c.subject;
    const when = document.createElement("small");
    when.textContent = c.sha + " · " + ago(c.at);
    li.append(when);
    return li;
  }));
  const afterTap = (event) => tappedAt && event && Date.parse(event.at) >= tappedAt;
  const p = afterTap(status.progress) ? status.progress : null;
  let line = "";
  if (tappedAt && Date.now() - tappedAt > 300000) {
    tappedAt = 0;
    line = "Check your Home Screen for Life.";
  } else if (p && p.kind === "cut") {
    tappedAt = 0;
    line = "The download stopped. Tap Install again.";
  } else if (p && p.kind === "downloading") {
    line = "Downloading" + (p.total ? " " + Math.floor((100 * (p.sent || 0)) / p.total) + "%" : "…");
  } else if (p) line = "Download requested…";
  else if (afterTap(lastDownload) && lastDownload.build === latest.build) {
    tappedAt = 0;
    line = "Download complete. Check your Home Screen for Life.";
  } else if (tappedAt && Date.now() - tappedAt > 45000) {
    line = "No download detected. Tap Install again.";
    tappedAt = 0;
  } else if (tappedAt) line = "Waiting for the download…";
  $("progress").textContent = line;
  $("install").classList.toggle("busy", Boolean(tappedAt));
  return Boolean(tappedAt);
}
async function refresh() {
  const request = ++revision;
  clearTimeout(timer);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let busy = false;
  try {
    const res = await fetch("/status.json", { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error();
    const status = await res.json();
    if (request !== revision) return;
    busy = render(status);
  } catch {
    if (request !== revision) return;
    unavailable("Can’t reach the Mac. Retrying…");
  } finally {
    clearTimeout(timeout);
  }
  timer = setTimeout(refresh, busy ? 1500 : 30000);
}
$("install").addEventListener("click", () => { tappedAt = Date.now(); $("progress").textContent = "Waiting for the download…"; refresh(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
addEventListener("pageshow", refresh);
refresh();
`;

export function statusOf(
  latest: OtaBuild | null,
  events: OtaEvent[],
  now: number,
  sending: { sent: number; total: number } | null
): OtaStatus {
  const done = events.findLast((e) => e.kind === "downloaded");
  const last = events.at(-1);
  const isUnderWay =
    last !== undefined &&
    last.build === latest?.build &&
    last.kind !== "downloaded" &&
    (sending !== null || now - Date.parse(last.at) < PROGRESS_MS);
  return {
    lastDownload: done
      ? { at: done.at, build: done.build, commit: done.commit }
      : null,
    latest,
    progress: isUnderWay
      ? { at: last.at, kind: last.kind, ...(sending ?? {}) }
      : null,
  };
}

export interface OtaConfig {
  eventsPath: string;
  hint: string;
  ipaPrefix: string;
  port: number;
  publicDir: string;
  title: string;
}

/** The server's one handler: the page, its status, the manifest and the build's .ipa; anything else is not found. */
export function otaHandlerOf(
  config: OtaConfig
): (req: Request) => Response | Promise<Response> {
  const page = otaLandingHtml(config);
  const ipa = new RegExp(`^/${config.ipaPrefix}-[0-9.]+\\.ipa$`);
  const noStore = { "cache-control": "no-store" };
  /** The .ipa being sent now; a newer send takes its place. */
  let sending: { sent: number; total: number } | null = null;

  const readLatest = (): OtaBuild | null => {
    const path = join(config.publicDir, "build.json");
    return existsSync(path)
      ? (JSON.parse(readFileSync(path, "utf8")) as OtaBuild)
      : null;
  };
  const readEvents = (): OtaEvent[] =>
    existsSync(config.eventsPath)
      ? readFileSync(config.eventsPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as OtaEvent)
      : [];
  const note = (kind: OtaEvent["kind"]) => {
    const latest = readLatest();
    const event: OtaEvent = {
      at: new Date().toISOString(),
      build: latest?.build ?? "",
      commit: latest?.commit,
      kind,
    };
    appendFileSync(config.eventsPath, `${JSON.stringify(event)}\n`);
  };

  /** The .ipa as a stream that counts what went, noting when all of it did or the iPhone hung up. Only the newest
   * send moves the progress and its notes. */
  const counted = (file: Blob): ReadableStream<Uint8Array> => {
    const reader = file.stream().getReader();
    const transfer = { sent: 0, total: file.size };
    sending = transfer;
    note("downloading");
    const end = (kind: OtaEvent["kind"]) => {
      if (sending !== transfer) {
        return;
      }
      sending = null;
      note(kind);
    };
    return new ReadableStream({
      cancel() {
        end("cut");
        reader.cancel().catch(() => undefined);
      },
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          end("downloaded");
          controller.close();
          return;
        }
        transfer.sent += value.byteLength;
        controller.enqueue(value);
      },
    });
  };

  const serveIpa = async (path: string, isHead: boolean): Promise<Response> => {
    const file = Bun.file(join(config.publicDir, path.slice(1)));
    if (!(await file.exists())) {
      return new Response("not found\n", { status: 404 });
    }
    return new Response(isHead ? null : counted(file), {
      headers: {
        ...noStore,
        "content-length": String(file.size),
        "content-type": "application/octet-stream",
      },
    });
  };

  return (req) => {
    const path = new URL(req.url).pathname;
    const isHead = req.method === "HEAD";
    if (path === "/health") {
      return new Response("ok\n");
    }
    if (path === "/" || path === "/index.html") {
      return new Response(page, {
        headers: { ...noStore, "content-type": "text/html; charset=utf-8" },
      });
    }
    if (path === "/status.json") {
      return Response.json(
        statusOf(readLatest(), readEvents(), Date.now(), sending),
        { headers: noStore }
      );
    }
    if (path === "/manifest.plist") {
      if (!isHead && req.headers.get("X-Life-OTA-Probe") !== "1") {
        note("asked");
      }
      return new Response(Bun.file(join(config.publicDir, "manifest.plist")), {
        headers: {
          ...noStore,
          "content-type": "application/xml; charset=utf-8",
        },
      });
    }
    if (ipa.test(path)) {
      return serveIpa(path, isHead);
    }
    return new Response("not found\n", { status: 404 });
  };
}

if (import.meta.main) {
  const config = JSON.parse(
    readFileSync(join(import.meta.dir, "config.json"), "utf8")
  ) as OtaConfig;
  Bun.serve({
    fetch: otaHandlerOf(config),
    hostname: "127.0.0.1",
    port: config.port,
  });
}
