import { copyFileSync, existsSync, readFileSync } from "node:fs";
import {
  isRetiredRuntime,
  RETIRED_RUNTIME_INSTANCES,
} from "../../agent-service-reads/retired-runtimes";
import { clock } from "../../core/clock";
import { log } from "../../core/log";
import {
  isObject,
  SETTINGS,
  Settings,
  writeSettings,
} from "../../core/settings";

// The one-time conversion of his settings to T3 selections (the owner's word of 19 Dec 2026: "hard migrations if
// needed"), lossless: `agentService.runtimes` (his model and effort per runtime) becomes `instanceDefaults` (per T3
// instance, the effort as that instance's option); `defaultRuntime` and `roleRuntimes` become `defaultSelection` and
// `roleSelections` (`ModelSelection`: a T3 instance, a model, its options) with that runtime's model and effort. A
// value with no exact T3 equivalent (a runtime name T3 has no instance for; a default or role runtime with no model
// set, which ran on a model Life's code picked) is never guessed: it is left out and named in the result, and a start
// that needs it refuses until he picks one. Run once on each installation at the T3 cutover, before any process reads
// settings (`convertAgentSelectionSettings`), beside store step `selections-from-runtimes`; then delete this file with
// `retired-runtimes.ts` (#3599).

interface OldRuntime {
  effort?: string;
  model?: string;
}

/** Old runtime `name`'s model and effort (`runtimes[name]`) on its T3 instance; none for a name T3 has no instance for. */
function preferenceOf(name: string, set: OldRuntime | undefined) {
  if (!isRetiredRuntime(name)) {
    return undefined;
  }
  const { effort, instanceId } = RETIRED_RUNTIME_INSTANCES[name];
  return {
    instanceId,
    ...(set?.model ? { model: set.model } : {}),
    ...(set?.effort ? { options: [{ id: effort, value: set.effort }] } : {}),
  };
}

/**
 * Settings `raw` with its agent runtimes as T3 selections, and why each value left out has no exact equivalent;
 * `raw` itself when there is nothing to convert. Pure.
 */
export function agentSelectionSettingsOf(raw: Record<string, unknown>): {
  next: Record<string, unknown>;
  unconverted: string[];
} {
  const service = raw.agentService;
  if (
    !(
      isObject(service) &&
      ("defaultRuntime" in service ||
        "roleRuntimes" in service ||
        "runtimes" in service)
    )
  ) {
    return { next: raw, unconverted: [] };
  }
  const {
    defaultRuntime,
    roleRuntimes = {},
    runtimes = {},
    ...rest
  } = service as Record<string, unknown> & {
    roleRuntimes?: Record<string, unknown>;
    runtimes?: Record<string, OldRuntime>;
  };
  const unconverted: string[] = [];
  const instanceDefaults = Object.fromEntries(
    Object.entries(runtimes).flatMap(([name, set]) => {
      const p = preferenceOf(name, set);
      if (!p) {
        unconverted.push(`runtimes.${name}: T3 has no instance for ${name}`);
        return [];
      }
      const { instanceId, ...preference } = p;
      return Object.keys(preference).length > 0
        ? [[instanceId, preference]]
        : [];
    })
  );
  const selectionOf = (key: string, name: unknown) => {
    const p =
      typeof name === "string" ? preferenceOf(name, runtimes[name]) : undefined;
    if (p?.model === undefined) {
      unconverted.push(
        p
          ? `${key} ${String(name)}: no model set, so none to keep`
          : `${key} ${String(name)}: T3 has no instance for it`
      );
      return undefined;
    }
    return { ...p, model: p.model };
  };
  const defaultSelection =
    defaultRuntime === undefined
      ? undefined
      : selectionOf("defaultRuntime", defaultRuntime);
  const roleSelections = Object.fromEntries(
    Object.entries(roleRuntimes).flatMap(([role, name]) => {
      const s = selectionOf(`roleRuntimes.${role}`, name);
      return s ? [[role, s]] : [];
    })
  );
  return {
    next: {
      ...raw,
      agentService: {
        ...rest,
        ...(defaultSelection ? { defaultSelection } : {}),
        ...(Object.keys(instanceDefaults).length > 0
          ? { instanceDefaults }
          : {}),
        ...(Object.keys(roleSelections).length > 0 ? { roleSelections } : {}),
      },
    },
    unconverted,
  };
}

/**
 * Converts the settings at `path` once, whole, beside a dated copy, checked against the schema before it is written:
 * what it left out, each with its reason (logged too); none when there was nothing to convert.
 */
export function convertAgentSelectionSettings(path = SETTINGS) {
  if (!existsSync(path)) {
    return undefined;
  }
  const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const { next, unconverted } = agentSelectionSettingsOf(raw);
  if (next === raw) {
    return undefined;
  }
  Settings.parse(next);
  copyFileSync(path, `${path}.before-agent-selection-${clock().getTime()}`);
  writeSettings(path, next);
  log("settings.agent_selection_converted", { ok: true, unconverted });
  return unconverted;
}
