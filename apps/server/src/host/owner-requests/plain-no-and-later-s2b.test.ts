import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { rmSync } from "node:fs";
import { DAY, HOUR } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import { deliveriesFileOf } from "../../memory/matters/matter-delivery";
import { readLaterUntil } from "../../memory/owner-requests/defer-owner-request";
import {
  OWNER_REQUESTS,
  SubmittedRequestDetails,
} from "../../memory/owner-requests/submitted-request-events";
import {
  isPlainNoOf,
  readAll,
} from "../../memory/owner-requests/submitted-request-state";
import {
  CORRECTIONS,
  LEDGER,
  MATTER_LOG,
} from "../../memory/store/memory-paths";
import { LedgerEntry } from "../../records/ledger-entry";
import { action } from "../../test-data/record-fixtures";
import { seedMatterEvents } from "../../test-data/test-matters";
import { answerWithResult } from "./answer-result";
import { readPendingOwnerRequests } from "./inbox";

const NOW = new Date("2026-12-18T10:00:00.000Z");

const clean = (): void => {
  setSystemTime();
  rmSync(CORRECTIONS, { force: true });
  rmSync(OWNER_REQUESTS, { force: true });
  rmSync(MATTER_LOG, { force: true });
  rmSync(`${MATTER_LOG}.sqlite`, { force: true });
  rmSync(LEDGER, { force: true });
  rmSync(deliveriesFileOf(MATTER_LOG), { force: true });
};

beforeEach(() => {
  clean();
  setSystemTime(NOW);
});
afterEach(clean);

const callAnswer = (
  ref: string,
  answer: Parameters<typeof answerWithResult>[1]
) =>
  answerWithResult(ref, answer, {
    isHisPhone: true,
    reader: { clientId: "phone", kind: "app" as const },
    report: () => undefined,
  });

const seedCard = (card: {
  askAgainAt?: string;
  deadline?: string;
  draft?: { channel: "whatsapp"; chat: string; text: string; to: string };
  id: string;
  multiSelect?: true;
  options: {
    icon?: "done" | "drop" | "no" | "send";
    id: string;
    label: string;
    outgoing?: true;
  }[];
}): void => {
  appendJsonl(OWNER_REQUESTS, SubmittedRequestDetails, [
    {
      ask: "Review this request.",
      ...(card.askAgainAt === undefined ? {} : { askAgainAt: card.askAgainAt }),
      asker: "agent_service",
      at: NOW.toISOString(),
      context: "Context for test.",
      deadline:
        card.deadline ?? new Date(NOW.getTime() + 2 * DAY).toISOString(),
      ...(card.draft === undefined ? {} : { draft: card.draft }),
      id: card.id,
      kind: "asked",
      links: [],
      ...(card.multiSelect === true ? { multiSelect: true } : {}),
      onSilence: null,
      options: card.options,
      question: "What should Life do?",
      recommended: card.options[0]?.id ?? "yes",
      schemaVersion: 3,
      title: "Test card",
    },
  ]);
};

const readInboxCards = async () => {
  const res = await readPendingOwnerRequests(50, { his: true });
  return "requestsForOwner" in res ? res.requestsForOwner : [];
};

test("S2b follow-up: wire sets plainNo on every plain-no option across draft, single-select, and multi-select cards", async () => {
  const draft = {
    channel: "whatsapp" as const,
    chat: "whatsapp:33600000001@s.whatsapp.net",
    text: "On my way.",
    to: "Clara",
  };
  const plainNoIds = [
    "no",
    "skip",
    "cancel",
    "decline",
    "dismiss",
    "dont",
    "dont-send",
    "stop",
    "drop",
  ] as const;

  for (const [index, plainId] of plainNoIds.entries()) {
    seedCard({
      draft,
      id: `dec_2bf0000000${String(index).padStart(2, "0")}`,
      options: [
        { id: "send", label: "Send", outgoing: true },
        { id: plainId, label: "Leave it" },
      ],
    });
  }
  // Draft card whose plain-no option uses an arbitrary id with icon "no".
  seedCard({
    draft,
    id: "dec_2bf000000090",
    options: [
      { id: "send", label: "Send", outgoing: true },
      { icon: "no", id: "leave-unsent", label: "Leave it" },
    ],
  });
  // Single-select non-draft card: Life's added Drop and an asker's plain-no both carry plainNo.
  seedCard({
    id: "dec_2bf000000091",
    options: [
      { id: "go", label: "Book it" },
      { id: "wait", label: "Ask Monday" },
    ],
  });
  // Multi-select card: plainNo marks only its plain-no option.
  seedCard({
    id: "dec_2bf000000092",
    multiSelect: true,
    options: [
      { id: "a", label: "Venue A" },
      { id: "b", label: "Venue B" },
      { id: "skip", label: "Neither" },
    ],
  });

  const cards = await readInboxCards();

  for (const [index, plainId] of plainNoIds.entries()) {
    const id = `dec_2bf0000000${String(index).padStart(2, "0")}`;
    const card = cards.find((c) => c.ref === id);
    expect(card).toBeDefined();
    const byId = new Map(card?.options.map((o) => [o.id, o]));
    expect(byId.get("send")?.plainNo).toBeUndefined();
    expect(byId.get(plainId)?.plainNo).toBe(true);
    expect(byId.get("take-over")?.plainNo).toBeUndefined();
    expect(byId.get("no-reply")?.plainNo).toBe(true);
  }

  const iconNoCard = cards.find((c) => c.ref === "dec_2bf000000090");
  expect(
    iconNoCard?.options.find((o) => o.id === "leave-unsent")?.plainNo
  ).toBe(true);
  expect(
    iconNoCard?.options.find((o) => o.id === "send")?.plainNo
  ).toBeUndefined();
  expect(
    iconNoCard?.options.find((o) => o.id === "take-over")?.plainNo
  ).toBeUndefined();
  expect(iconNoCard?.options.find((o) => o.id === "no-reply")?.plainNo).toBe(
    true
  );

  const singleCard = cards.find((c) => c.ref === "dec_2bf000000091");
  expect(
    singleCard?.options.find((o) => o.id === "go")?.plainNo
  ).toBeUndefined();
  expect(singleCard?.options.find((o) => o.id === "drop")?.plainNo).toBe(true);

  const multiCard = cards.find((c) => c.ref === "dec_2bf000000092");
  expect(multiCard?.options.find((o) => o.id === "a")?.plainNo).toBeUndefined();
  expect(multiCard?.options.find((o) => o.id === "b")?.plainNo).toBeUndefined();
  expect(multiCard?.options.find((o) => o.id === "skip")?.plainNo).toBe(true);

  // Outgoing options are never classified as plainNo, even with a plain-no id or icon.
  expect(isPlainNoOf({ icon: "no", id: "drop", outgoing: true })).toBe(false);
});

