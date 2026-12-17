import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

const OWNER_EXECUTABLE = 0o700;
const failedJob =
  '{"run_attempt":1,"status":"completed","conclusion":"failure"}';
const jobsOf = (jobs: string[], total = jobs.length): string =>
  `{"total_count":${total},"jobs":[${jobs.join(",")}]}`;

/** A `gh` answering as GitHub does, its `--jq` filter run for real. */
const writeFakeGh = async (
  dir: string,
  releases: string,
  runsJson: string,
  jobs = jobsOf([failedJob])
): Promise<Record<string, string>> => {
  const fakeGh = join(dir, "gh");
  await writeFile(
    fakeGh,
    `#!/bin/sh\ncase "$*" in\n  *releases*) printf '${releases}' ;;\n  *runs/1/jobs*) [ -n '${jobs}' ] || exit 1; printf '${jobs}' | jq "$4" ;;\n  *workflows/release.yml/runs*) printf '${runsJson}' | jq "$4" ;;\n  *) exit 1 ;;\nesac\n`
  );
  await chmod(fakeGh, OWNER_EXECUTABLE);
  return Object.fromEntries([["PATH", `${dir}:/usr/bin:/bin`]]);
};

const releaseRun = (status: string, conclusion = "", attempt = 1): string =>
  `{"workflow_runs":[{"event":"push","head_branch":"v0.10.0","id":1,"run_attempt":${attempt},"updated_at":"2026-12-17T06:55:00Z","status":"${status}","conclusion":${conclusion ? JSON.stringify(conclusion) : "null"},"html_url":"https://example.test/run/1"}]}`;

const cancelRelease = async (
  bin: string,
  conclusion: string
): Promise<void> => {
  await writeFakeGh(
    bin,
    "v0.9.0\\n",
    releaseRun("completed", conclusion),
    jobsOf(['{"run_attempt":1,"status":"completed","conclusion":"cancelled"}'])
  );
};

export { cancelRelease, failedJob, jobsOf, releaseRun, writeFakeGh };
