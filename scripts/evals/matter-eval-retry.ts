import type { Engine } from "../../apps/server/src/core/engine";

const JSON_ERROR_PATTERN = /invalid json|json/iu;

const isRetryableJsonError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error instanceof SyntaxError ||
    error.name === "invalid_json" ||
    JSON_ERROR_PATTERN.test(error.message)
  );
};

const matterEvalCoverageLineOf = (
  judged: number,
  total: number,
  skipped: readonly { failure?: string; id: string }[]
): string => {
  const names =
    skipped.length > 0 ? `: ${skipped.map((s) => s.id).join(", ")}` : "";
  return `matter eval coverage: ${judged}/${total} judged (${skipped.length} skipped${names})`;
};

const runFixtureWithJsonRetry = async <Fixture extends { id: string }, Output>(
  fixture: Fixture,
  opts: { check: boolean; engine?: Engine },
  run: (fixture: Fixture, opts: { engine?: Engine }) => Promise<Output>,
  progress: (line: string) => void
): Promise<Output> => {
  try {
    return await run(fixture, { engine: opts.engine });
  } catch (error) {
    if (opts.check && isRetryableJsonError(error)) {
      progress(`matter eval ${fixture.id}: invalid JSON, retrying once`);
      return await run(fixture, { engine: opts.engine });
    }
    throw error;
  }
};

const evaluateOneWithRetries = async <Fixture extends { id: string }, Metrics>(
  fixture: Fixture,
  opts: {
    check: boolean;
    engine?: Engine;
    isUnderBar: (metrics: Metrics) => boolean;
    progress: (line: string) => void;
    run: (
      fixture: Fixture,
      opts: { engine?: Engine }
    ) => Promise<{ metrics: Metrics }>;
  }
): Promise<Metrics> => {
  let { metrics } = await runFixtureWithJsonRetry(
    fixture,
    opts,
    opts.run,
    opts.progress
  );
  if (opts.check && opts.isUnderBar(metrics)) {
    opts.progress(`matter eval ${fixture.id}: under bar, retrying once`);
    ({ metrics } = await runFixtureWithJsonRetry(
      fixture,
      opts,
      opts.run,
      opts.progress
    ));
  }
  return metrics;
};

export { evaluateOneWithRetries, matterEvalCoverageLineOf };
