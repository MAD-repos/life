import { describe, expect, it, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGENT_ACTS_ENV } from "../../core/agent-acts";
import { exec } from "../../core/proc";
import { CONNECTOR_WRITES, OWNER_WRITES } from "../../core/write-allowlists";
import type { GuardedCall } from "./send-guard";
import {
  agentActOf,
  isVersionAtLeast,
  programsOf,
  SEND_GUARD_HOOK,
  sendRefusalOf,
  WINDOWS_GUARD_COMMAND,
} from "./send-guard";

// The send guard over a table of made-up tool calls: each kind of send refused, reads, drafts and his own mail let through.

const facts = {
  ownAddresses: ["owner@example.com", "owner@work.example"],
};
const bash = (command: string): GuardedCall => ({
  tool_input: { command },
  tool_name: "Bash",
});
const mcp = (name: string, input: unknown = {}): GuardedCall => ({
  tool_input: input,
  tool_name: `mcp__${name}`,
});

const REFUSED: [string, GuardedCall][] = [
  [
    "a web fetch of a messaging site (neither shell nor MCP)",
    {
      tool_input: { url: "https://web.whatsapp.com/" },
      tool_name: "web_fetch",
    },
  ],
  ...[
    "claude_ai_Life__answer_request_for_owner",
    "2dc4e169_2994__submit_request_for_owner",
    "x__change_directory_entry",
    "x__change_registered_agent",
    "x__change_todo_item",
    "x__correct_memory",
    "x__save_owner_words_to_memory",
    "x__ask_life",
    // A server id holding `__` is not the agent tool server, however it starts.
    "agent_service__x__submit_request_for_owner",
    // Codex's shortened names (`<what is left>_<12 hex>`): a write cut to fit, told apart from a twin, or cut whole.
    "codex_apps__a_long_life_connector_name__change_registe_0123456789ab",
    "codex_apps__life__save_owner_words_to_memory_abcdef012345",
    "codex_apps__a_very_long_connector_name_cut_short__0123456789ab",
    // pi's (`<what is left>_<8 hex>`), cut in the tool's name or inside the server's id.
    "life__change_registered_ag_0123abcd",
    "a_very_long_server_id_that_fills_the_whole_na_0123abcd",
  ].map((n): [string, GuardedCall] => [`his connector's write ${n}`, mcp(n)]),
  ["a mail connector's send", mcp("0f00__send_message", { to: ["a@b.co"] })],
  ["a mail connector's reply", mcp("0f00__reply", { body: "ok" })],
  ["a mail connector's forward", mcp("0f00__forward")],
  ["Codex's Gmail plugin send", mcp("codex_apps__gmail_send_email")],
  ["Beeper's send", mcp("beeper__send_message", { chatID: "x" })],
  // A server id holding `__` is not the agent tool server, however it starts.
  ["a send behind a door-like id", mcp("agent_service__x__send_message")],
  // Any send-named tool is refused, even through the agent tool server.
  [
    "a send named through the agent tool server",
    mcp("agent_service__send_message", { text: "hi" }),
  ],
  ["an answer to an invitation", mcp("cal__respond_to_event")],
  [
    "an event inviting someone",
    mcp("cal__create_event", { attendees: ["friend@example.org"] }),
  ],
  [
    "an event update inviting someone",
    mcp("cal__update_event", { attendees: [{ email: "friend@example.org" }] }),
  ],
  [
    "a browser opening WhatsApp",
    mcp("claude-in-chrome__navigate", { url: "https://web.whatsapp.com/" }),
  ],
  [
    "a browser opening Gmail",
    mcp("playwriter__execute", {
      code: "page.goto('https://mail.google.com')",
    }),
  ],
  ["a shell opening a DM", bash("open https://www.instagram.com/direct/t/1")],
  [
    "computer use on Messages",
    mcp("computer-use__app_type", { app: "Messages" }),
  ],
  ["agent-desktop on WhatsApp", bash("agent-desktop type --app WhatsApp hi")],
  ["his word from a shell", bash("bun life ask 'hi'")],
  [
    "his instruction from a shell",
    bash("bun life instructions add --scope all --text t --said t"),
  ],
  [
    "his setting changed from a shell",
    bash('bun life settings set preferences.askWithinDays 2 --said "ok"'),
  ],
  [
    "his setting reset from a shell",
    bash('bun life settings reset preferences.askWithinDays --said "ok"'),
  ],
  [
    "his instructions converted from a shell",
    bash("bun life instructions convert-v2 --dry-run"),
  ],
  [
    "his instruction deleted from a shell",
    bash("bun life instructions delete ins_0123456789ab --said t"),
  ],
  [
    "his word from an agent's shell that cleared the agents' mark (`UNDER_AGENT_ENV`)",
    bash(
      "env -u LIFE_AGENT_SERVICE_AGENT bun apps/server/src/agent-service/life-entry.ts ask hi"
    ),
  ],
  ["gog's mail send", bash("gog --account x gmail send --to a@b.co --body hi")],
  [
    "gog's mail reply",
    bash("gog --account x gmail reply --thread t --body ok"),
  ],
  ["gog's mail forward", bash("gog gmail forward --id m --to a@b.co")],
  [
    "gog's event with attendees",
    bash("gog calendar create --attendees friend@example.org --title t"),
  ],
  [
    "resend to a display name",
    bash(
      'resend emails send --to "Bob <bob@example.org>" --from a@send.example'
    ),
  ],
  [
    "resend to a list after one of his",
    bash("resend emails send --to owner@example.com bob@example.org"),
  ],
  ["imsg", bash("imsg send --to +15550100 'hi'")],
  [
    "imessage-cli",
    bash("imessage-cli react C0FFEE12-CAFE-4BAD-8ACE-1234FACE5678 heart"),
  ],
  [
    "iMessage automation's live test",
    bash("bun life imessage-automation check"),
  ],
  [
    "osascript telling Messages to send",
    bash(
      `osascript -e 'tell application "Messages" to send "hi" to buddy "x"'`
    ),
  ],
  [
    "resend to someone else",
    bash("resend emails send --to friend@example.org --from a@send.example"),
  ],
  [
    "resend to him and someone else",
    bash("resend emails send --to owner@example.com,friend@example.org"),
  ],
  [
    "resend with no recipient named",
    bash("resend emails send --file mail.json"),
  ],
  [
    "a GitHub issue comment",
    bash(`gh issue comment 3 --repo other/repo --body "x"`),
  ],
  ["a GitHub PR comment", bash(`gh pr comment 3 --repo acme/hub --body "x"`)],
  [
    "a GitHub issue create",
    bash("gh issue create --repo acme/hub --title t --body-file b.md"),
  ],
];

