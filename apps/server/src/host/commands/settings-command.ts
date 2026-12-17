import { Command } from "commander";
import { notDone } from "../../core/refused";
import { settings } from "../../core/settings";
import {
  changeSetting,
  readSettingsView,
  SettingsQuery,
} from "../settings/settings-gate";
import { SETUP_SETTINGS } from "../settings/setup-settings";
import { openMacSetupStep } from "../setup/mac-steps";
import type { ExitSlot } from "./cli-output";
import { addSub, printJson, refusingCommand } from "./cli-output";

// `bun life settings`: his settings from a shell, on his words (`--said`), including by registered agents acting on his
// words (`mac-step` stays refused under `LIFE_AGENT_SERVICE_AGENT`, and agents may not use `--setup` or `--yes`).
// Setup (Life.app's window, Windows' page) runs `set` with `--setup`. No verb prints settings.json as it stands.

/** The only settings written by Mac and Windows setup; no ordinary setting bypasses his words or confirmation. */

const typedValueOf = (typed: string): unknown => {
  try {
    return JSON.parse(typed);
  } catch {
    return typed;
  }
};

function pairsOf(positionals: string[]) {
  return positionals.length === 0 || positionals.length % 2
    ? undefined
    : Array.from({ length: positionals.length / 2 }, (_, i) => ({
        key: positionals[i * 2] as string,
        value: typedValueOf(positionals[i * 2 + 1] as string),
      }));
}

const EXIT_USAGE: number = 2;

const isAgentShell = (): boolean => Boolean(Bun.env.LIFE_AGENT_SERVICE_AGENT);

const applyWordedChanges = async (
  changes: readonly { key: string; value: unknown }[],
  said: string | undefined,
  isConfirmed: boolean | undefined,
  sub: Command
): Promise<number> => {
  const words = said?.trim();
  if (!words) {
    sub.outputHelp({ error: true });
    return EXIT_USAGE;
  }
  const isAgent = isAgentShell();
  if (isConfirmed && isAgent) {
    throw notDone(
      'registered agents may not confirm with --yes; ask for his "Are you sure?" first.'
    );
  }
  const result = await changeSetting(
    changes,
    words,
    isAgent ? "agent" : "terminal",
    isConfirmed ? { by: "yes-flag" } : undefined
  );
  return printJson(result);
};

const runSetCommand = (
  pairs: string[],
  opts: { said?: string; setup?: boolean; yes?: boolean },
  sub: Command
): Promise<number> =>
  refusingCommand(async () => {
    const changes = pairsOf(pairs);
    if (!changes) {
      sub.outputHelp({ error: true });
      return EXIT_USAGE;
    }
    if (opts.setup) {
      if (isAgentShell()) {
        throw notDone("registered agents may not use --setup.");
      }
      if (changes.some((change) => !SETUP_SETTINGS.has(change.key))) {
        throw notDone("--setup may change only setup settings.");
      }
      return printJson(
        await changeSetting(changes, "setup", "setup", { by: "tap" })
      );
    }
    return applyWordedChanges(changes, opts.said, opts.yes, sub);
  });

/** Builds `bun life settings` (zero options on `settings` itself). */
export function buildSettingsCommand(slot: ExitSlot): Command {
  const cmd = new Command("settings");
  addSub(
    cmd,
    "show",
    slot,
    () => refusingCommand(() => printJson(settings())),
    { cmd: { hidden: true, isDefault: true } }
  );
  addSub(cmd, "list [section]", slot, (section?: string) =>
    refusingCommand(async () =>
      printJson(await readSettingsView(SettingsQuery.parse({ section })))
    )
  );
  addSub(cmd, "get <key>", slot, (key: string) =>
    refusingCommand(async () =>
      printJson((await readSettingsView({ key })).settings[0])
    )
  );
  addSub(cmd, "mac-step <step>", slot, (step: string) =>
    refusingCommand(async () => printJson(await openMacSetupStep(step)))
  );
  addSub(cmd, "set <pairs...>", slot, runSetCommand, {
    options: ["--said <words>", "--setup", "--yes"],
  });
  addSub(
    cmd,
    "reset <key>",
    slot,
    (key: string, opts: { said: string; yes?: boolean }, sub: Command) =>
      refusingCommand(() =>
        applyWordedChanges([{ key, value: null }], opts.said, opts.yes, sub)
      ),
    { options: ["--yes"], required: ["--said <words>"] }
  );
  return cmd;
}
