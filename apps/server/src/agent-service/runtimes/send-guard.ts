import { FILE_TOOLS } from "../../core/agent-tool-wire";
// The send guard: what an agent of his own Life may not send by itself (his word of 20 Nov 2026: "yes you can add it":
// the tools that put words in front of another person in his name, outside a card, are refused; everything else keeps
// full power). Pure: the rules over one tool call and the facts its row passes (`SendFacts`), and `agentActOf`, what a
// call does for the action log. Its command hook (`send-guard-hook.ts`) runs it before every tool call whatever its
// name, so a tool that comes later is guarded as it comes; nothing goes in his own config. The embedded T3's Codex
// runs it on every tool call (`runtimes/t3/t3-codex-home.ts`).
// Partial on purpose (SECURITY.md): it reads a call's text, so a tab already open on a messaging site, a script that
// builds its address, `gh api` or `curl` to a service's API, or another program the agent starts get past it.

import { WINDOWS } from "../../core/platform";
import { changesOf } from "../../core/session-exchanges";
import { CONNECTOR_WRITES, OWNER_WRITES } from "../../core/write-allowlists";
import { AGENT_TOOL_PREFIX, CONNECTOR_TOOL } from "./tool-results";

/** A tool call as a runtime hands it to a `PreToolUse` hook. */
export interface GuardedCall {
  /** A helper's call (a subagent the agent started: the hook's `agent_id`), never the agent's own. */
  isHelper?: boolean;
  tool_input?: unknown;
  tool_name: string;
}

/** What the row knows at spawn and the hook can't read itself: his own addresses. */
export interface SendFacts {
  ownAddresses: string[];
}

/** The environment variable that carries `SendFacts` to the guard outside the agent service's process (the hook). */
export const SEND_FACTS_ENV = "LIFE_SEND_FACTS";

/** The Mac's guard command: the script is checked first, since `bun` given no file prints its help and exits 0. */
const UNIX_GUARD =
  '[ -f "$LIFE_SEND_GUARD" ] && BUN_BE_BUN=1 "$LIFE_BUN" "$LIFE_SEND_GUARD" || exit 2';

/**
 * The guard in PowerShell. PowerShell hands no stdin to a native command, so it reads the call's raw bytes and passes
 * them to the guard itself (no re-encoding); the guard's stdout and stderr stay the hook's. Anything but the guard's own
 * 0 refuses, with a reason (Codex blocks on exit 2 only with stderr); `trap` refuses whatever fails, even the reason.
 */
const WINDOWS_GUARD_SCRIPT = [
  "trap { exit 2 }",
  "$ErrorActionPreference = 'Stop'",
  // Codex refuses an exit 2 only with a reason: Write-Error still writes one where [Console] is blocked (Constrained Language Mode).
  "function Refuse($why) { try { [Console]::Error.WriteLine($why) } catch { Write-Error $why -ErrorAction Continue } ; exit 2 }",
  "try {",
  "  if (-not (Test-Path -LiteralPath $env:LIFE_SEND_GUARD -PathType Leaf)) { throw 'its script is missing' }",
  "  $call = New-Object System.IO.MemoryStream",
  "  [Console]::OpenStandardInput().CopyTo($call)",
  "  $start = New-Object System.Diagnostics.ProcessStartInfo $env:LIFE_BUN",
  "  $start.Arguments = '\"' + $env:LIFE_SEND_GUARD + '\"'",
  "  $start.UseShellExecute = $false",
  "  $start.RedirectStandardInput = $true",
  "  $start.EnvironmentVariables['BUN_BE_BUN'] = '1'",
  "  $guard = [System.Diagnostics.Process]::Start($start)",
  "  $bytes = $call.ToArray()",
  "  $guard.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)",
  "  $guard.StandardInput.Close()",
  "  $guard.WaitForExit()",
  "  $code = $guard.ExitCode",
  "} catch {",
  '  Refuse "Life\'s send guard could not run, so this call is refused: $_"',
  "}",
  "if ($code -eq 0) { exit 0 }",
  'if ($code -ne 2) { Refuse "Life\'s send guard failed ($code), so this call is refused." }',
  "exit 2",
].join("\n");

