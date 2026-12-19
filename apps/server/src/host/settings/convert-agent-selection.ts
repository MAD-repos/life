import { copyFileSync, existsSync, readFileSync } from "node:fs";
import {
  isRetiredRuntime,
  RETIRED_RUNTIME_INSTANCES,
} from "../../agent-service-reads/retired-runtimes";
import { clock } from "../../core/clock";
import { isObject, SETTINGS, Settings, writeSettings } from "../../core/settings";

// The one-time conversion of his settings to T3 selections (the owner's word of 19 Dec 2026: "hard migrations if
// needed"): `agentService.defaultRuntime` and `roleRuntimes`, with `runtimes`' model and effort, become `defaultSelection`
// and `roleSelections` (`ModelSelection`: a T3 instance, a model, its options). A runtime with no model set has no
// selection to keep: it is dropped, and a start then asks him to pick one. Run once on each installation at the
// T3 cutover, before any process reads settings (`convertAgentSelectionSettings`), beside store step
// `selections-from-runtimes`; then delete this file with `retired-runtimes.ts`.

interface OldRuntime {
  effort?: string;
  model?: string;
}

/** The selection old runtime `name` ran on, with its `runtimes` entry; none without a model (no model to name). */
function selectionOf(name: unknown, runtimes: Record<string, OldRuntime>) {
  if (typeof name !== "string" || !isRetiredRuntime(name)) {
    return undefined;
  }
  const set = runtimes[name];
  const { effort, instanceId } = RETIRED_RUNTIME_INSTANCES[name];
  return set?.model
    ? {
        instanceId,
        model: set.model,
        ...(set.effort ? { options: [{ id: effort, value: set.effort }] } : {}),
      }
    : undefined;
}

/** Settings `raw` with its agent runtimes as selections; the same object when there is nothing to convert. Pure. */
export function agentSelectionSettingsOf(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const service = raw.agentService;
  if (
    !(
      isObject(service) &&
      ("defaultRuntime" in service ||
        "roleRuntimes" in service ||
        "runtimes" in service)
    )
  ) {
    return raw;
  }
  const {
    defaultRuntime,
    roleRuntimes,
    runtimes = {},
    ...rest
  } = service as Record<string, unknown> & {
    roleRuntimes?: Record<string, unknown>;
    runtimes?: Record<string, OldRuntime>;
  };
  const defaultSelection = selectionOf(defaultRuntime, runtimes);
  const roleSelections = Object.fromEntries(
    Object.entries(roleRuntimes ?? {}).flatMap(([role, name]) => {
      const s = selectionOf(name, runtimes);
      return s ? [[role, s]] : [];
    })
  );
  return {
    ...raw,
    agentService: {
      ...rest,
      ...(defaultSelection ? { defaultSelection } : {}),
      ...(Object.keys(roleSelections).length > 0 ? { roleSelections } : {}),
    },
  };
}

/** Converts the settings at `path` once, whole, beside a dated copy; checked against the schema before it is written. */
export function convertAgentSelectionSettings(path = SETTINGS) {
  if (!existsSync(path)) {
    return false;
  }
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const next = agentSelectionSettingsOf(raw);
  if (next === raw) {
    return false;
  }
  Settings.parse(next);
  copyFileSync(path, `${path}.before-agent-selection-${clock().getTime()}`);
  writeSettings(path, next);
  return true;
}

