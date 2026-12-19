import { afterEach, expect, test } from "bun:test";
import type { T3Lineage } from "./t3-tool-claims";
import {
  armT3Tools,
  claimT3Tools,
  disarmT3Tools,
  readT3LineageWith,
  t3BridgeSecret,
} from "./t3-tool-claims";

// A delegated thread's bridge claims its armed root's turn by T3 lineage, and nothing else.

const LINEAGE: Record<string, T3Lineage> = {
  "thread-child": {
    parentThreadId: "thread-root",
    relationshipToParent: "subagent",
  },
  "thread-grandchild": {
    parentThreadId: "thread-child",
    relationshipToParent: "subagent",
  },
  "thread-fork": {
    parentThreadId: "thread-root",
    relationshipToParent: "fork",
  },
  "thread-other": { parentThreadId: null, relationshipToParent: null },
};
const secret = t3BridgeSecret();

afterEach(() => {
  disarmT3Tools("thread-root");
  readT3LineageWith(undefined);
});

test("a delegated child, and its own child, claim the armed root's turn with its power, once per door each", async () => {
  readT3LineageWith((id) => Promise.resolve(LINEAGE[id]));
  armT3Tools("thread-root", "agt_test", "trn_test_root");
  const root = {
    agentId: "agt_test",
    door: "mcp" as const,
    key: "trn_test_root",
  };
  expect(await claimT3Tools("thread-child", "mcp", secret)).toEqual(root);
  expect(await claimT3Tools("thread-child", "mcp", secret)).toBeUndefined();
  expect((await claimT3Tools("thread-child", "reads", secret))?.key).toBe(
    "trn_test_root"
  );
  expect(await claimT3Tools("thread-grandchild", "mcp", secret)).toEqual(root);
  // The root's own bridge still claims its doors: the children's claims are their own.
  expect(await claimT3Tools("thread-root", "mcp", secret)).toEqual(root);
  expect(await claimT3Tools("thread-child", "mcp", "wrong")).toBeUndefined();
});

test("an unrelated thread and a fork of the root are refused", async () => {
  readT3LineageWith((id) => Promise.resolve(LINEAGE[id]));
  armT3Tools("thread-root", "agt_test", "trn_test_root");
  expect(await claimT3Tools("thread-other", "mcp", secret)).toBeUndefined();
  expect(await claimT3Tools("thread-fork", "mcp", secret)).toBeUndefined();
  expect(await claimT3Tools("thread-unknown", "mcp", secret)).toBeUndefined();
});

test("a child is refused once the root's turn ended, and a new turn's arming starts its children afresh", async () => {
  readT3LineageWith((id) => Promise.resolve(LINEAGE[id]));
  armT3Tools("thread-root", "agt_test", "trn_test_a");
  disarmT3Tools("thread-root");
  expect(await claimT3Tools("thread-child", "mcp", secret)).toBeUndefined();
  armT3Tools("thread-root", "agt_test", "trn_test_b");
  expect((await claimT3Tools("thread-child", "mcp", secret))?.key).toBe(
    "trn_test_b"
  );
});

test("a root disarmed while its child's lineage is read gives the child nothing", async () => {
  const read = Promise.withResolvers<T3Lineage | undefined>();
  readT3LineageWith(() => read.promise);
  armT3Tools("thread-root", "agt_test", "trn_test_root");
  const claim = claimT3Tools("thread-child", "mcp", secret);
  disarmT3Tools("thread-root");
  read.resolve(LINEAGE["thread-child"]);
  expect(await claim).toBeUndefined();
});

test("a lineage that can't be read refuses: no reader, a failed read, none", async () => {
  armT3Tools("thread-root", "agt_test", "trn_test_root");
  expect(await claimT3Tools("thread-child", "mcp", secret)).toBeUndefined();
  readT3LineageWith(() => Promise.reject(new Error("T3 is down")));
  expect(await claimT3Tools("thread-child", "mcp", secret)).toBeUndefined();
  readT3LineageWith(() => Promise.resolve(undefined));
  expect(await claimT3Tools("thread-child", "mcp", secret)).toBeUndefined();
});