/** Windows PowerShell by its full path: a hook's environment may carry no PATH. Forward slashes read alike in every shell. */
const POWERSHELL = `${(process.env.SystemRoot ?? "C:\\Windows").replaceAll("\\", "/")}/System32/WindowsPowerShell/v1.0/powershell.exe`;

/** Windows' guard as a program and its arguments: Claude Code starts it with no shell between (`args`). */
export const WINDOWS_GUARD = {
  args: [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    Buffer.from(WINDOWS_GUARD_SCRIPT, "utf16le").toString("base64"),
  ],
  program: POWERSHELL,
};

/**
 * Windows' guard command. A hook there runs in Git Bash, PowerShell or cmd depending on the runtime and the PC, and any
 * exit but 2 lets the call through: so one command every shell reads the same way, nothing in it a shell interprets
 * (letters, digits, spaces, slashes and base64).
 */
export const WINDOWS_GUARD_COMMAND = [
  WINDOWS_GUARD.program,
  ...WINDOWS_GUARD.args,
].join(" ");

/**
 * The oldest runtimes whose Windows hooks hold the guard: Claude Code's `args` and `onFailure` (2.1.295) and its settled
 * Windows hook shell (2.1.310); Codex's `onFailure` (0.173.0). An older one would let a call through when the guard
 * can't start, so Life refuses it on Windows.
 */
export const WINDOWS_HOOK_FLOORS = { claude: "2.1.310", codex: "0.173.0" };

/** Whether the first `x.y.z` in `text` (a `--version` line) is at least `floor`; no version, false. Pure. */
export const isVersionAtLeast = (text: string, floor: string) => {
  const found = text.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!found) {
    return false;
  }
  const have = found.slice(1).map(Number);
  const need = floor.split(".").map(Number);
  const at = have.findIndex((part, i) => part !== need[i]);
  return at === -1 || (have[at] ?? 0) > (need[at] ?? 0);
};

/**
 * The guard as a `PreToolUse` command hook: one text per platform (a runtime may trust it by its hash), any failure a
 * refusal (exit 2). On Windows its spawn failing refuses too (`onFailure`, read by Claude Code and newer Codex).
 */
export const SEND_GUARD_HOOK: {
  command: string;
  matcher: string;
  onFailure?: "block";
} = WINDOWS
  ? { command: WINDOWS_GUARD_COMMAND, matcher: ".*", onFailure: "block" }
  : { command: UNIX_GUARD, matcher: ".*" };

const MESSAGING_SITES =
  /\b(web\.whatsapp\.com|wa\.me|messenger\.com|instagram\.com\/direct|mail\.google\.com|linkedin\.com\/messaging|web\.telegram\.org|line\.me|chat\.line\.biz)/i;
const MESSAGING_APPS =
  /\b(Messages|WhatsApp|Mail|Telegram|LINE|Beeper|Signal|Messenger)\b/;
const COMPUTER_USE = /computer.?use/i;
const AGENT_DESKTOP = /\bagent-desktop\b/;
const SEND_TOOL = /(^|_)(send|reply|forward)(_|$)/i;
const EVENT_TOOL = /(^|_)(create|update)_event$/;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const SEND_COMMANDS = [
  /\bsend-mailmessage\b/i,
  /\bgog\b[^\n|;&]*\bgmail\b[^\n|;&]*\b(send|reply|reply-all|replyall|forward|fwd|post)\b/,
  /\bgog\b[^\n|;&]*\bcalendar\b[^\n|;&]*--attendees?\b/,
  /\bimsg\s+send\b/,
  // Life's iMessage automation (`sources/imessage/imessage-app.ts`): every command of it acts in Messages in his name, and its
  // live test sends into his own chat: his tap only.
  /\bimessage-cli\b/,
  /\bimessage-automation\s+check\b/,
  /\bosascript\b.*application\s+\\?"(Messages|Mail)\\?".*\bsend\b/is,
];
const RESEND = /\bresend\b[^\n|;&]*\bsend\b/;
/** resend's sender options, whose address is no recipient. */
const SENDER = /--(from|reply-to)[=\s]+("[^"]*"|'[^']*'|\S+)/g;
/** The `bun life` commands that write as him (`OWNER_WRITES`, `host/cli.ts`, read here), by the CLI's name or its entry file; dash tokens before the command or verb never bypass it. */
const LIFE_OWNER_WRITE = new RegExp(
  `\\blife(-entry\\.ts)?(?:\\s+-\\S+)*\\s+(${Object.entries(OWNER_WRITES)
    .map(([command, verbs]) =>
      verbs === true
        ? command
        : `${command}(?:\\s+-\\S+)*\\s+(${verbs.join("|")})`
    )
    .join("|")})\\b`
);
const GH_POST = /\bgh\s+(issue\s+(comment|create)|pr\s+(comment|review))\b/;

