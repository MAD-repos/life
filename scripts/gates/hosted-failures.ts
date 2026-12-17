// Advisory only. Compare the completed jobs in this attempt, never their exit codes as proof of a pass.
import { join } from "node:path";

import { execSyncResult } from "../shared/script-cli";

interface Job {
  conclusion: string;
  id: number;
  name: string;
  steps: { name: string; conclusion: string }[];
}
const newline = /\r?\n/u;
const timestamp = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /u;
const duration = /\[[\d.]+(?:ms|s)\]/gu;
const location =
  /(?<file>[\w./-]+)(?:\((?<ts>\d+),\d+\)|:(?<line>\d+)(?::\d+)?)(?=[: )]|$)/gu;
const outcome = /^\[[\d.]+s\] (?<gate>.+) failed \(\d+\)$/u;
const source = new Map<string, string[]>();
const readLine = (
  sha: string,
  file: string,
  line: number
): string | undefined => {
  const key = `${sha}:${file}`;
  if (!source.has(key)) {
    const result = execSyncResult(["git", "show", key]);
    source.set(key, result.code === 0 ? result.stdout.split(newline) : []);
  }
  return source.get(key)?.[line - 1]?.trim();
};

type ReadLine = typeof readLine;
const normalized = (row: string, sha: string, lookup: ReadLine): string =>
  row
    .replace(duration, "")
    .replace(
      location,
      (_match, file: string, ts: string | undefined, line: string) =>
        JSON.stringify([
          file,
          lookup(sha, file, Number(ts ?? line)) ?? `unknown at ${sha}`,
        ])
    )
    .trim();

// Require a complete gate block and the matching final failure list, including every unexpected line.
const gatesOf = (
  log: string,
  group: string,
  sha: string
): Map<string, string[]> => {
  const lines = Bun.stripANSI(log)
    .split(newline)
    .map((row) => row.replace(timestamp, ""));
  const start = lines.indexOf(`checked ${group} ${sha}`);
  const summary = lines.findLastIndex((row) =>
    row.startsWith("error: Failed hosted checks: ")
  );
  const gates = new Map<string, string[]>();
  if (start === -1 || summary <= start) {
    return gates;
  }
  for (const [offset, row] of lines.slice(start, summary).entries()) {
    const gate = outcome.exec(row)?.groups?.gate;
    if (gate) {
      const before = lines.slice(start, start + offset);
      const begin = before.findLastIndex(
        (text) =>
          text === `##[group]${gate}` || text.startsWith(`##[group]${gate} (`)
      );
      if (begin === -1 || gates.has(gate)) {
        return new Map();
      }
      gates.set(
        gate,
        before.slice(begin + 1).filter((text) => text.trim() !== "")
      );
    }
  }
  return lines[summary] ===
    `error: Failed hosted checks: ${[...gates.keys()].join(", ")}`
    ? gates
    : new Map();
};

const labelsOf = (
  group: string,
  head: string,
  base: string,
  headLog: string,
  baseLog: string,
  lookup: ReadLine = readLine
): string[] => {
  const previous = gatesOf(baseLog, group, base);
  const gates = gatesOf(headLog, group, head);
  if (gates.size === 0) {
    return [`new: ${group}: missing or incomplete head diagnostics`];
  }
  return [...gates].flatMap(([gate, lines]) => {
    const counts = new Map<string, number>();
    for (const text of previous.get(gate) ?? []) {
      const key = normalized(text, base, lookup);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const extra = lines.filter((text) => {
      const key = normalized(text, head, lookup);
      const count = counts.get(key) ?? 0;
      counts.set(key, count - 1);
      return count <= 0;
    });
    if (lines.length === 0) {
      return [`new: ${group} / ${gate}: missing diagnostics`];
    }
    return extra.length > 0
      ? extra.map((text) => `new: ${group} / ${gate}: ${text}`)
      : [`inherited: ${group} / ${gate}`];
  });
};

const readLog = async (dir: string, job?: Job): Promise<string> => {
  if (
    job?.steps.some(
      (step) =>
        step.name === "Run synthetic checks" && step.conclusion === "failure"
    ) !== true
  ) {
    return "";
  }
  return await Bun.file(join(dir, `${job.id}.log`))
    .text()
    .catch(() => "");
};

if (import.meta.main) {
  const { RUNNER_TEMP: dir, MATRIX, BASE: base, GITHUB_SHA: head } = Bun.env;
  if (!(dir && MATRIX && base && head)) {
    throw new Error("Missing comparison inputs");
  }
  const { jobs }: { jobs: Job[] } = await Bun.file(
    join(dir, "jobs.json")
  ).json();
  const matrix: { group: string; label: string }[] = JSON.parse(MATRIX);
  process.stdout.write(`Comparing head ${head} with main base ${base}\n`);
  for (const { group, label } of matrix) {
    const job = jobs.find((j) => j.name === label);
    if (job?.conclusion === "success") {
      continue;
    }
    const other = jobs.find((j) => j.name === `Base / ${label}`);
    const labels = labelsOf(
      group,
      head,
      base,
      await readLog(dir, job),
      await readLog(dir, other)
    );
    for (const line of labels) {
      process.stdout.write(`${line}\n`);
    }
  }
}

export { labelsOf };
