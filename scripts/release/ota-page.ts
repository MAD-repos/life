// The install page (copied beside the page's server, `ota-server.ts`): one screen that says where his iPhone stands
// against the newest build and carries an install from tap to the app's own first report. Its state is `installViewOf`,
// pure and tested; the page's script embeds it as written and only draws what it returns. Life's look: black and
// cream, DM Sans for display, quiet fills, no borders (`assets/brand/tokens.css`, the `life-design` skill).

type InstallTone = "busy" | "flag" | "ok" | "quiet";

interface InstallAction {
  href: string;
  label: string;
  primary: boolean;
}

/** A build his phone reported running (its heartbeat) and when. */
interface PhoneReport {
  build: string;
  seenAt: string;
}

interface PageChange {
  at: string;
  sha: string;
  subject: string;
}

interface PageBuild {
  build: string;
  builtAt: string;
  bytes: number;
  changes: PageChange[];
  commit: string;
  installUrl: string;
  notes?: string;
}

interface PageStatus {
  lastDownload?: { at: string; build: string; commit?: string } | null;
  latest?: PageBuild | null;
  /** The build his phone last reported running (its heartbeat), "none" before any; absent when the voice server could not be read. */
  phone?: PhoneReport | "none";
  progress?: {
    at: string;
    kind: "asked" | "cut" | "downloaded" | "downloading";
    sent?: number;
    total?: number;
  } | null;
}

/** What the page shows about the install, all of it decided here. */
interface InstallView {
  /** The button: an install link, or none while one runs. */
  action?: InstallAction;
  detail: string;
  /** The button's fill, 0 to 1, while the .ipa goes; none when nothing goes. */
  fill?: number;
  /** Whether the page should look again soon (an install under way). */
  isLive: boolean;
  title: string;
  tone: InstallTone;
}

// Everything below up to `agoOf` runs in the page too: PAGE_SCRIPT embeds these constants and functions as written,
// so each stays plain, self-contained JavaScript once its types are stripped.
const BUILD_NUMBER =
  /^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})\.(?<hour>\d{2})(?<minute>\d{2})$/u;
const SECOND_MS = 1000;
const NO_START_MS = 45_000;
const OPEN_NUDGE_MS = 180_000;
const FOLLOW_MS = 1_800_000;
const PERCENT = 100;
const MEGABYTE = 1_048_576;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
const ASKING_DETAIL = "Tap Install on the alert if your iPhone shows one.";

/** When a build was made (`YYYYMMDD.HHMM`, UTC), in ms; 0 for any other build. */
const buildInstantOf = (build: string): number => {
  const groups = BUILD_NUMBER.exec(build)?.groups;
  if (!groups) {
    return 0;
  }
  const { year, month, day, hour, minute } = groups;
  return Date.parse(`${year}-${month}-${day}T${hour}:${minute}:00Z`);
};

/** A build number (`YYYYMMDD.HHMM`, UTC: `core/clock.ts`'s `buildNumber`) as when it was made, in the reader's
 * own time and words ("16 Dec, 19:32"); any other build as written. */
const buildLabelOf = (build: string): string => {
  const at = buildInstantOf(build);
  if (at === 0 || Number.isNaN(at)) {
    return build;
  }
  return new Date(at).toLocaleString("en-GB", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
  });
};

/** "3 changes", "1 change" or "" for the listed changes made after `build` (none when its time is unknown). */
const changesSinceOf = (latest: PageBuild, build: string): string => {
  const since = buildInstantOf(build);
  const count =
    since === 0
      ? 0
      : latest.changes.filter((c) => Date.parse(c.at) > since).length;
  if (count === 0) {
    return "";
  }
  return `${count} change${count === 1 ? "" : "s"}`;
};

/** An event's instant in ms, 0 for none. */
const instantOf = (iso: string | undefined): number =>
  iso === undefined || iso === "" ? 0 : Date.parse(iso);

const installActionOf = (
  latest: PageBuild,
  label: string,
  isPrimary: boolean
): InstallAction => ({ href: latest.installUrl, label, primary: isPrimary });

const quietViewOf = (
  title: string,
  detail: string,
  tone: InstallTone = "quiet"
): InstallView => ({ detail, isLive: false, title, tone });

const busyViewOf = (
  title: string,
  detail: string,
  fill?: number
): InstallView => ({ detail, fill, isLive: true, title, tone: "busy" });

