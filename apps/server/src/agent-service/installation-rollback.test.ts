import { describe, expect, it } from "bun:test";
import { installNaming } from "../host/backups/migration-install";
import { changes, fingerprint } from "../host/backups/migration-snapshot";
import { convertInstallation } from "./convert-installation";
import { fixture } from "./test-support/installation-fixture";

describe("naming-installation", (): void => {
  const count: number = changes.length * 2 + 1;
  for (let stop = 1; stop <= count; stop += 1) {
    it(`naming-installation: interrupted switch restores bytes and Git pointer at ${stop}`, async (): Promise<void> => {
      await fixture(async (root): Promise<void> => {
        const initial = await fingerprint(root);
        let step = 0;
        const interrupt = (): void => {
          step += 1;
          if (step === stop) {
            throw new Error("interruption");
          }
        };
        await expect(
          installNaming(root, convertInstallation, interrupt)
        ).rejects.toThrow("interruption");
        expect(await fingerprint(root)).toBe(initial);
      });
    });
  }
});
