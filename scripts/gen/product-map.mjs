// Read Floorplan's local snapshot if present. The journey guide never writes to it.
import { execFile } from "node:child_process";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { stdout as output } from "node:process";
import { promisify } from "node:util";
import { evidenceOf } from "./product-evidence.ts";

const read = (path) => readFile(path, "utf8");
const exists = async (path) => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};
const { stdout } = await promisify(execFile)("git", ["rev-parse", "HEAD"]);
const gitCommitHash = stdout.trim();
const scenarioPattern =
  /^(?<label>.+)\n\n- \*\*WHEN\*\* .+\n- \*\*THEN\*\* (?<then>.+)$/u;
const data = [];
const files = new Set();
const ids = new Set();
const requireMap = (ok, where) => {
  if (!ok) {
    throw new Error(`Invalid product map: ${where}`);
  }
};
const routes = new Map();
const lines = (await read("openspec/paths.md"))
  .split("\n")
  .filter((line) => line.startsWith("- "));
for (const line of lines) {
  const [key, route] = line.slice(2).split(" · ");
  const steps = route?.split(" → ");
  requireMap(
    !routes.has(key) && steps?.length >= 2 && steps.every(Boolean),
    line
  );
  routes.set(key, steps);
}
const targets = new Map();
const slugs = [
  "access",
  "capture",
  "memory",
  "decisions",
  "messaging",
  "commitments",
  "recovery",
];
const entries = await readdir("openspec/specs");
for (const entry of entries) {
  requireMap(slugs.includes(entry), entry);
}
const catalogs = await Promise.all(
  slugs.map(async (slug) => {
    const spec = `openspec/specs/${slug}/spec.md`;
    const side = spec.replace("spec.md", "evidence.md");
    const [specText, notesText] = await Promise.all([read(spec), read(side)]);
    return { slug, spec, side, specText, notesText };
  })
);
for (const { slug, spec, side, specText, notesText } of catalogs) {
  const [intro, ...requirements] = specText.split(/^### Requirement: /mu);
  const [, name] = intro.match(/^# (?<name>.+) Specification/mu);
  const notes = evidenceOf(notesText, side);
  const rows = [];
  for (const block of requirements) {
    const [head, ...cases] = block.trim().split(/^#### Scenario: /mu);
    const [, id, title] = head.match(/^(?<id>LIFE-J\d{3}) (?<title>.+)/u) ?? [];
    const { note, sources, tests, targets: paths } = notes.get(id) ?? {};
    requireMap(
      typeof note === "string" &&
        note.split("\n")[2] === title &&
        !ids.has(id) &&
        head.includes(`(evidence.md#${id.toLowerCase()})`),
      `${spec} ${head.split("\n")[0]}`
    );
    ids.add(id);
    notes.delete(id);
    const [requirement] = head.match(/^Life SHALL .+$/mu);
    const rule = requirement.replace(" SHALL ", " will ");
    const [, capability] = head.match(/^Capability: (?<capability>.+)/mu);
    const key = id.slice("LIFE-".length);
    const steps = routes.get(key);
    requireMap(steps, `${id} has no path`);
    routes.delete(key);
    const examples = cases.map((part) => {
      const match = part.trim().match(scenarioPattern);
      requireMap(match, `${id} scenario`);
      const { label, then } = match.groups;
      return [
        label.replace("Limit · ", ""),
        then,
        label.startsWith("Limit · "),
      ];
    });
    for (const path of paths) {
      targets.set(path, `${side} → ${path}`);
    }
    requireMap(sources.length, `${id} has no source`);
    const methods =
      /^iOS examples: (?<names>.+)$/mu.exec(note)?.[1].match(/test\w+/gu) ?? [];
    requireMap(cases.length, id);
    for (const path of [...sources, ...tests]) {
      files.add(path);
    }
    const history = /^Historical run: .+$/mu.exec(note)?.[0];
    rows.push([
      Number(id.slice("LIFE-J".length)),
      capability,
      title,
      examples,
      rule,
      sources,
      tests,
      history
        ?.replace(/\[(?<label>[^\]]+)\]\([^)]+\)/u, "$1")
        .replaceAll("`", ""),
      `${side}#${id.toLowerCase()}`,
      steps,
      slug,
      methods,
    ]);
  }
  requireMap(
    notes.size === 0 && rows.length > 0,
    `${side} ${[...notes.keys()]}`
  );
  data.push([name, rows]);
}
requireMap(routes.size === 0, `unmatched paths ${[...routes.keys()]}`);
await Promise.all(
  [...targets].map(async ([path, location]) =>
    requireMap(await exists(path), location)
  )
);

const graphPath = "floorplan/graph.json";
const graph =
  (await exists(graphPath)) && (await exists("floorplan/index.html"))
    ? JSON.parse(await read(graphPath))
    : undefined;
const revision = graph?.meta?.repos?.find((repo) => repo.path === ".")?.head;
const groups = new Map((graph?.nodes ?? []).map((node) => [node.id, node]));
const groupByPath = new Map();
const mappedFiles = graph?.files ?? [];
for (const { p, n } of mappedFiles) {
  if (files.has(p) && groups.has(n)) {
    groupByPath.set(p, n);
  }
}
const idsInUse = new Set(groupByPath.values());
const componentData = [];
for (const id of idsInUse) {
  const { label, summary, stats } = groups.get(id);
  componentData.push([id, label, summary, stats.files]);
}
const missing = files.size - groupByPath.size;
if (missing) {
  componentData.push([
    "",
    "Unmapped",
    "No matching file in Floorplan.",
    missing,
  ]);
}
const embed = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");
const html = (await read("scripts/gen/product-map.html"))
  .replace('"PRODUCT_DATA"', () => embed(data))
  .replace('"LAYER_DATA"', () => embed(Object.fromEntries(groupByPath)))
  .replace('"COMPONENT_DATA"', () => embed(componentData))
  .replace('"GRAPH_REVISION"', () => embed(revision ?? ""))
  .replace('"REVISION"', () => embed(gitCommitHash));
await mkdir(".journeys", { recursive: true });
await writeFile(".journeys/product-map.html", html);
output.write(
  `${ids.size} journeys, ${files.size} linked files, ${groupByPath.size} on the map. Open .journeys/product-map.html\n`
);