const megabytesOf = (bytes: number): string => (bytes / MEGABYTE).toFixed(1);

/** The .ipa on its way, with its share once its size is known. */
const downloadingViewOf = (sent: number, total: number): InstallView => {
  const share = total > 0 ? sent / total : 0;
  return busyViewOf(
    `Downloading ${Math.floor(share * PERCENT)}%`,
    total > 0
      ? `${megabytesOf(sent)} of ${megabytesOf(total)} MB`
      : "Your iPhone is fetching the app",
    share
  );
};

/** The server's last step of an install followed now, if one is. */
const eventViewOf = (
  status: PageStatus,
  latest: PageBuild,
  tappedAt: number,
  now: number
): InstallView | undefined => {
  const event = status.progress;
  if (!event || instantOf(event.at) < now - FOLLOW_MS) {
    return undefined;
  }
  if (event.kind === "downloading") {
    return downloadingViewOf(event.sent ?? 0, event.total ?? 0);
  }
  if (event.kind === "asked") {
    return busyViewOf("Starting the download", ASKING_DETAIL, 0);
  }
  if (event.kind !== "cut" || instantOf(event.at) < tappedAt) {
    return undefined;
  }
  return {
    ...quietViewOf(
      "Download stopped",
      "The download stopped before the end. Nothing changed on your iPhone.",
      "flag"
    ),
    action: installActionOf(latest, "Try again", true),
  };
};

/** After a recent download of the newest build: installed once his phone reports it, else waiting on iOS or him. */
const downloadedViewOf = (
  status: PageStatus,
  latest: PageBuild,
  now: number
): InstallView | undefined => {
  const downloaded = status.lastDownload;
  if (
    downloaded?.build !== latest.build ||
    now - instantOf(downloaded.at) >= FOLLOW_MS
  ) {
    return undefined;
  }
  const { phone } = status;
  if (
    typeof phone === "object" &&
    phone.build === latest.build &&
    instantOf(phone.seenAt) >= instantOf(downloaded.at)
  ) {
    return {
      ...quietViewOf("Installed", "Your iPhone reported the new build.", "ok"),
      action: installActionOf(latest, "Reinstall", false),
    };
  }
  const isLate = now - instantOf(downloaded.at) > OPEN_NUDGE_MS;
  return busyViewOf(
    isLate ? "Open Life to finish" : "Installing",
    isLate
      ? "Open Life once so it can report the new build."
      : "iOS is putting the new build in place."
  );
};

/** Where his phone stands when no install is under way. */
const phoneViewOf = (
  latest: PageBuild,
  phone: PageStatus["phone"]
): InstallView => {
  if (phone === undefined) {
    return {
      ...quietViewOf(
        "Ready to install",
        "Your iPhone's current build is unknown right now."
      ),
      action: installActionOf(latest, "Install", true),
    };
  }
  if (phone === "none") {
    return {
      ...quietViewOf("Not installed", "Life hasn't heard from this iPhone."),
      action: installActionOf(latest, "Install Life", true),
    };
  }
  if (phone.build === latest.build) {
    return {
      ...quietViewOf("Up to date", "Your iPhone runs the newest build.", "ok"),
      action: installActionOf(latest, "Reinstall", false),
    };
  }
  if (phone.build > latest.build) {
    return {
      ...quietViewOf(
        "Ahead of this page",
        "Your iPhone runs a newer build than this page offers."
      ),
      action: installActionOf(latest, "Install this build", false),
    };
  }
  const changes = changesSinceOf(latest, phone.build);
  return {
    ...quietViewOf(
      "Update ready",
      changes === ""
        ? "Newer than your iPhone's build."
        : `${changes} since your iPhone's build.`
    ),
    action: installActionOf(latest, "Update", true),
  };
};

/**
 * Where his phone stands, from the server's status (none when unreachable), when he last tapped Install (0 for never)
 * and the time now. An install is followed from his tap or the server's own events: asked, downloading, downloaded;
 * then installed once his phone reports the new build after the download, or a nudge to open Life when it has not yet.
 */