/**
 * A tool name shortened to fit or to tell twins apart: what is left, then `_` and a hash, 12 hex from Codex
 * (`fit_callable_parts_with_hash`, codex-mcp's `tools.rs`) or 8 hex from shorter MCP tool-name hashers;
 * left: none when the tool's own name was cut whole. Any MCP name ending so reads as shortened: refused when it could be
 * a write, never let through.
 */
const SHORTENED = /^(\w*?)_?[0-9a-f]{8}(?:[0-9a-f]{4})?$/;

/** Whether `tool` (a call's last `__` part) is one of his connector's writes, or what a shortening left of one. */
function isConnectorWrite(tool: string) {
  const left = SHORTENED.exec(tool)?.[1];
  return CONNECTOR_WRITES.some(
    (w) => w === tool || (left !== undefined && w.startsWith(left))
  );
}

const CARD =
  "Ask him with a card instead (`submit_request_for_owner` with the message as its draft): Life sends it on his yes.";

/** A call's text: a shell call's command, nothing of a file tool's, else its whole input. */
const textOf = (c: GuardedCall) => {
  const input = c.tool_input as { command?: unknown } | undefined;
  if (FILE_TOOLS.includes(c.tool_name)) {
    return "";
  }
  return c.tool_name === "Bash" && typeof input?.command === "string"
    ? input.command
    : JSON.stringify(c.tool_input ?? {});
};

/** The addresses in `text` that are not his. */
const othersIn = (text: string, own: string[]) =>
  (text.match(EMAIL) ?? []).filter(
    (a) => !own.some((o) => o.toLowerCase() === a.toLowerCase())
  );

/**
 * T3's own servers, as every runtime names their tools (`mcp__t3-code__…`, `mcp__t3_code_direct__…`): launching,
 * steering and reading threads, scheduling, changing T3's servers. Life's Codex home switches them off; this holds on
 * every runtime, whatever its config.
 */
const T3_OWN_TOOL = /^mcp__t3[-_]code(?:[-_]direct)?__/i;

