// What the agent service's runtimes need of the providers (who Claude Code is signed in as, Codex's home and switches, the pi
// route and its routing): the one door to `models/providers/` and `providers/api-routes.ts` from outside `models/`.
// biome-ignore lint/performance/noBarrelFile: the one door to the providers from outside models/ (scripts/gates/imports.test.ts).
export {
  piRouteOf,
  type RouteSpeed,
  readPiRoute,
} from "./providers/api-engines";
export {
  MAX_TOKENS,
  type RouterSpent,
  routingOf,
} from "./providers/api-routes";
export { readClaudeAuthStatus } from "./providers/claude";
export {
  CODEX_HOME,
  codexLoginEnvOf,
  listManagedCodexModels,
  readCodexBlock,
  readCodexReadiness,
  selectManagedCodexModel,
  signInCodex,
} from "./providers/codex";
export type { CodexResolveResult } from "./providers/codex-binary";
export {
  CODEX_COMPONENT_ROOT,
  ensureManagedCodex,
  installCodex,
  removeManagedCodex,
  resolveManagedCodex,
  updateManagedCodex,
} from "./providers/codex-component";
export {
  type CodexWarmLease,
  isCodexDrainRequested,
  takeCodexWarmUse,
} from "./providers/codex-use";
export {
  CODEX_AGENT_OFF,
  CODEX_OFF,
  type CodexReadiness,
} from "./providers/codex-verify";
export {
  DEFAULT_OPENROUTER_MODEL,
  ensureModelEndpoints,
  openRouterSettingOverlay,
  readOpenRouterCatalog,
} from "./providers/openrouter-catalog";
export { LIFE_WORK_MODELS } from "./providers/t3-models";
