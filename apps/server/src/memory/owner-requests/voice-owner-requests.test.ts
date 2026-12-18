import { expect, test } from "bun:test";
import { Clip } from "../../sources/voice-server/voice-server-speakers";
import { cutOf, NO_DELETIONS } from "../corrections/deletions";
import type { GuessedQueueItem } from "../people/voice-guesses";
import { shownClipsOf, voiceConfirmationsOf } from "./voice-owner-requests";

// Made-up people. His ask of 22 Nov: each guess on a voice card shows why it was guessed.
const NAMES = new Map([
  ["person:dana", "Dana"],
  ["person:kofi", "Kofi"],
]);
const people = {
  nameOf: (r: string) => NAMES.get(r) ?? r,
  names: NAMES,
  partyOf: (r: string) => ({ name: NAMES.get(r) ?? r, ref: r }),
  refOf: (r: string) => r,
  resolve: () => null,
} as unknown as Parameters<typeof voiceConfirmationsOf>[0];

test("a voice card lists each guess known today with its why, null for a guess made before whys", () => {
  const item = {
    clips: [],
    conversations: 1,
    evidence: [],
    guessed: ["person:dana", "person:kofi", "person:zed"],
    id: "v1",
    isLikely: false,
    kind: "new_person",
    likely: [],
    name: null,
    personId: null,
    voices: [{ conversationId: "c1", jobId: "job-1", speakerLabel: "A" }],
    whys: { "person:dana": "Instagram, 22:40: on my way" },
    words: 40,
  } as unknown as GuessedQueueItem;
  const [card] = voiceConfirmationsOf(people, [item]);
  expect(card?.check.voiceGuesses).toEqual([
    {
      person: { name: "Dana", ref: "person:dana" },
      why: "Instagram, 22:40: on my way",
    },
    { person: { name: "Kofi", ref: "person:kofi" }, why: null },
  ] as never);
});

test("a clip or an evidence line of a recording he deleted words in never reaches a card, however it was indexed", () => {
  const item = {
    clips: [
      {
        at: "2026-10-14T10:00:05.000Z",
        audio: { end: 4, jobId: "job-1", start: 1 },
        text: "hello there",
        until: null,
        words: [[0, 300, 5]],
      },
    ],
    evidence: [
      { at: "2026-10-14T10:00:05.000Z", conversationId: "c1", text: "hello" },
    ],
    voices: [{ conversationId: "c1", jobId: "job-1", speakerLabel: "A" }],
  };
  expect(shownClipsOf(item, NO_DELETIONS)).toEqual({
    clips: item.clips,
    evidence: item.evidence,
  });
  // A turn of that recording gone, or words cut in it: evidence names no turn, so its recording answers for it.
  for (const d of [
    { ...NO_DELETIONS, refs: new Set(["job-1:7"]) },
    {
      ...NO_DELETIONS,
      cuts: new Map([["job-1:0", [cutOf("job-1:0", "hello there", 0, 5)]]]),
    },
  ]) {
    expect(shownClipsOf(item, d)).toEqual({ clips: [], evidence: [] });
  }
});

test("a clip with no audio, which names no recording, goes too once any of its item's recordings was touched", () => {
  const clip = {
    at: null,
    audio: null,
    text: "hello there",
    until: null,
    words: [[0, 300, 5]],
  };
  const item = {
    clips: [clip],
    evidence: [],
    voices: [{ conversationId: "c1", jobId: "job-1", speakerLabel: "A" }],
  };
  expect(shownClipsOf(item, NO_DELETIONS).clips).toEqual([clip]);
  for (const d of [
    { ...NO_DELETIONS, refs: new Set(["job-1:7"]) },
    {
      ...NO_DELETIONS,
      cuts: new Map([["job-1:0", [cutOf("job-1:0", "hello there", 0, 5)]]]),
    },
  ]) {
    expect(shownClipsOf(item, d).clips).toEqual([]);
  }
});