const installViewOf = (
  status: PageStatus | undefined,
  tappedAt: number,
  now: number
): InstallView => {
  if (status === undefined) {
    return {
      ...quietViewOf(
        "Can't reach your Mac",
        "This page comes from your Mac over Tailscale. Check that both are online.",
        "flag"
      ),
      action: { href: "/", label: "Try again", primary: true },
    };
  }
  const { latest } = status;
  if (!latest) {
    return quietViewOf(
      "No build yet",
      "A build appears here as soon as main changes the app."
    );
  }
  const isAsking = tappedAt !== 0 && now - tappedAt < NO_START_MS;
  return (
    eventViewOf(status, latest, tappedAt, now) ??
    downloadedViewOf(status, latest, now) ??
    (isAsking
      ? busyViewOf("Asking your iPhone", ASKING_DETAIL, 0)
      : phoneViewOf(latest, status.phone))
  );
};

/** "3 min ago", "2 h ago", "4 d ago", "just now". */
const agoOf = (iso: string, now: number): string => {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / SECOND_MS));
  if (seconds < SECONDS_PER_MINUTE) {
    return "just now";
  }
  if (seconds < SECONDS_PER_HOUR) {
    return `${Math.round(seconds / SECONDS_PER_MINUTE)} min ago`;
  }
  if (seconds < SECONDS_PER_DAY) {
    return `${Math.round(seconds / SECONDS_PER_HOUR)} h ago`;
  }
  return `${Math.round(seconds / SECONDS_PER_DAY)} d ago`;
};

/** What the page's script holds of the above, in order: the constants, then the functions, as written. */
const EMBEDDED_CONSTANTS: [string, number | string][] = [
  ["ASKING_DETAIL", ASKING_DETAIL],
  ["FOLLOW_MS", FOLLOW_MS],
  ["MEGABYTE", MEGABYTE],
  ["NO_START_MS", NO_START_MS],
  ["OPEN_NUDGE_MS", OPEN_NUDGE_MS],
  ["PERCENT", PERCENT],
  ["SECOND_MS", SECOND_MS],
  ["SECONDS_PER_DAY", SECONDS_PER_DAY],
  ["SECONDS_PER_HOUR", SECONDS_PER_HOUR],
  ["SECONDS_PER_MINUTE", SECONDS_PER_MINUTE],
];
const EMBEDDED_FUNCTIONS: [string, (...args: never[]) => unknown][] = [
  ["agoOf", agoOf],
  ["buildInstantOf", buildInstantOf],
  ["buildLabelOf", buildLabelOf],
  ["busyViewOf", busyViewOf],
  ["changesSinceOf", changesSinceOf],
  ["downloadedViewOf", downloadedViewOf],
  ["downloadingViewOf", downloadingViewOf],
  ["eventViewOf", eventViewOf],
  ["installActionOf", installActionOf],
  ["installViewOf", installViewOf],
  ["instantOf", instantOf],
  ["megabytesOf", megabytesOf],
  ["phoneViewOf", phoneViewOf],
  ["quietViewOf", quietViewOf],
];
const EMBEDDED_SCRIPT = [
  `const BUILD_NUMBER = ${BUILD_NUMBER.toString()};`,
  ...EMBEDDED_CONSTANTS.map(
    ([name, value]: [string, number | string]): string =>
      `const ${name} = ${JSON.stringify(value)};`
  ),
  ...EMBEDDED_FUNCTIONS.map(
    ([name, fn]: [string, (...args: never[]) => unknown]): string =>
      `const ${name} = ${fn.toString()};`
  ),
].join("\n");