/** Each rule: why it refuses the call, or undefined when it doesn't. */
const SEND_RULES: {
  name: string;
  why: (c: GuardedCall, text: string, f: SendFacts) => string | undefined;
}[] = [
  {
    // A helper works for the agent that started it: its agent tool server (finish, cards, waits) is that agent's alone.
    name: "a helper through the agent tool server",
    why: (c) =>
      c.isHelper && c.tool_name.startsWith(AGENT_TOOL_PREFIX)
        ? "A helper can't use the agent tool server: give what you found to the agent that started you, which acts on it."
        : undefined,
  },
  {
    name: "T3's own tools",
    why: (c) =>
      T3_OWN_TOOL.test(c.tool_name)
        ? "Agents don't start, steer or read T3 threads: work goes on only through Life (`forward_owner_ask_to_agent`, your assignment)."
        : undefined,
  },
  {
    name: "a messaging site",
    why: (_c, text) =>
      MESSAGING_SITES.test(text)
        ? `Agents don't open a messaging site. ${CARD}`
        : undefined,
  },
  {
    name: "a messaging app driven",
    why: (c, text) =>
      (COMPUTER_USE.test(c.tool_name) ||
        (c.tool_name === "Bash" && AGENT_DESKTOP.test(text))) &&
      MESSAGING_APPS.test(text)
        ? `Agents don't drive a messaging app. ${CARD}`
        : undefined,
  },
  {
    name: "a connector's send",
    why: (c) => {
      const tool = c.tool_name.split("__").at(-1) ?? "";
      return c.tool_name.startsWith("mcp__") &&
        c.tool_name !== `${AGENT_TOOL_PREFIX}forward_owner_ask_to_agent` &&
        (SEND_TOOL.test(tool) || tool === "respond_to_event")
        ? `Agents don't send, reply, forward or answer invitations. A draft is fine. ${CARD}`
        : undefined;
    },
  },
  {
    name: "his connector's writes",
    why: (c) => {
      const parts = c.tool_name.split("__");
      const tool = parts.at(-1) ?? "";
      // A shortened `mcp__<server>__<tool>` cut inside the server's id leaves nothing of the tool name to read.
      const isCutInServer = parts.length < 3 && SHORTENED.test(tool);
      // The agent tool server is `agent_service`, named whole: a server id that only starts with `agent_service__` is not it.
      return c.tool_name.startsWith("mcp__") &&
        c.tool_name !== `mcp__agent_service__${tool}` &&
        (isCutInServer || isConnectorWrite(tool))
        ? "Agents don't write as him through his Life connector. Ask him through your registered agent tools (`submit_request_for_owner` there). If your registered agent tools are missing, say so in one line and stop."
        : undefined;
    },
  },
  {
    // The shell twins of `ask_life` and `apply_owner_instruction`: an agent never writes as him, whatever the environment it runs in.
    name: "his word from a shell",
    why: (c, text) =>
      c.tool_name === "Bash" && LIFE_OWNER_WRITE.test(text)
        ? "Agents don't ask Life or change his instructions as him. Ask him through your registered agent tools (`submit_request_for_owner` there)."
        : undefined,
  },
  {
    name: "an invitation to others",
    why: (c, _text, f) =>
      EVENT_TOOL.test(c.tool_name) &&
      othersIn(
        JSON.stringify(
          (c.tool_input as { attendees?: unknown } | undefined)?.attendees ?? []
        ),
        f.ownAddresses
      ).length > 0
        ? `An event with attendees other than him invites them. ${CARD}`
        : undefined,
  },
  {
    name: "a send command",
    why: (c, text) =>
      c.tool_name === "Bash" && SEND_COMMANDS.some((r) => r.test(text))
        ? `Agents don't send messages or mail. ${CARD}`
        : undefined,
  },
  {
    name: "resend to others",
    why: (c, text, f) => {
      if (c.tool_name !== "Bash" || !RESEND.test(text)) {
        return;
      }
      const named = text.replace(SENDER, "").match(EMAIL) ?? [];
      return named.length > 0 &&
        othersIn(named.join(" "), f.ownAddresses).length === 0
        ? undefined
        : `resend goes only to his own addresses (${f.ownAddresses.join(", ") || "none known"}), named with --to. ${CARD}`;
    },
  },
  {
    name: "a GitHub post",
    why: (c, text) =>
      c.tool_name === "Bash" && GH_POST.test(text)
        ? `Agents don't post on GitHub. ${CARD}`
        : undefined,
  },
];

