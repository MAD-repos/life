import { describe, expect, mock, test } from "bun:test";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { assignmentOf } from "../../agent-service-reads/agent-service-read";
import { DAY } from "../../core/clock";
import { OWNER_ASKER } from "../../core/life-names";
import { readOpenRequestForOwner } from "../../host/owner-requests/inbox";
import {
  answerRequestForOwner,
  LATER,
} from "../../memory/owner-requests/answer-owner-request";
import { answerSubmittedRequest } from "../../memory/owner-requests/answer-submitted-request";
import { withdrawAnswer } from "../../memory/owner-requests/owner-request-after-answer";
import {
  SIGN_IN_IS_A_WORKERS,
  submitOwnerRequest,
} from "../../memory/owner-requests/submit-owner-request";
import {
  endAssignment,
  openAssignment,
  register,
} from "../assignments/assignment-writes";
import { submitAgentRequest } from "../owner-requests/owner-request-asks";
import {
  ahead,
  matterView,
  setup,
  withMatters,
} from "../test-support/test-agent-service";

// A declined sign-in, enforced in code across workers (the Vault plan, "Handoff"): his decline on a matter refuses
// every later sign-in card to that site on it, from a replacement worker, with another account or the site's reset
// page; another site stays askable; only his Undo of that answer reopens it. His sign-in goes only through its own
// form, never `answer_request_for_owner`, and a sign-in card takes none of his words.

let canSignIn = true;
mock.module("../../memory/asks/sign-in-ready", () => ({
  canSignInNow: () => canSignIn,
}));

type Card = Record<string, unknown>;

const signInCard = (url: string, account = "work", kit = "test_kit"): Card => ({
  ask: "Sign in for the invoice",
  context: "The November invoice is behind a made-up sign-in.",
  deadline: ahead(DAY),
  needs: [{ account, kind: "signin", url }],
  options: [
    { id: "sign-in", label: "Sign in", signsIn: true },
    { id: "skip", label: "Use receipt" },
  ],
  question: "Sign in to get the invoice?",
  recommended: "sign-in",
  subject: `obs_${kit}`,
  title: "November invoice",
});

const workerOn = (
  agentService: ReturnType<typeof setup>["agentService"],
  kit = "test_kit"
): AssignmentRow => {
  const agent = register(agentService, {
    brief: "Test brief",
    runtime: "fake",
  });
  const s = assignmentOf(
    agentService.db,
    openAssignment(agentService, agent, {
      matter: `mat_${kit}`,
      openedBy: "owner",
    })
  );
  if (!s) {
    throw new Error("no assignment");
  }
  return s;
};

const VIEWS = [
  matterView("mat_test_kit", ["obs_test_kit"]),
  matterView("mat_decline_kit", ["obs_decline_kit"]),
  matterView("mat_undo_kit", ["obs_undo_kit"]),
  matterView("mat_owner_kit", ["obs_owner_kit"]),
  matterView("mat_worker_kit", ["obs_worker_kit"]),
  matterView("mat_planner_kit", ["obs_planner_kit"]),
];

type AgentService = ReturnType<typeof setup>["agentService"];

/** A first worker's sign-in card on the matter, not yet answered. */
const askedSignIn = async (
  kit: string
): Promise<{
  agentService: AgentService;
  first: AssignmentRow;
  id: string;
}> => {
  const { agentService } = setup();
  const first = workerOn(agentService, kit);
  const { id } = await withMatters(VIEWS, () =>
    submitAgentRequest(
      agentService,
      first,
      signInCard("https://accounts.example.com/login", "work", kit)
    )
  );
  return { agentService, first, id };
};

/** His decline of the first worker's card, that worker ended, and a replacement's sign-in ask on the same matter. */
const declinedSignIn = async (
  kit: string
): Promise<{
  ask: (url: string, account?: string) => Promise<string>;
  id: string;
}> => {
  const { agentService, first, id } = await askedSignIn(kit);
  await answerSubmittedRequest(id, ["skip"]);
  await endAssignment(agentService, first, "done");
  const replacement = workerOn(agentService, kit);
  const ask = (url: string, account?: string): Promise<string> =>
    withMatters(VIEWS, () =>
      submitAgentRequest(
        agentService,
        replacement,
        signInCard(url, account, kit)
      )
    ).then(
      () => "asked",
      (error: unknown) => String(error)
    );
  return { ask, id };
};