const PAGE_STYLE = `
@font-face { font-family: "DM Sans"; src: url("/assets/DMSans.ttf") format("truetype"); font-weight: 200 800; font-display: swap; }
:root {
  color-scheme: light dark;
  --bg: light-dark(#f3f4f5, #000000); --fg: light-dark(#0d0e11, #fff8ea);
  --muted: light-dark(#57544f, #8a867e); --flag: light-dark(#b3412b, #f0896f);
  --ok: light-dark(#2c7a4b, #78b88a); --ai: light-dark(#33468f, #9aa8ec); --on: light-dark(#f3f4f5, #000000);
  --wash: color-mix(in srgb, var(--fg) 5%, transparent); --tint: color-mix(in srgb, var(--fg) 10%, transparent);
  --display: "DM Sans", -apple-system, system-ui, sans-serif; --text: -apple-system, system-ui, sans-serif;
  --mono: ui-monospace, "SF Mono", Menlo, monospace;
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin: 0; color: var(--fg); background: var(--bg); font: 15px/1.45 var(--text); -webkit-font-smoothing: antialiased;
  padding: max(28px, env(safe-area-inset-top)) 20px max(36px, env(safe-area-inset-bottom)); }
main { max-width: 440px; margin: 0 auto; display: grid; gap: 24px; }
header { display: flex; align-items: center; gap: 14px; }
header img { width: 56px; height: 56px; border-radius: 13px; }
header h1 { font: 650 26px/1.1 var(--display); letter-spacing: -0.01em; margin: 0; }
header p { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
.stage { background: var(--wash); border-radius: 22px; padding: 22px 20px 20px; display: grid; gap: 6px; }
.stage .title { font: 600 34px/1.08 var(--display); letter-spacing: -0.02em; margin: 0; display: flex; align-items: center; gap: 10px; }
.stage[data-tone="ok"] .tick { color: var(--ok); }
.stage[data-tone="flag"] .title::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: var(--flag); flex: none; }
.stage .detail { margin: 0; color: color-mix(in srgb, var(--fg) 70%, transparent); font-size: 15px; font-variant-numeric: tabular-nums; }
.stage .title { font-variant-numeric: tabular-nums; }
.tick { width: 28px; height: 28px; flex: none; }
.button { position: relative; overflow: hidden; display: block; margin-top: 14px; min-height: 52px; border-radius: 999px; text-align: center;
  font: 600 17px/52px var(--text); text-decoration: none; color: var(--on); background: var(--fg); padding: 0 28px; -webkit-tap-highlight-color: transparent; }
.button.quiet { color: var(--fg); background: var(--tint); }
.button:active { opacity: 0.8; }
.meter { margin-top: 12px; height: 6px; border-radius: 999px; background: var(--tint); overflow: hidden; }
.meter span { display: block; height: 100%; width: 0; background: var(--fg); border-radius: 999px; transition: width 0.4s ease; }
.meter.wait span { width: 30%; animation: wait 1.4s ease-in-out infinite alternate; opacity: 0.5; }
@keyframes wait { from { transform: translateX(-10%); } to { transform: translateX(240%); } }
.facts { display: grid; gap: 2px; }
.fact { display: flex; justify-content: space-between; gap: 12px; padding: 12px 16px; background: var(--wash); font-size: 15px; }
.fact:first-child { border-radius: 18px 18px 4px 4px; } .fact:last-child { border-radius: 4px 4px 18px 18px; }
.fact:only-child { border-radius: 18px; }
.fact span:first-child { color: var(--muted); white-space: nowrap; }
.fact b { font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
.fact small { display: block; color: var(--muted); font-weight: 400; font-size: 12px; white-space: nowrap; }
.mono { font-family: var(--mono); font-size: 0.92em; }
.notify { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: var(--wash); border-radius: 18px; padding: 14px 16px; }
.notify p { margin: 0; font-weight: 600; } .notify small { display: block; color: var(--muted); font-size: 13px; font-weight: 400; }
.pill { flex: none; border: 0; border-radius: 999px; padding: 10px 18px; font: 600 15px var(--text); color: var(--on); background: var(--fg); }
.pill.quiet { color: var(--fg); background: var(--tint); }
.pill[hidden] { display: none; }
h2 { font: 600 17px var(--text); margin: 0 0 12px; }
h3 { font: 600 13px var(--text); color: var(--muted); margin: 20px 0 10px; }
.notes { margin: 0 0 10px; font-size: 15px; }
ul.changes { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
ul.changes li { font-size: 15px; }
ul.changes small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
ul.older li { color: var(--muted); }
.more { margin-top: 12px; }
[hidden] { display: none !important; }
@media (prefers-reduced-motion: reduce) { .meter span { transition: none; } .meter.wait span { animation: none; width: 100%; opacity: 0.3; } }
`;

const TICK_SVG =
  '<svg class="tick" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="currentColor" opacity="0.16"/><path d="M8.5 14.5l3.6 3.6 7.4-8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The page's script: draws `installViewOf`'s answer (plain text, never HTML), follows an install closely and the
 * rest calmly, and keeps his notifications switch. */
