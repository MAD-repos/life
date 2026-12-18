import { expect, test } from "bun:test";
import { spendOfTurn } from "../../../memory/runs/spends";
import { providerTurnUsageOf } from "./t3-run-events";

// Regression case: t3-cached-input-counted-twice. T3's `inputTokens` holds its cache reads (`cachedInputTokens`); Life's
// usage keeps them apart, and spending adds them back. Counted in both, a one-line ask's 162K prompt (139K of it cached)
// was priced as 301K, over five times its equivalent.
test("t3-cached-input-counted-twice: a provider turn's cache reads leave its fresh input, and spending counts each token once", () => {
  const usage = providerTurnUsageOf({
    id: "pturn_test",
    providerThreadId: "pt_test",
    runAttemptId: "att_test",
    status: "completed",
    turnTokenUsage: {
      cachedInputTokens: 138_844,
      inputTokens: 162_028,
      otherUsage: { inputTokens: 1000, outputTokens: 5 },
      outputTokens: 271,
    },
  });
  expect(usage).toMatchObject({
    tokensCached: 138_844,
    tokensIn: 162_028 - 138_844 + 1000,
    tokensOut: 276,
  });
  const spend = spendOfTurn({
    agent_id: "agt_test",
    assignment_id: "asg_test",
    cost_usd: null,
    ended_at: "2026-12-18T15:17:43.767Z",
    model: "codex:gpt-6.3-astra",
    runtime: null,
    tokens_cached: usage?.tokensCached ?? null,
    tokens_in: usage?.tokensIn ?? null,
    tokens_out: usage?.tokensOut ?? null,
  });
  expect(spend.tokens?.input).toBe(162_028 + 1000);
  // A cache read is priced as one, never also as a fresh read.
  expect(spend.tokens?.cached).toBe(138_844);
  expect(spend.equivalentUsd).toBeCloseTo(
    ((162_028 - 138_844 + 1000) * 8 + 138_844 * 0.4 + 276 * 40) / 1e6,
    6
  );
});

test("cache reads never exceed the input they are part of", () => {
  expect(
    providerTurnUsageOf({
      id: "pturn_test",
      providerThreadId: "pt_test",
      runAttemptId: null,
      status: "completed",
      turnTokenUsage: {
        cachedInputTokens: 50,
        inputTokens: 10,
        outputTokens: 1,
      },
    })
  ).toMatchObject({ tokensCached: 10, tokensIn: 0 });
});