// His pick of 18 Dec 2026: a voice Life is sure is TV or a stranger asks that first, so its answer is one tap.
test("a voice Life is sure is TV or a stranger asks that first, never names anyone, and a person guess is unchanged", () => {
  const itemOf = (consensus: GuessedQueueItem["consensus"]) =>
    ({
      clips: [],
      consensus,
      conversations: 2,
      evidence: [],
      guessed: [],
      id: "v2",
      isLikely: false,
      kind: "new_person",
      likely: [],
      name: null,
      personId: null,
      voices: [{ conversationId: "c1", jobId: "job-1", speakerLabel: "A" }],
      words: 30,
    }) as unknown as GuessedQueueItem;
  const ids = (c: { options: { id: string }[] }) => c.options.map((o) => o.id);

  const [tv] = voiceConfirmationsOf(people, [
    itemOf({ confidence: "sure", kind: "media" }),
  ]);
  expect(tv?.check.question).toBe("Is this TV or video?");
  expect(ids(tv!.check)).toEqual([
    "media",
    "this-is",
    "not-anyone-i-know",
    "not-relevant",
  ]);
  expect(tv?.check.subject).toBeNull();

  const [stranger] = voiceConfirmationsOf(people, [
    itemOf({ confidence: "sure", kind: "stranger" }),
  ]);
  expect(stranger?.check.question).toBe("Is this a stranger?");
  expect(ids(stranger!.check)[0]).toBe("not-anyone-i-know");

  // Only likely: Life is not sure, so it asks who it is, with every answer and none first.
  const [unsure] = voiceConfirmationsOf(people, [
    itemOf({ confidence: "likely", kind: "media" }),
  ]);
  expect(unsure?.check.question).toBe("Who is this?");
  expect(ids(unsure!.check)).toEqual([
    "this-is",
    "not-anyone-i-know",
    "media",
    "not-relevant",
  ]);

  // A strong sound match to someone he knows says otherwise: no TV first, a plain "Who is this?".
  const heardAsDana = {
    ...itemOf({ confidence: "sure", kind: "media" }),
    isLikely: true,
    personId: "spk-dana",
  } as GuessedQueueItem;
  const soundPeople = {
    ...people,
    resolve: (id: string) => (id === "spk-dana" ? "person:dana" : null),
  } as unknown as typeof people;
  const [contested] = voiceConfirmationsOf(soundPeople, [heardAsDana]);
  expect(contested?.check.question).toBe("Who is this?");
  expect(ids(contested!.check)[0]).toBe("this-is");

  // A strong sound match to him: the same.
  const heardAsHim = {
    ...heardAsDana,
    personId: "spk-him",
  } as GuessedQueueItem;
  const ownerPeople = {
    ...people,
    resolve: (id: string) => (id === "spk-him" ? "person:me" : null),
  } as unknown as typeof people;
  const [him] = voiceConfirmationsOf(ownerPeople, [heardAsHim]);
  expect(him?.check.question).toBe("Who is this?");
  expect(ids(him!.check)[0]).toBe("this-is");

  // Someone he knows among the people it may be, even a weak match: it asks who, never "Is this a stranger?".
  const maybeDana = {
    ...itemOf({ confidence: "sure", kind: "stranger" }),
    likely: ["spk-dana"],
  } as GuessedQueueItem;
  const [maybe] = voiceConfirmationsOf(soundPeople, [maybeDana]);
  expect(maybe?.check.likelyPeople.map((p) => p.ref)).toEqual(["person:dana"]);
  expect(maybe?.check.question).toBe("Who is this?");
  expect(ids(maybe!.check)[0]).toBe("this-is");

  const [dana] = voiceConfirmationsOf(people, [
    itemOf({ confidence: "sure", kind: "person", person: "person:dana" }),
  ]);
  expect(dana?.check.question).toBe("Is this Dana?");
  expect(ids(dana!.check)[0]).toBe("is-them");
});

test("clips[].before parses through voice-server-speakers Clip, resolves by in Said.by shape, strips internal ids, and omits deleted or cut turns", () => {
  const parsedClip = Clip.parse({
    at: "2026-10-14T10:00:05.000Z",
    audio: { end: 4, jobId: "job-2", start: 1 },
    before: {
      by: "Dana Voice",
      jobId: "job-1",
      personId: "spk-dana",
      text: "Hey Claire, can you send the file?",
      turnIndex: 3,
    },
    text: "Sure, I will send it tonight.",
    until: null,
    words: [[0, 300, 5]],
  });

  const ownerClip = Clip.parse({
    at: "2026-10-14T10:01:05.000Z",
    audio: { end: 8, jobId: "job-2", start: 5 },
    before: {
      by: "Avery",
      jobId: "job-2",
      personId: "spk-owner",
      text: "Thanks Claire!",
      turnIndex: 4,
    },
    text: "No problem.",
    until: null,
    words: [[0, 300, 2]],
  });

  const unnamedClip = Clip.parse({
    at: "2026-10-14T10:02:05.000Z",
    audio: { end: 12, jobId: "job-2", start: 9 },
    before: {
      by: null,
      jobId: "job-2",
      personId: null,
      text: "Anyone want coffee?",
      turnIndex: 5,
    },
    text: "Yes please.",
    until: null,
    words: [[0, 300, 3]],
  });

  const resolvingPeople: Parameters<typeof voiceConfirmationsOf>[0] = {
    ...people,
    resolve: (id: string) =>
      id === "spk-dana"
        ? "person:dana"
        : id === "spk-owner"
          ? "person:me"
          : null,
  };

  const item: GuessedQueueItem = {
    clips: [parsedClip, ownerClip, unnamedClip],
    conversations: 1,
    evidence: [],
    guessed: [],
    id: "v-before",
    isLikely: false,
    kind: "new_person",
    likely: [],
    name: null,
    personId: null,
    voices: [{ conversationId: "c1", jobId: "job-2", speakerLabel: "A" }],
    words: 40,
  };

  const [card] = voiceConfirmationsOf(resolvingPeople, [item]);
  expect(card?.check.clips[0]?.before).toEqual({
    by: "Dana",
    text: "Hey Claire, can you send the file?",
  });
  expect(card?.check.clips[1]?.before).toEqual({
    by: "You",
    text: "Thanks Claire!",
  });
  expect(card?.check.clips[2]?.before).toEqual({
    by: null,
    text: "Anyone want coffee?",
  });

  // When the preceding turn (in job-1:3) is deleted or cut, `before` is omitted while the non-deleted clip from job-2 stays.
  for (const d of [
    { ...NO_DELETIONS, refs: new Set(["job-1:3"]) },
    {
      ...NO_DELETIONS,
      cuts: new Map([["job-1:3", [cutOf("job-1:3", "Hey Claire", 0, 10)]]]),
    },
  ]) {
    const shown = shownClipsOf(
      { clips: [parsedClip], evidence: [], voices: item.voices },
      d,
      resolvingPeople
    );
    expect(shown.clips).toHaveLength(1);
    expect(shown.clips[0]?.before).toBeUndefined();
  }
});