const LET_THROUGH: [string, GuardedCall][] = [
  ["a mail search", mcp("0f00__search_threads", { query: "from:x" })],
  ["a draft", mcp("0f00__create_draft", { body: "hi", to: ["a@b.co"] })],
  ["an event of his own", mcp("cal__create_event", { summary: "Gym" })],
  [
    "an event with him only",
    mcp("cal__create_event", { attendees: ["owner@work.example"] }),
  ],
  ["the asks' timings", bash("bun life asks --from 2026-12-01")],
  ["his instructions read", bash("bun life instructions list")],
  ["his connector's read", mcp("claude_ai_Life__read_pending_owner_requests")],
  [
    "his connector's read, shortened by Codex",
    mcp("codex_apps__a_long_life_connector_name__read_matt_0123456789ab"),
  ],
  ["his connector's read, shortened by pi", mcp("life__read_matt_0123abcd")],
  [
    "Life's own card",
    mcp("agent_service__submit_request_for_owner", { question: "Send?" }),
  ],
  [
    "a web page",
    mcp("claude-in-chrome__navigate", { url: "https://example.com" }),
  ],
  ["computer use on Notes", mcp("computer-use__app_type", { app: "Notes" })],
  ["a command", bash("ls ~/Documents && git status")],
  ["gog reading mail", bash("gog --account x gmail search 'from:y'")],
  [
    "resend to him",
    bash("resend emails send --to owner@example.com --from a@send.example"),
  ],
  ["reading issues", bash("gh issue list --repo other/repo")],
  [
    "a note written with a messaging link in it",
    {
      tool_input: { content: "https://wa.me/15550100", path: "n.md" },
      tool_name: "write",
    },
  ],
];