describe("his answer to a sign-in card", () => {
  test("his sign-in goes only through its own form, and the card takes no words, Later's included", async () => {
    const { id } = await askedSignIn("test_kit");
    await expect(answerSubmittedRequest(id, ["sign-in"])).rejects.toThrow(
      "its sign-in goes through his card's own sign-in form only."
    );
    await expect(
      answerSubmittedRequest(id, [], "made-up words")
    ).rejects.toThrow("a sign-in card takes no words");
    // Later keeps a note as a deferral's words: refused on a sign-in card before it is written.
    const open = await withMatters(VIEWS, () => readOpenRequestForOwner(id));
    await expect(
      answerRequestForOwner(
        open,
        { note: "made-up words", options: [LATER] },
        "connector"
      )
    ).rejects.toThrow("a sign-in card takes no words");
    await expect(
      answerRequestForOwner(
        open,
        { note: "   ", options: [LATER] },
        "connector"
      )
    ).rejects.toThrow("a sign-in card takes no words");
  });
});

describe("a decline across workers", () => {
  test("his decline refuses the site on its matter for a replacement worker or a paired agent, any account or page", async () => {
    const { ask, id } = await declinedSignIn("decline_kit");
    expect(await ask("https://id.example.com/reset", "personal")).toContain(
      `he declined signing in to example.com for this task (${id})`
    );
    expect(await ask("https://example.com:8443/code")).toContain(
      "only his Undo of that answer reopens it"
    );
    // A paired agent's card over the connector, not the agent service, is refused alike.
    const paired = await withMatters(VIEWS, () =>
      submitOwnerRequest(
        "planner",
        signInCard("https://login.example.com/", "personal", "decline_kit")
      )
    ).then(
      () => "asked",
      (error: unknown) => String(error)
    );
    expect(paired).toContain("he declined signing in to example.com");
  });
});

describe("whose sign-in card", () => {
  test("only a worker on its own assignment asks a sign-in card: the main session, his token and a paired agent are refused on an open matter too", async () => {
    const { agentService } = setup();
    const s = workerOn(agentService, "worker_kit");
    const fromWorker = await withMatters(VIEWS, () =>
      submitAgentRequest(
        agentService,
        s,
        signInCard("https://accounts.example.com/login", "work", "worker_kit")
      )
    ).then(
      () => "asked",
      (error: unknown) => String(error)
    );
    expect(fromWorker).toBe("asked");
    // The main session asks as `owner` (his own cards), like his token; a paired agent over the connector by its name.
    for (const asker of [OWNER_ASKER, "planner"]) {
      const refused = await withMatters(VIEWS, () =>
        submitOwnerRequest(
          asker,
          signInCard("https://other.example.org/login", "work", `${asker}_kit`)
        )
      ).then(
        () => "asked",
        (error: unknown) => String(error)
      );
      expect(refused).toContain(SIGN_IN_IS_A_WORKERS);
    }
  });
});

describe("his Undo of a decline", () => {
  test("his Undo reopens his card itself, now the replacement's to keep: no decline stands", async () => {
    const { ask, id } = await declinedSignIn("undo_kit");
    withdrawAnswer(id);
    const reopened = await ask("https://id.example.com/login", "personal");
    expect(reopened).not.toContain("declined");
    expect(reopened).toContain(`already asks ${id} on this matter`);
  });
});

describe("a sign-in card's rules", () => {
  test("a sign-in card goes with exactly one `signsIn` option, takes no note, and is never asked while Life can't sign in", async () => {
    const { agentService } = setup();
    const s = workerOn(agentService);
    const refusal = (over: Card): Promise<string> =>
      withMatters(VIEWS, () =>
        submitAgentRequest(agentService, s, {
          ...signInCard("https://accounts.example.com/login"),
          ...over,
        })
      ).then(
        () => "asked",
        (error: unknown) => String(error)
      );
    expect(
      await refusal({
        options: [
          { id: "sign-in", label: "Sign in" },
          { id: "skip", label: "Skip" },
        ],
      })
    ).toContain("one `signin` need goes with exactly one `signsIn` option");
    expect(
      await refusal({
        options: [
          { id: "sign-in", label: "Sign in", signsIn: true },
          { id: "tell", label: "Tell me", takes: "note" },
        ],
      })
    ).toContain("a `signin` card takes no `note`");
    expect(
      await refusal({
        needs: [{ kind: "signin", url: "https://me:pw@accounts.example.com/" }],
      })
    ).toContain("a sign-in `url` carries no user or password");
    // A card on no matter from no assignment binds no task, so his decline could never hold: refused.
    const { subject: _onMatter, ...unanchored } = signInCard(
      "https://accounts.example.com/login"
    );
    const loose = await withMatters(VIEWS, () =>
      submitOwnerRequest("planner", unanchored)
    ).then(
      () => "asked",
      (error: unknown) => String(error)
    );
    expect(loose).toContain("a `signin` card belongs to a task");
    canSignIn = false;
    expect(await refusal({})).toContain(
      "Life can't sign in to websites on this Mac yet"
    );
    canSignIn = true;
  });
});
