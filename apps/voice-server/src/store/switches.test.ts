import { expect, test } from "bun:test";
import { processingSwitches } from "@voice/db/schema";
import { testDb } from "../test-support/testing";
import { loadSwitches, setSwitches } from "./switches";

test("dictation-default-is-mac: mac-only-field-dictation ignores even an old instant preference", () => {
  const store = testDb();
  try {
    setSwitches(store.db, { transcriber: "local" });
    store.db
      .update(processingSwitches)
      .set({ dictationHeard: "instant" })
      .run();
    expect(loadSwitches(store.db)).not.toHaveProperty("dictationHeard");
    expect(setSwitches(store.db, { ai: true }).after.transcriber).toBe("local");
    store.db.delete(processingSwitches).run();
    expect(loadSwitches(store.db)).not.toHaveProperty("dictationHeard");
  } finally {
    store.drop();
  }
});