const PAGE_SCRIPT = `
${EMBEDDED_SCRIPT}
const $ = (id) => document.getElementById(id);
const TICK = ${JSON.stringify(TICK_SVG)};
let status;
let reached = true;
let tappedAt = 0;
let timer = 0;
let showAll = false;
const make = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el; };
function fact(label, value, note) {
  const row = make("div", undefined, "fact");
  const b = make("b", value);
  if (note) b.append(make("small", note));
  row.append(make("span", label), b);
  return row;
}
function draw() {
  const now = Date.now();
  const view = installViewOf(reached ? status : undefined, tappedAt, now);
  if (!view.isLive && tappedAt && view.action !== undefined) tappedAt = 0;
  const stage = $("stage");
  stage.dataset.tone = view.tone;
  const title = $("title");
  title.textContent = view.title;
  if (view.tone === "ok") title.insertAdjacentHTML("afterbegin", TICK);
  $("detail").textContent = view.detail;
  const button = $("install");
  button.hidden = !view.action;
  if (view.action) {
    button.href = view.action.href;
    button.textContent = view.action.label;
    button.className = view.action.primary ? "button" : "button quiet";
  }
  const meter = $("meter");
  meter.hidden = view.fill === undefined;
  meter.classList.toggle("wait", view.fill === 0);
  meter.firstElementChild.style.width = view.fill ? Math.round(view.fill * 100) + "%" : "";
  const facts = $("facts");
  facts.replaceChildren();
  const latest = reached && status ? status.latest : null;
  const phone = reached && status && typeof status.phone === "object" ? status.phone : null;
  if (phone) facts.append(fact("On your iPhone", buildLabelOf(phone.build), "build " + phone.build + " · seen " + agoOf(phone.seenAt, now)));
  if (latest) facts.append(fact("Newest", buildLabelOf(latest.build), "build " + latest.build + " · " + (latest.bytes / 1048576).toFixed(1) + " MB"));
  facts.hidden = !facts.children.length;
  $("notify").hidden = !reached;
  $("whatsNew").hidden = !latest;
  if (latest) {
    $("notes").hidden = !latest.notes;
    $("notes").textContent = latest.notes || "";
    const since = phone && phone.build !== latest.build ? buildInstantOf(phone.build) : 0;
    const all = showAll ? latest.changes : latest.changes.slice(0, 8);
    const item = (c) => { const li = make("li", c.subject); li.append(make("small", agoOf(c.at, now))); return li; };
    const fresh = since ? all.filter((c) => Date.parse(c.at) > since) : all;
    const older = since ? all.filter((c) => Date.parse(c.at) <= since) : [];
    $("newTitle").textContent = since && fresh.length ? "New since your iPhone's build" : "What's new";
    $("changes").replaceChildren(...fresh.map(item));
    $("changes").hidden = !fresh.length;
    $("olderTitle").hidden = !older.length;
    $("older").replaceChildren(...older.map(item));
    $("older").hidden = !older.length;
    $("more").hidden = showAll || latest.changes.length <= 8;
    $("more").textContent = "Show " + (latest.changes.length - 8) + " more";
  }
  return view.isLive;
}
async function refresh() {
  clearTimeout(timer);
  const controller = new AbortController();
  const limit = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch("/status.json", { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error(String(res.status));
    status = await res.json();
    reached = true;
  } catch { reached = false; }
  finally { clearTimeout(limit); }
  const live = draw();
  timer = setTimeout(refresh, live ? 1500 : reached ? 30000 : 5000);
}
$("install").addEventListener("click", () => { tappedAt = Date.now(); draw(); setTimeout(refresh, 800); });
$("more").addEventListener("click", () => { showAll = true; draw(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });

// Notifications: only the Home Screen copy can ask (iOS); the switch subscribes this phone with the Mac's key.
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
async function subscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function drawNotify() {
  const [title, note, on, test] = ["notifyTitle", "notifyNote", "notifyOn", "notifyTest"].map($);
  on.hidden = true; test.hidden = true;
  if (!canPush || !isStandalone) {
    title.textContent = "Get notified of new builds";
    note.textContent = "Share › Add to Home Screen, then open it from there.";
    return;
  }
  if (Notification.permission === "denied") {
    title.textContent = "Notifications are off";
    note.textContent = "Turn them on in Settings, Notifications, Life Builds.";
    return;
  }
  const sub = await subscription().catch(() => null);
  if (sub && Notification.permission === "granted") {
    title.textContent = "Notifications on";
    note.textContent = "You hear about each new build.";
    test.hidden = false;
    on.hidden = false; on.textContent = "Turn off"; on.className = "pill quiet";
    return;
  }
  title.textContent = "Get notified of new builds";
  note.textContent = "One notification per new build, with its number.";
  on.hidden = false; on.textContent = "Turn on"; on.className = "pill";
}
async function toggleNotify() {
  const sub = await subscription().catch(() => null);
  if (sub) {
    await fetch("/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
    return drawNotify();
  }
  if ((await Notification.requestPermission()) !== "granted") return drawNotify();
  const { publicKey } = await (await fetch("/push/key", { cache: "no-store" })).json();
  const reg = await navigator.serviceWorker.ready;
  const raw = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/"));
  const key = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
  const next = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await fetch("/push/subscribe", { method: "POST", body: JSON.stringify(next) });
  drawNotify();
}
async function testNotify() {
  const sub = await subscription().catch(() => null);
  if (sub) await fetch("/push/test", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
}
$("notifyOn").addEventListener("click", () => { toggleNotify().catch(drawNotify); });
$("notifyTest").addEventListener("click", () => { testNotify(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then(drawNotify, drawNotify); else drawNotify();
refresh();
`;