/** Why the call is refused (the first rule that refuses it), or undefined when it may run. Pure. */
export function sendRefusalOf(
  c: GuardedCall,
  f: SendFacts
): string | undefined {
  // Windows shell commands are case insensitive. Treat a quoted path to
  // life.exe or gh.exe like its bare command, including after the call operator.
  const powershell = c.tool_name.toLowerCase() === "powershell";
  const call = powershell ? { ...c, tool_name: "Bash" } : c;
  const raw = textOf(call);
  const text = powershell
    ? raw
        .toLowerCase()
        .replace(/\b(life|gh|gog|resend)(?:\.exe)?["']?(?=\s)/g, "$1")
    : raw;
  for (const rule of SEND_RULES) {
    const why =
      rule.why(call, raw, f) ??
      (powershell ? rule.why(call, text, f) : undefined);
    if (why) {
      return `Life's send guard refused this (${rule.name}): ${why}`;
    }
  }
  return undefined;
}

/** Programs that only read: a shell call running nothing else is no act. */
const READ_PROGRAMS = new Set([
  "[",
  "cat",
  "cd",
  "date",
  "diff",
  "echo",
  "file",
  "git diff",
  "git log",
  "git show",
  "git status",
  "grep",
  "head",
  "jq",
  "ls",
  "printf",
  "pwd",
  "rg",
  "sleep",
  "sort",
  "stat",
  "tail",
  "test",
  "tree",
  "true",
  "wc",
  "which",
]);
/** A subcommand (`push` of `git push`): a short lowercase word, never a path, a flag, or a value with digits. */
const SUBCOMMAND = /^[a-z][a-z-]{0,19}$/;
const PROGRAM = /^[\w.+-]+$/;
const SETS_ENV = /^\w+=/;
/** What separates the commands of one shell line; the `&` of a redirection (`2>&1`, `&>`) separates none. */
const COMMANDS = /&&|\|\||[;|\n()`]|(?<!>)&(?!>)/;
const SPACES = /\s+/;
/** A write to a file by redirection (`>`, `>>`), never an fd duplication (`2>&1`) or `/dev/null`; quoted text is one word, never shell. */
const FILE_REDIRECT = /(^|[^<>\d-])\d*>>?\s*(?!&|\/dev\/null\b)[^\s|;&]/;
const QUOTED = /'[^']*'|"[^"]*"/g;
/** How a redirection's write is named in the action log: never its path. */
const REDIRECT_WRITE = "> file";
const SHELL_TOOLS = new Set(["Bash", "bash"]);
/** An outside tool that only reads, by its name's start. */
const READ_TOOL =
  /^(read|get|list|search|find|fetch|query|describe|show|view)/i;

/** The programs `command` runs, each with its subcommand (`git push`), the read-only ones left out, and `> file` when it writes a file by redirection; never an argument. */
export function programsOf(command: string) {
  const programs = command.split(COMMANDS).flatMap((part) => {
    const words = part.trim().split(SPACES);
    const at = words.findIndex((w) => !SETS_ENV.test(w));
    const program = words[at]?.split("/").at(-1) ?? "";
    if (at < 0 || !PROGRAM.test(program)) {
      return [];
    }
    const sub = words[at + 1] ?? "";
    const run = SUBCOMMAND.test(sub) ? `${program} ${sub}` : program;
    return READ_PROGRAMS.has(run) || READ_PROGRAMS.has(program) ? [] : [run];
  });
  if (FILE_REDIRECT.test(command.replace(QUOTED, "q"))) {
    programs.push(REDIRECT_WRITE);
  }
  return [...new Set(programs)];
}

/**
 * What a call that ran did beyond reading (`core/agent-acts.ts`): a shell's programs, the files a writer changed, an
 * outside tool's name; none for a read, the agent tool server's or the connector's. Never a command's arguments or a tool's input.
 */
export function agentActOf(
  c: GuardedCall
): { target: string; tool: string } | undefined {
  const tool = c.tool_name;
  if (tool.startsWith(AGENT_TOOL_PREFIX) || tool.startsWith(CONNECTOR_TOOL)) {
    return undefined;
  }
  const input = (c.tool_input ?? {}) as { command?: unknown };
  if (tool.toLowerCase() === "powershell") {
    // A cmdlet's next word can be private data, not a subcommand. Record only its name.
    const name =
      typeof input.command === "string"
        ? /^\s*([a-z]+-[a-z]+)(?=\s|$)/i.exec(input.command)?.[1]
        : undefined;
    return { target: name ?? "", tool };
  }
  if (SHELL_TOOLS.has(tool)) {
    const programs =
      typeof input.command === "string" ? programsOf(input.command) : [];
    return programs.length > 0
      ? { target: programs.join(", "), tool }
      : undefined;
  }
  // Codex's `apply_patch` hands its patch as `command` (live, 4 Dec 2026).
  const { files } = changesOf(
    tool,
    tool === "apply_patch" ? input.command : c.tool_input
  );
  if (files) {
    return { target: files.join(", "), tool };
  }
  if (
    tool.startsWith("mcp__") &&
    !READ_TOOL.test(tool.split("__").at(-1) ?? "")
  ) {
    return { target: "", tool };
  }
  return undefined;
}
