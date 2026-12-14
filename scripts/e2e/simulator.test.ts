import { describe, expect, test as it } from "bun:test";
import { phoneTestSimulator } from "./simulator";

const interactive = {
  deviceTypeIdentifier: "test-phone-type",
  isAvailable: true,
  name: "iPhone 18 Pro",
  state: "Booted",
  udid: "interactive",
};

function fixture(state?: string): {
  commands: string[][];
  run: (cmd: string[]) => Promise<string>;
} {
  const commands: string[][] = [];
  const devices = [interactive];
  if (state) {
    devices.push({ ...interactive, name: "e2e-1", state, udid: "reserved" });
  }
  const run = (cmd: string[]): Promise<string> => {
    commands.push(cmd.slice(2));
    const runtime = {
      identifier: "runtime",
      platform: "iOS",
      supportedDeviceTypes: [{ identifier: "test-phone-type" }],
    };
    return Promise.resolve(
      cmd[2] === "create"
        ? "new-runner\n"
        : JSON.stringify({ devices: { runtime: devices }, runtimes: [runtime] })
    );
  };
  return { commands, run };
}

describe("phone test simulator isolation", () => {
  it("first phone run creates an empty runner without cloning or shutting down an interactive phone", async () => {
    const { commands, run } = fixture();
    expect(await phoneTestSimulator(run)).toBe("new-runner");
    expect(commands).toStrictEqual([
      ["list", "devices", "-j"],
      ["list", "runtimes", "-j"],
      ["create", "e2e-1", "test-phone-type", "runtime"],
    ]);
  });

  it("reuse only a shut down runner and leave a busy phone alone", async () => {
    const idle = fixture("Shutdown");
    expect(await phoneTestSimulator(idle.run)).toBe("reserved");
    expect(idle.commands).toStrictEqual([["list", "devices", "-j"]]);
  });
  it.each(["Booted", "Booting", "Shutting Down"])(
    "leaves a %s phone alone",
    async (state) => {
      const busy = fixture(state);
      await expect(phoneTestSimulator(busy.run)).rejects.toThrow(state);
      expect(busy.commands).toStrictEqual([["list", "devices", "-j"]]);
    }
  );
});
