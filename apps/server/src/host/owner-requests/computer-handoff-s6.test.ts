import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DAY } from "../../core/clock";
import { LIFE_STATE_DIR } from "../../core/paths";
import { HOME } from "../../core/platform";
import { ACCESS_STATUSES } from "../../memory/asks/access";
import {
  COMPUTER_HANDOFFS,
  readComputerHandoff,
} from "../../memory/asks/computer-handoff";
import { STALE_OWNER_REQUEST } from "../../memory/owner-requests/owner-request-version";
import { submitOwnerRequest } from "../../memory/owner-requests/submit-owner-request";
import { OWNER_REQUESTS } from "../../memory/owner-requests/submitted-request-events";
import { BRIDGES } from "../../sources/matrix/matrix-homeserver";
import { LOCAL_PORT } from "../connector/connector-http";
import { keyRefusal, localKey } from "../connector/local-key";
import { createStatusReads } from "../http/status-reads";
import { checkMessagesAutomation } from "../setup/mac-access";
import { openComputerHandoffAction } from "../setup/open-computer-handoff";
import { answerWithResult } from "./answer-result";
import { lookForAccessDone } from "./done-seen";
import { readPendingOwnerRequests } from "./inbox";

// End-to-end consumer proof for Vertical 1 S6 PR 1:
// 1. `done-seen.ts` and phone `checkMessagesAutomation` never open permission prompts or System Settings by themselves.
// 2. "Show on my computer" on both fix cards and access cards places a step in Life's menu bar (`GET /status/handoffs`),
//    the menu bar acknowledges it (`POST /status/handoffs/ack`), and the phone gets `computerHandoff: { state: "shown" }`
//    both in `answerWithResult` and in `readPendingOwnerRequests`.
// 3. The action opens ONLY when the user explicitly clicks it in Life's menu bar (`openComputerHandoffAction`).
// 4. Stale `cardVersion` is refused before placing any handoff.

const FAKE_HELPER = join(LIFE_STATE_DIR, "fake-s6-eventkit");
const ASKED_LOG = join(LIFE_STATE_DIR, "fake-s6-eventkit-asked");
const SIGN_INS = join(BRIDGES, "sign-ins.json");

const HandoffsReplySchema = z.object({
  handoffs: z.array(
    z.object({
      acknowledgedAt: z.string().nullable(),
      action: z.object({ kind: z.string() }),
      id: z.string(),
      title: z.string(),
    })
  ),
  version: z.string(),
});

const setHelperStatuses = (statuses: Record<string, string>) => {
  mkdirSync(LIFE_STATE_DIR, { recursive: true });
  writeFileSync(
    FAKE_HELPER,
    `#!/bin/sh\nif [ "$2" = status ]; then echo '${JSON.stringify(statuses)}'; else echo "$3" >> ${ASKED_LOG}; fi\n`
  );
  chmodSync(FAKE_HELPER, 0o755);
};

const ALL_DONE = {
  accessibility: "done",
  automation: "done",
  calendars: "done",
  contacts: "done",
  photos: "done",
};

const callAnswer = (
  ref: string,
  options: string[],
  cardVersion: string,
  answerKey: string
) =>
  answerWithResult(
    ref,
    { cardVersion, options },
    {
      answerKey,
      isHisPhone: true,
      reader: { clientId: "phone", kind: "app" as const },
      report: () => undefined,
    }
  );

const readCards = async () => {
  const res = await readPendingOwnerRequests(50, { his: true });
  if ("unchanged" in res) {
    throw new Error("expected full inbox");
  }
  return res.requestsForOwner;
};

beforeEach(() => {
  rmSync(OWNER_REQUESTS, { force: true });
  rmSync(ACCESS_STATUSES, { force: true });
  rmSync(COMPUTER_HANDOFFS, { force: true });
  rmSync(ASKED_LOG, { force: true });
  rmSync(SIGN_INS, { force: true });
  mkdirSync(HOME, { recursive: true });
  setHelperStatuses({
    ...ALL_DONE,
    accessibility: "missing",
    photos: "missing",
  });
  process.env.LIFE_EVENTKIT = FAKE_HELPER;
});

afterEach(() => {
  delete process.env.LIFE_EVENTKIT;
});

afterAll(() => {
  rmSync(OWNER_REQUESTS, { force: true });
  rmSync(ACCESS_STATUSES, { force: true });
  rmSync(COMPUTER_HANDOFFS, { force: true });
  rmSync(ASKED_LOG, { force: true });
  rmSync(SIGN_INS, { force: true });
});