test("S2b follow-up: Later with no until uses the card's persisted askAgainAt on draft and your move cards", async () => {
  const draftAskAgainAt = new Date(NOW.getTime() + 6 * HOUR).toISOString();
  const draftId = "dec_2bf000000101";
  seedCard({
    askAgainAt: draftAskAgainAt,
    deadline: new Date(NOW.getTime() + 2 * DAY).toISOString(),
    draft: {
      channel: "whatsapp",
      chat: "whatsapp:33600000001@s.whatsapp.net",
      text: "Will confirm soon.",
      to: "Clara",
    },
    id: draftId,
    options: [
      { id: "send", label: "Send", outgoing: true },
      { id: "dont-send", label: "Don't send" },
    ],
  });

  const matterId = "matter_2bf000000102";
  const stepRef = "entry_2bf000000102";
  const stepAskAgainAt = new Date(NOW.getTime() + 8 * HOUR).toISOString();
  appendJsonl(LEDGER, LedgerEntry, [
    action({
      after: { list: "Home", title: "Send signed form" },
      at: "2026-12-18T09:00:00.000Z",
      id: stepRef,
      target: "reminder:form01",
    }),
  ]);
  seedMatterEvents([
    {
      at: "2026-12-18T09:00:00.000Z",
      deadline: new Date(NOW.getTime() + 3 * DAY).toISOString(),
      goal: "Send signed form",
      id: matterId,
      matterKey: matterId,
      primary: { at: "2026-12-18T09:00:00.000Z", ref: stepRef },
      steps: [
        {
          askAgainAt: stepAskAgainAt,
          due: "2026-12-21",
          kind: "todo_item",
          ref: stepRef,
          text: "Send signed form",
        },
      ],
      title: "Signed form",
    },
  ]);

  const before = await readInboxCards();
  const draftCard = before.find((c) => c.ref === draftId);
  const moveCard = before.find(
    (c) => c.group === "your move" && c.matter?.id === matterId
  );
  expect(draftCard?.askAgainAt).toBe(draftAskAgainAt);
  expect(moveCard?.askAgainAt).toBe(stepAskAgainAt);

  // Answer Later with NO `until` and NO `cardVersion` on the draft card.
  const draftLater = await callAnswer(draftId, { options: ["later"] });
  expect(draftLater).toMatchObject({
    changed: {
      answer: "later",
      until: draftAskAgainAt,
    },
  });
  expect(readLaterUntil(NOW)(draftId)).toBe(draftAskAgainAt);
  expect(readAll().get(draftId)?.answer).toBeUndefined();

  // Answer Later with NO `until` on the `your move` card.
  const moveRef = moveCard?.ref ?? "";
  const moveLater = await callAnswer(moveRef, { options: ["later"] });
  expect(moveLater).toMatchObject({
    changed: {
      answer: "later",
      until: stepAskAgainAt,
    },
  });

  // Both cards are held until their exact `askAgainAt` times (and released immediately after).
  expect(readLaterUntil(NOW)(moveRef)).toBe(stepAskAgainAt);
  expect(
    readLaterUntil(new Date(Date.parse(draftAskAgainAt) + 1))(draftId)
  ).toBeUndefined();
  expect(
    readLaterUntil(new Date(Date.parse(stepAskAgainAt) + 1))(moveRef)
  ).toBeUndefined();
  const after = await readInboxCards();
  expect(after.some((c) => c.ref === moveRef)).toBe(false);
});
