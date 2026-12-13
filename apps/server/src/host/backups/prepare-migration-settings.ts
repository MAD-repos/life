import { isObject } from "../../core/settings";

const retired = [
  ["", "agents"],
  ["", "notifications"],
  ["", "aura"],
  ["desk", "handOut"],
  ["desk", "asksAnsweredBy"],
  ["personal", "relationshipReads"],
  ["voice", "backups"],
] as const;

interface PreparedSettings {
  counts: Record<string, number>;
  settings: Record<string, unknown>;
}

const removeRetired = (
  settings: Record<string, unknown>,
  counts: Record<string, number>
): void => {
  for (const [parent, key] of retired) {
    const group = parent === "" ? settings : settings[parent];
    const found = isObject(group) && Object.hasOwn(group, key);
    counts[["b2", parent, key].filter(Boolean).join(".")] = Number(found);
    if (found) {
      Reflect.deleteProperty(group, key);
    }
  }
};

/** B2, before N1 validates the complete settings object. Never persist schema defaults. */
export const prepareMigrationSettings = (raw: unknown): PreparedSettings => {
  if (!isObject(raw) || ("desk" in raw && "agentService" in raw)) {
    throw new Error("Invalid or conflicting settings");
  }
  const settings = structuredClone(raw);
  const counts: Record<string, number> = {
    "b2.connector": Number(settings.connector === false),
  };
  if (settings.connector === false) {
    settings.connector = { off: true };
  }
  removeRetired(settings, counts);
  return { counts, settings };
};