test("S6 PR 1 end-to-end: Show on my computer puts fix and access steps in Life's menu bar with live acknowledgement and never auto-opens prompts", async () => {
  // Seed a signed-out Messenger fix card and an access card.
  mkdirSync(BRIDGES, { recursive: true });
  writeFileSync(
    SIGN_INS,
    JSON.stringify([
      { label: "Messenger", name: "messenger", state: "signed-out" },
    ])
  );
  const accessCard = await submitOwnerRequest("planner", {
    context: "Need photo access on this computer.",
    deadline: new Date(Date.now() + 2 * DAY).toISOString(),
    doneSeenBy: "access",
    needs: [
      {
        kind: "access",
        steps: [
          { check: "photos", text: "Allow Life to see your photos" },
          { check: "contacts", text: "Allow Life to read your contacts" },
        ],
      },
    ],
    onSilence: null,
    options: [
      { id: "show", label: "Show on my computer", looks: true },
      { id: "drop", label: "Drop it" },
    ],
    question: "Allow Life to see your photos?",
    title: "Give Life photo access",
  });

  const beforeCards = await readCards();
  const messengerCard = beforeCards.find(
    (c) => c.ref === "fix:signed-out/messenger"
  );
  const openAccessCard = beforeCards.find((c) => c.ref === accessCard.id);
  if (!(messengerCard && openAccessCard)) {
    throw new Error("expected fix and access cards in inbox");
  }

  // Rule 12 + role: both cards expose role "show-on-computer" and computer wording.
  expect(messengerCard.options[0]).toMatchObject({
    id: "show-on-computer",
    label: "Show on my computer",
    role: "show-on-computer",
  });
  expect(messengerCard.context).toContain("on your computer");
  expect(openAccessCard.options[0]).toMatchObject({
    id: "show",
    role: "show-on-computer",
  });

  // Stale cardVersion is refused before writing any menu-bar handoff.
  await expect(
    callAnswer(
      messengerCard.ref,
      ["show-on-computer"],
      "0000000000000000",
      "stale-tap"
    )
  ).rejects.toThrow(STALE_OWNER_REQUEST);
  expect(readComputerHandoff(messengerCard.ref)).toBeUndefined();

  // Simulate Life.app's menu bar connected to the local gateway long-poll (`/status/handoffs`).
  const key = localKey();
  const auth = { authorization: `Bearer ${key}` };
  const jsonAuth = { ...auth, "content-type": "application/json" };
  const statusApp = createStatusReads(keyRefusal(), LOCAL_PORT);

  const initialRes = await statusApp.request(
    new Request(`http://127.0.0.1:${LOCAL_PORT}/status/handoffs`, {
      headers: auth,
    })
  );
  const initial = HandoffsReplySchema.parse(await initialRes.json());
  expect(initial.handoffs).toEqual([]);

  // Start menu bar long-poll waiting for the next handoff, and auto-ack as soon as it wakes.
  const menuBarLoop = async (afterVersion: string) => {
    const res = await statusApp.request(
      new Request(
        `http://127.0.0.1:${LOCAL_PORT}/status/handoffs?after=${afterVersion}&wait=5000`,
        { headers: auth }
      )
    );
    const reply = HandoffsReplySchema.parse(await res.json());
    const unacked = reply.handoffs
      .filter((h) => h.acknowledgedAt === null)
      .map((h) => h.id);
    if (unacked.length > 0) {
      await statusApp.request(
        new Request(`http://127.0.0.1:${LOCAL_PORT}/status/handoffs/ack`, {
          body: JSON.stringify({ ids: unacked }),
          headers: jsonAuth,
          method: "POST",
        })
      );
    }
    return reply;
  };

  // 1. Tap "Show on my computer" on Messenger fix card -> live menu bar receives & acknowledges.
  const firstWatch = menuBarLoop(initial.version);
  const fixResult = await callAnswer(
    messengerCard.ref,
    ["show-on-computer"],
    messengerCard.cardVersion,
    "tap-messenger"
  );
  const afterFixWatch = await firstWatch;
  expect(afterFixWatch.handoffs.map((h) => h.id)).toContain(messengerCard.ref);
  expect(fixResult).toMatchObject({
    changed: { answer: "show-on-computer" },
    computerHandoff: {
      id: messengerCard.ref,
      state: "shown",
      title: "Sign Messenger back in",
    },
    doneSeen: {
      line: "Shown in Life's menu bar on your computer",
      state: "not_found",
    },
  });

  // Inbox now surfaces `computerHandoff: { state: "shown" }` on the open fix card.
  const midCards = await readCards();
  expect(
    midCards.find((c) => c.ref === messengerCard.ref)?.computerHandoff
  ).toMatchObject({
    id: messengerCard.ref,
    state: "shown",
  });

  // 2. Tap "Show on my computer" on access card -> never spawns life-eventkit ask; menu bar acknowledges.
  const currentRes = await statusApp.request(
    new Request(`http://127.0.0.1:${LOCAL_PORT}/status/handoffs`, {
      headers: auth,
    })
  );
  const current = HandoffsReplySchema.parse(await currentRes.json());
  const secondWatch = menuBarLoop(current.version);
  const accessResult = await callAnswer(
    openAccessCard.ref,
    ["show"],
    openAccessCard.cardVersion,
    "tap-access"
  );
  await secondWatch;
  expect(existsSync(ASKED_LOG)).toBe(false);
  expect(accessResult).toMatchObject({
    changed: { state: "open" },
    computerHandoff: {
      id: openAccessCard.ref,
      state: "shown",
      title: "Give Life photo access",
    },
    doneSeen: {
      line: "Shown in Life's menu bar on your computer",
      state: "not_found",
    },
  });

  // 3. Phone checkMessagesAutomation with Accessibility off also puts a menu-bar step and opens no prompt.
  const msgResult = await checkMessagesAutomation(
    "fix:messages-automation/test"
  );
  expect(existsSync(ASKED_LOG)).toBe(false);
  expect(msgResult).toMatchObject({
    computerHandoff: {
      id: "fix:messages-automation/test",
    },
    kind: "done-seen",
    state: "not_found",
  });

  // 4. Only an explicit click in Life's menu bar runs the underlying access prompt action.
  const opened: string[] = [];
  await openComputerHandoffAction(openAccessCard.ref, {
    openAccess: (check, status) => {
      opened.push(`${check}:${status}`);
      return Promise.resolve();
    },
  });
  expect(opened).toEqual(["photos:missing"]);

  // 5. Once access is granted, lookForAccessDone clears the menu-bar handoff automatically.
  setHelperStatuses(ALL_DONE);
  await lookForAccessDone();
  expect(readComputerHandoff(openAccessCard.ref)).toBeUndefined();
});
