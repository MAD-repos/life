// Advisory only. Compare the completed jobs in this attempt, never their exit codes as proof of a pass.
import { join } from "node:path";

interface Job {
  conclusion: string;
  id: number;
  name: string;
  steps: { name: string; conclusion: string }[];
}
interface Failure {
  gate: string;
  identity?: string;
  line: string;
  members?: string[];
}
const newline = /\r?\n/u;
const timestamp = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /u;
const outcome = /^\[[\d.]+s\] (?<gate>.+) failed \(\d+\)$/u;
const ceiling =
  /^(?<file>.+):\d+: (?<rule>.+): (?<count>\d+) findings, ceiling (?<limit>\d+); remove new findings$/u;
const located = /^(?<path>.+?)(?:\(\d+,\d+\)|:\d+(?::\d+)?):? (?<message>.+)$/u;
const testFile = /^(?:##\[group\])?(?<file>[^ ]+\.test\.[jt]sx?):?$/u;
const failedTest = /^\(fail\) (?<name>.+?)(?: \[[\d.]+ms\])?$/u;

const ceilingOf = (
  gate: string,
  line: string,
  match: RegExpExecArray,
  block: string[]
): Failure => {
  const [, file, key, count, limit] = match;
  const prefix = `finding ${file}: ${key}: `;
  const members = block
    .filter((row) => row.startsWith(prefix))
    .map((row) => row.slice(prefix.length));
  if (members.length !== Number(count)) {
    return { gate, line };
  }
  return {
    gate,
    line,
    identity: JSON.stringify([gate, file, key, limit]),
    members,
  };
};

const diagnosticsOf = (gate: string, block: string[]): Failure[] => {
  const found: Failure[] = [];
  let file: string | undefined;
  for (const line of block) {
    if (line.startsWith("listed:") || line.startsWith("finding ")) {
      continue;
    }
    const bucket = ceiling.exec(line);
    const location = located.exec(line);
    const test = failedTest.exec(line);
    const path = testFile.exec(line)?.[1];
    if (path) {
      file = path;
    } else if (bucket) {
      found.push(ceilingOf(gate, line, bucket, block));
    } else if (location) {
      found.push({
        gate,
        line,
        identity: JSON.stringify([gate, location[1], location[2]]),
      });
    } else if (test && file) {
      found.push({
        gate,
        line: `${file}: ${line}`,
        identity: JSON.stringify([gate, file, test[1]]),
      });
    } else if (
      line.startsWith("(fail)") ||
      (line.startsWith("error:") && !line.startsWith('error: script "'))
    ) {
      found.push({ gate, line });
    }
  }
  return found.length > 0 ? found : [{ gate, line: "unrecognized failure" }];
};

// The final list guards against interrupted runs and partial logs.
const failuresOf = (log: string, group: string, sha: string): Failure[] => {
  const lines = Bun.stripANSI(log)
    .split(newline)
    .map((line) => line.replace(timestamp, ""));
  const start = lines.indexOf(`checked ${group} ${sha}`);
  const summary = lines.findLastIndex((line) =>
    line.startsWith("error: Failed hosted checks: ")
  );
  if (start < 0 || summary <= start) {
    return [];
  }
  const failures: Failure[] = [];
  const gates: string[] = [];
  for (let i: number = start + 1; i < summary; i += 1) {
    const gate = outcome.exec(lines[i] ?? "")?.[1];
    if (!gate) {
      continue;
    }
    const begin = lines
      .slice(start, i)
      .findLastIndex(
        (row) =>
          row === `##[group]${gate}` || row.startsWith(`##[group]${gate} (`)
      );
    if (begin < 0) {
      return [];
    }
    gates.push(gate);
    failures.push(...diagnosticsOf(gate, lines.slice(start + begin + 1, i)));
  }
  return lines[summary] === `error: Failed hosted checks: ${gates.join(", ")}`
    ? failures
    : [];
};

const isCovered = (base: Failure, head: Failure): boolean => {
  if (head.identity === undefined || head.identity !== base.identity) {
    return false;
  }
  if (!head.members) {
    return true;
  }
  const available = [...(base.members ?? [])];
  return head.members.every((member) => {
    const i = available.indexOf(member);
    if (i < 0) {
      return false;
    }
    available.splice(i, 1);
    return true;
  });
};

const labelsOf = (
  group: string,
  head: string,
  base: string,
  headLog: string,
  baseLog: string
): string[] => {
  const remaining = failuresOf(baseLog, group, base);
  const failures = failuresOf(headLog, group, head);
  if (failures.length === 0) {
    return [`new: ${group}: missing or incomplete head diagnostics`];
  }
  return failures.map((failure) => {
    const index = remaining.findIndex((old) => isCovered(old, failure));
    if (index >= 0) {
      remaining.splice(index, 1);
    }
    return `${index >= 0 ? "inherited" : "new"}: ${group} / ${failure.gate}: ${failure.line}`;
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
