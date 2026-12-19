// The runtime names Life stored before agents ran on a T3 selection (`ModelSelection`), and the T3 instance and effort
// option each ran on (`INSTANCE`, `runtimes/t3/t3-runtime.ts`, before 19 Dec 2026). Read only by the one-time conversions:
// store step `selections-from-runtimes` (`agent-service/store/store-step.ts`) and his settings' (`host/settings/
// convert-agent-selection.ts`). Delete with them once both ran on his installations.

export const RETIRED_RUNTIME_INSTANCES = {
  claude: { effort: "effort", instanceId: "claudeAgent" },
  codex: { effort: "reasoningEffort", instanceId: "codex" },
  pi: { effort: "thinking", instanceId: "pi" },
} as const;
export type RetiredRuntime = keyof typeof RETIRED_RUNTIME_INSTANCES;

export const isRetiredRuntime = (name: string): name is RetiredRuntime =>
  Object.hasOwn(RETIRED_RUNTIME_INSTANCES, name);