/** The page shell; everything in it comes from `status.json` and the script above. */
const otaLandingHtml = (opts: { title: string }): string => {
  const title = Bun.escapeHTML(opts.title);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <meta name="apple-mobile-web-app-title" content="${title} Builds">
  <meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
  <meta name="theme-color" content="#f3f4f5" media="(prefers-color-scheme: light)">
  <link rel="manifest" href="/app.webmanifest">
  <link rel="apple-touch-icon" href="/assets/icon-180.png">
  <link rel="icon" href="/assets/icon-180.png">
  <title>${title} Builds</title>
  <style>${PAGE_STYLE}</style>
</head>
<body>
  <main>
    <header>
      <img src="/assets/icon-180.png" alt="">
      <div><h1>${title}</h1><p>Builds from your Mac</p></div>
    </header>
    <section class="stage" id="stage" data-tone="quiet" aria-live="polite">
      <p class="title" id="title">Checking</p>
      <p class="detail" id="detail">Looking at your Mac and your iPhone.</p>
      <div class="meter" id="meter" hidden><span></span></div>
      <a class="button" id="install" hidden>Install</a>
    </section>
    <section class="facts" id="facts" hidden></section>
    <section id="whatsNew" hidden>
      <h2 id="newTitle">What's new</h2>
      <p class="notes" id="notes" hidden></p>
      <ul class="changes" id="changes"></ul>
      <h3 id="olderTitle" hidden>Already on your iPhone</h3>
      <ul class="changes older" id="older" hidden></ul>
      <button class="pill quiet more" id="more" hidden></button>
    </section>
    <section class="notify" id="notify">
      <p><span id="notifyTitle">Get notified of new builds</span><small id="notifyNote"></small></p>
      <div><button class="pill quiet" id="notifyTest" hidden>Test</button> <button class="pill" id="notifyOn" hidden>Turn on</button></div>
    </section>
  </main>
  <script>${PAGE_SCRIPT}</script>
</body>
</html>
`;
};

/** The Home Screen copy's manifest: its own name, Life's icon, black. */
const webManifestOf = (title: string): string =>
  JSON.stringify(
    Object.fromEntries([
      ["background_color", "#000000"],
      ["display", "standalone"],
      [
        "icons",
        [
          { sizes: "180x180", src: "/assets/icon-180.png", type: "image/png" },
          { sizes: "512x512", src: "/assets/icon-512.png", type: "image/png" },
        ],
      ],
      ["name", `${title} Builds`],
      ["short_name", `${title} Builds`],
      ["start_url", "/"],
      ["theme_color", "#000000"],
    ])
  );

/** The service worker: shows a push as it came (title, body) and opens the page on a tap. */
const SERVICE_WORKER = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch {}
  event.waitUntil(self.registration.showNotification(data.title || "Life", {
    body: data.body || "", icon: "/assets/icon-180.png", badge: "/assets/icon-180.png", tag: data.tag || "build", data: { url: "/" },
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if ("focus" in c) { c.navigate("/"); return c.focus(); } }
    return self.clients.openWindow("/");
  })());
});
`;

export type { InstallView, PageBuild, PageStatus, PhoneReport };
export {
  agoOf,
  buildInstantOf,
  buildLabelOf,
  changesSinceOf,
  installViewOf,
  otaLandingHtml,
  SERVICE_WORKER,
  webManifestOf,
};
