import { expect, test } from "bun:test";
import { supervisedOf } from "./supervised";

test("a host keeps the archive, the gateway and the watcher always, chat-sync on the Mac only, and the agent service only while it is on", () => {
  expect(
    supervisedOf({ agentService: false, hasVoiceKey: false, windows: false })
  ).toEqual([["archive"], ["gateway"], ["watch"], ["chat-sync"]]);
  expect(
    supervisedOf({ agentService: true, hasVoiceKey: false, windows: false })
  ).toEqual([
    ["archive"],
    ["gateway"],
    ["watch"],
    ["chat-sync"],
    ["agent-service"],
  ]);
  expect(
    supervisedOf({ agentService: true, hasVoiceKey: false, windows: true })
  ).toEqual([["archive"], ["gateway"], ["watch"], ["agent-service"]]);
});

test("voice's server runs as a supervised command only on Windows with its key", () => {
  expect(
    supervisedOf({ agentService: false, hasVoiceKey: true, windows: false })
  ).toEqual([["archive"], ["gateway"], ["watch"], ["chat-sync"]]);
  expect(
    supervisedOf({ agentService: false, hasVoiceKey: false, windows: true })
  ).toEqual([["archive"], ["gateway"], ["watch"]]);
  expect(
    supervisedOf({ agentService: true, hasVoiceKey: true, windows: true })
  ).toEqual([
    ["archive"],
    ["gateway"],
    ["watch"],
    ["agent-service"],
    ["voice", "run", "server"],
  ]);
});