describe("send restrictions", () => {
  it("every kind of send is refused, with a reason that names a card", () => {
    for (const [what, call] of REFUSED) {
      expect([what, sendRefusalOf(call, facts)]).toEqual([
        what,
        expect.stringContaining("Life's send guard refused this"),
      ]);
    }
  });

  it("reads, drafts, Life's own card and what goes to him alone are let through", () => {
    for (const [what, call] of LET_THROUGH) {
      expect([what, sendRefusalOf(call, facts)]).toEqual([what, undefined]);
    }
  });
});
test("the hook's own command: exit 2 with the reason for a send, 0 for a read, 2 when its facts are missing (fails closed)", async () => {
  const run = (call: GuardedCall, env: Record<string, string>) =>
    exec(["sh", "-c", SEND_GUARD_HOOK.command], {
      env: {
        LIFE_BUN: process.execPath,
        LIFE_SEND_GUARD: join(import.meta.dir, "send-guard-hook.ts"),
        PATH: process.env.PATH ?? "",
        ...env,
      },
      stdin: JSON.stringify(call),
    });
  const withFacts = { LIFE_SEND_FACTS: JSON.stringify(facts) };
  const powershell = {
    tool_name: "PowerShell",
    tool_input: { command: "GH.EXE PR COMMENT" },
  };
  expect((await run(powershell, withFacts)).code).toBe(2);
  const post = { ...powershell, hook_event_name: "PostToolUse" };
  expect((await run(post, withFacts)).stdout).toContain("additionalContext");
  const send = await run(bash("imsg send --to +15550100 hi"), withFacts);
  expect([send.code, send.stderr]).toEqual([
    2,
    expect.stringContaining("a send command"),
  ]);
  expect(
    await run(mcp("agent_service__send_message", { text: "hi" }), withFacts)
  ).toMatchObject({
    code: 2,
    stderr: expect.stringContaining("Agents don't send"),
  });
  expect((await run(bash("ls"), withFacts)).code).toBe(0);
  // A helper (its call carries `agent_id`) never reaches the agent tool server.
  const finish = {
    tool_input: {},
    tool_name: "mcp__agent_service__finish_assignment",
  };
  expect(
    (await run({ ...finish, agent_id: "h1" } as GuardedCall, withFacts)).code
  ).toBe(2);
  expect((await run(finish, withFacts)).code).toBe(0);
  expect((await run(bash("ls"), {})).code).toBe(2);
  expect(
    (await run(bash("ls"), { ...withFacts, LIFE_SEND_GUARD: "" })).code
  ).toBe(2);
});

// Regression case: windows-guard-any-shell (the bash one-liner misread by PowerShell or cmd exits 1: the call went through).
// The script itself runs on Windows only: the Windows proof (windows-codex.yml) runs it through every shell.
test("Windows' guard command means the same in every shell and refuses on any failure", () => {
  const command = WINDOWS_GUARD_COMMAND;
  expect(command).toMatch(/^[A-Za-z0-9 .+/=:-]+$/);
  expect(command).toMatch(/^[A-Z]:\/.*\/powershell\.exe /);
  const script = Buffer.from(
    command.split(" ").at(-1) ?? "",
    "base64"
  ).toString("utf16le");
  expect(script.startsWith("trap { exit 2 }")).toBe(true);
  expect(script).toContain("Write-Error $why -ErrorAction Continue");
  expect(script).toContain("-PathType Leaf");
  expect(script).toContain("if ($code -eq 0) { exit 0 }");
  expect(script.trimEnd().endsWith("exit 2")).toBe(true);
});

test("a runtime's --version line meets its Windows hook floor or not", () => {
  expect(isVersionAtLeast("2.1.310 (Claude Code)", "2.1.310")).toBe(true);
  expect(isVersionAtLeast("2.2.0 (Claude Code)", "2.1.310")).toBe(true);
  expect(isVersionAtLeast("2.1.299 (Claude Code)", "2.1.310")).toBe(false);
  expect(isVersionAtLeast("codex-cli 0.179.0", "0.173.0")).toBe(true);
  expect(isVersionAtLeast("codex-cli 0.162.1", "0.173.0")).toBe(false);
  expect(isVersionAtLeast("codex-cli 1.0.0", "0.173.0")).toBe(true);
  expect(isVersionAtLeast("unknown", "0.173.0")).toBe(false);
});

// Regression case: t3-orchestration-tools-listed. T3 gives every session its own server, whatever the runtime: no
// agent launches, steers, waits on or reads a T3 thread, schedules, or changes T3's servers, under any form of the name.
test("t3-orchestration-tools-listed: every T3 tool is refused on every runtime's name for it; Life's and other tools are not", () => {
  for (const tool of [
    "mcp__t3-code__t3_thread_launch",
    "mcp__t3-code__delegate_task",
    "mcp__t3-code__schedule_task",
    "mcp__t3-code__t3_mcp_server_update",
    "mcp__t3_code__t3_thread_read",
    "mcp__t3_code_direct__delegate_task",
    "mcp__t3-code-direct__t3_thread_wait",
  ]) {
    expect(sendRefusalOf({ tool_input: {}, tool_name: tool }, facts)).toContain(
      "T3's own tools"
    );
    expect(new RegExp(`^(${SEND_GUARD_HOOK.matcher})$`).test(tool)).toBe(true);
  }
  for (const tool of [
    "mcp__agent_service__finish_assignment",
    "mcp__life_connector__read_day",
    "mcp__t3docs__search",
    "mcp__made_up_t3_code__read",
  ]) {
    expect(
      sendRefusalOf({ tool_input: {}, tool_name: tool }, facts)
    ).toBeUndefined();
  }
});

