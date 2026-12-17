import "../../test-data/only-in-tests";
import { afterAll, setDefaultTimeout } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent } from "../runtimes/contract";
import type { PiRow } from "../runtimes/pi/pi-connection";
import { runtimeFakeCommand } from "./runtime-fakes";
import { TEST_RUNTIME_TIMEOUT_MS } from "./test-launch";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const dir = mkdtempSync(join(tmpdir(), "life-pi-conn-"));
afterAll(() => rmSync(dir, { force: true, recursive: true }));

const agent: Agent = {
  power: "full",
  agentToolConnection: { key: "door-key", url: "http://127.0.0.1:1/door" },
  effort: null,
  folder: dir,
  id: "agt_made",
  model: null,
  title: "Made-up agent",
};

function fakePiRow(script: string, seenFile = ""): PiRow {
  const command = runtimeFakeCommand(script);
  return {
    block: () => Promise.resolve(undefined),
    link: (ref) => `pi://${ref}`,
    readExchanges: () => Promise.resolve([]),
    readSessionState: () => Promise.resolve("idle"),
    spawn: () =>
      Promise.resolve({
        command,
        env: { LIFE_RUNTIME_FAKE_SEEN: seenFile },
        inForceFile: join(dir, "in-force.txt"),
      }),
  };
}

export { agent, dir, fakePiRow };
