import { expect, test as it, setDefaultTimeout } from "bun:test";
import { runtimeFakeCommand } from "../../test-support/runtime-fakes";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";

import { piRuntime } from "./pi-runtime";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, row } = setupPiRuntime();

const HOLDER_READY = /^\d+ ready\n$/;

it("pi-foreign-session-holder-ready: a session another process holds reads as running, and is never sent beside it; Life's own warm one lets it go", async () => {
  const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
  const held = await pi.talk(agent, null, "Hi.", () => undefined);
  await held.ended;
  expect(await pi.state(held.ref)).toBe("idle");
  // The shell waits for its child: the holder is not Life's own direct child and inherits its pipes.
  const holder = runtimeFakeCommand(
    'console.log(process.pid + " ready"); process.stdin.resume();'
  );
  const launcher = Bun.spawn(
    [
      "bash",
      "-c",
      `exec 3<&0; (exec -a "pi --session ${held.ref}" ${holder.map((arg) => JSON.stringify(arg)).join(" ")} <&3) & wait`,
    ],
    { stderr: "inherit", stdin: "pipe", stdout: "pipe" }
  );
  const output = launcher.stdout.getReader();
  let pid: number | undefined;
  try {
    const ready = await output.read();
    const line = new TextDecoder().decode(ready.value);
    expect(line).toMatch(HOLDER_READY);
    pid = Number(line.split(" ")[0]);
    expect(await pi.state(held.ref)).toBe("running");
    await expect(pi.send(agent, held.ref, "A wake.")).rejects.toThrow();
  } finally {
    if (pid) {
      process.kill(pid, "SIGTERM");
    }
    launcher.stdin.end();
    expect((await output.read()).done).toBe(true);
    await launcher.exited;
    await pi.stop(held.ref);
  }
  expect(await pi.state(held.ref)).toBe("idle");
});
