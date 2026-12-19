import { expect, test } from "bun:test";
import { readMatterById } from "../../memory/matters/matter-index-reads";
import { toDo, withBook } from "../test-support/test-agent-service";
import { endStepsOfWork } from "./assignment-writes";

// An agent closes the steps its work completed (the owner's ruling of 19 Dec 2026: no forced closing card). Made-up
// matter, steps and refs.

const MATTER = "matter_00000000e5d1";
const PAY = "obs_00000000e5d1";
const TELL = "obs_00000000e5d2";

test("an agent ends its matter's steps its work did, citing proof; the last one closes the matter; an unknown step writes nothing", async () => {
  await withBook(
    [toDo(PAY, "I'll pay the plumber"), toDo(TELL, "I'll tell Sam")],
    { id: MATTER, steps: [PAY, TELL] },
    async () => {
      const s = { matter_id: MATTER };
      expect(endStepsOfWork(s, ["obs_00000000ffff"], ["mail:paid"])).toEqual({
        error: `Not done: ${MATTER} has no step obs_00000000ffff (\`read_matter\` lists its steps).`,
      });
      const first = endStepsOfWork(s, [PAY], ["mail:receipt-made-up"]);
      expect(first).toMatchObject({ isMatterClosed: false });
      expect("ended" in first && first.ended).toHaveLength(1);
      // Again: already ended, nothing more to write.
      expect(endStepsOfWork(s, [PAY], ["mail:receipt-made-up"])).toEqual({
        ended: [],
        isMatterClosed: false,
      });
      expect(
        endStepsOfWork(s, [TELL], ["msg:whatsapp|told-sam"])
      ).toMatchObject({ isMatterClosed: true });
      expect(readMatterById(MATTER)?.steps.map((x) => x.ending)).toEqual([
        "done",
        "done",
      ]);
      expect(endStepsOfWork({ matter_id: null }, [PAY], ["mail:x"])).toEqual({
        error: "Not done: this assignment works no matter.",
      });
    }
  );
});