test("a helper's call to the agent tool server is refused, the agent's own and a helper's other calls are not", () => {
  const agentToolConnection = {
    tool_input: {},
    tool_name: "mcp__agent_service__finish_assignment",
  };
  expect(
    sendRefusalOf({ ...agentToolConnection, isHelper: true }, facts)
  ).toContain("a helper through the agent tool server");
  expect(sendRefusalOf(agentToolConnection, facts)).toBeUndefined();
  // The hook runs on every tool its matcher names: MCP servers' too, the agent tool server's and any other.
  for (const tool of [
    "mcp__agent_service__finish_assignment",
    "mcp__made_up__send",
    "Bash",
  ]) {
    expect(new RegExp(`^(${SEND_GUARD_HOOK.matcher})$`).test(tool)).toBe(true);
  }
  expect(
    sendRefusalOf({ ...bash("ls"), isHelper: true }, facts)
  ).toBeUndefined();
});

test("the hook keeps a call once it ran (`PostToolUse`) as an act under its session; a call only asked, or a read, is none", async () => {
  const dir = mkdtempSync(join(tmpdir(), "life-agent-acts-"));
  const acts = join(dir, "agent-acts.jsonl");
  const run = (call: object) =>
    exec(["sh", "-c", SEND_GUARD_HOOK.command], {
      env: {
        [AGENT_ACTS_ENV]: acts,
        LIFE_BUN: process.execPath,
        LIFE_SEND_FACTS: JSON.stringify(facts),
        LIFE_SEND_GUARD: join(import.meta.dir, "send-guard-hook.ts"),
        PATH: process.env.PATH ?? "",
      },
      stdin: JSON.stringify(call),
    });
  const ran = { hook_event_name: "PostToolUse" };
  // Asked: the guard lets it through, nothing is kept yet.
  expect((await run({ ...bash("rm a.txt"), session_id: "t1" })).code).toBe(0);
  await run({ ...bash("rm a.txt"), ...ran, session_id: "t1" });
  await run({ ...bash("rm b.txt"), ...ran, session_id: "t2" });
  await run({ ...bash("ls"), ...ran, session_id: "t1" });
  expect(
    (await run({ ...bash("imsg send --to +15550100 hi"), session_id: "t1" }))
      .code
  ).toBe(2);
  // After a call, the hook never fails it, even unreadable.
  expect((await run({ ...ran, tool_name: 1 })).code).toBe(0);
  expect(
    readFileSync(acts, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .map((a) => [a.session, a.target])
  ).toEqual([
    ["t1", "rm"],
    ["t2", "rm"],
  ]);
});

test("an agent's act names the programs a shell ran and the files written, never an argument; reads are no act", () => {
  expect(
    programsOf(
      "cd /x && API_KEY=s3cr3t git push origin main; ls -la | rg foo && /usr/bin/curl -X POST https://a.test"
    )
  ).toEqual(["git push", "curl"]);
  expect(programsOf('echo "hi" && cat f | wc -l')).toEqual([]);
  // A write by redirection is an act, named without its path; fd duplications, /dev/null and quoted text are not.
  expect(programsOf("echo x >> notes.md")).toEqual(["> file"]);
  expect(programsOf('echo x > "my notes.md"')).toEqual(["> file"]);
  expect(programsOf("make &> out.log; make &>> out.log")).toEqual([
    "make",
    "> file",
  ]);
  expect(programsOf("make &> /dev/null")).toEqual(["make"]);
  expect(programsOf("cat a>b && ls 2> err.log")).toEqual(["> file"]);
  expect(
    programsOf('ls 2>&1 >/dev/null; rg x 2> /dev/null; echo "a > b"')
  ).toEqual([]);
  // A secret in a subcommand's place has digits: never kept.
  expect(programsOf("deploy tok3n")).toEqual(["deploy"]);
});

test("tool activity omits read-only calls and private arguments", () => {
  expect(
    agentActOf({ tool_input: { command: "rm -rf build" }, tool_name: "Bash" })
  ).toEqual({ target: "rm", tool: "Bash" });
  expect(
    agentActOf({ tool_input: { command: "git status" }, tool_name: "bash" })
  ).toBeUndefined();
  expect(
    agentActOf({
      tool_input: { content: "a secret", file_path: "/r/a.ts" },
      tool_name: "Write",
    })
  ).toEqual({ target: "/r/a.ts", tool: "Write" });
  expect(
    agentActOf({
      tool_input: {
        command: "*** Begin Patch\n*** Add File: made.txt\n+hi\n*** End Patch",
      },
      tool_name: "apply_patch",
    })
  ).toEqual({ target: "made.txt", tool: "apply_patch" });
  expect(
    agentActOf({
      tool_input: { body: "x" },
      tool_name: "mcp__made_up__create_issue",
    })
  ).toEqual({ target: "", tool: "mcp__made_up__create_issue" });
  for (const toolName of [
    "mcp__made_up__read_page",
    "mcp__agent_service__finish_assignment",
    "mcp__life_connector__read_chat_history",
    "Read",
    "WebFetch",
  ]) {
    expect(
      agentActOf({ tool_input: { url: "u" }, tool_name: toolName })
    ).toBeUndefined();
  }
});

test("send-guard-owner-writes-all-forms: every OWNER_WRITES entry is refused in 4 shell forms and prefixes; status reads stay allowed", () => {
  for (const [command, verbs] of Object.entries(OWNER_WRITES)) {
    const invocations =
      verbs === true
        ? [command, `-- ${command}`, `${command} --`, `${command} --yes`]
        : verbs.flatMap((verb) => [
            `${command} ${verb}`,
            `-- ${command} ${verb}`,
            `${command} -- ${verb}`,
            `${command} --yes ${verb}`,
          ]);
    for (const inv of invocations) {
      expect(sendRefusalOf(bash(`bun life ${inv}`), facts), inv).toContain(
        "Life's send guard refused this"
      );
    }
  }
  for (const prefix of [
    "bun apps/server/src/agent-service/life-entry.ts",
    "life",
  ]) {
    expect(
      sendRefusalOf(bash(`${prefix} change-directory-entry '{}'`), facts)
    ).toBeTruthy();
    expect(
      sendRefusalOf(bash(`${prefix} design set thread.body.size 17`), facts)
    ).toBeTruthy();
  }
  for (const allowed of [
    "web-address status",
    "web-address check example",
    "voice status",
    "chat-sync status",
    "imessage-automation status",
  ]) {
    expect(
      sendRefusalOf(bash(`bun life ${allowed}`), facts),
      allowed
    ).toBeUndefined();
  }
});

describe("tool-rename-authority", () => {
  it("only registered agents may use the internal handoff", () => {
    for (const name of ["forward_owner_ask_to_agent"]) {
      const agentToolConnection = mcp(`agent_service__${name}`);
      expect(sendRefusalOf(agentToolConnection, facts)).toBeUndefined();
      expect(
        sendRefusalOf({ ...agentToolConnection, isHelper: true }, facts)
      ).toBeDefined();
      expect(sendRefusalOf(mcp(`other__${name}`), facts)).toBeDefined();
      expect(
        sendRefusalOf(mcp(`agent_service__other__${name}`), facts)
      ).toBeDefined();
    }
  });
  it("refuses the retired MCP namespace for handoffs and writes", () => {
    for (const name of ["forward_owner_ask_to_agent", ...CONNECTOR_WRITES]) {
      expect(sendRefusalOf(mcp(`desk__${name}`), facts)).toBeDefined();
    }
  });
  it("refuses connector writes in full and shortened forms", () => {
    for (const name of CONNECTOR_WRITES) {
      expect(sendRefusalOf(mcp(`life__${name}`), facts)).toBeDefined();
      expect(
        sendRefusalOf(mcp(`life__${name.slice(0, -1)}_0123456789ab`), facts)
      ).toBeDefined();
    }
  });
});

test("Windows Claude checks PowerShell commands and logs only their actions", () => {
  const call = (command: string) => ({
    tool_input: { command },
    tool_name: "PowerShell",
  });
  for (const command of [
    "GOG.EXE GMAIL SEND",
    '& "C:\\Life App\\life.exe" sign-in claude',
    "GH.exe pr comment",
    "Send-MailMessage -Subject hello",
    "resend.exe emails send --to other@example.com",
  ]) {
    expect(sendRefusalOf(call(command), facts)).toBeDefined();
  }
  expect(sendRefusalOf(call("Get-Location"), facts)).toBeUndefined();
  expect(agentActOf(call("Set-Content confidential value"))).toEqual({
    target: "Set-Content",
    tool: "PowerShell",
  });
});
