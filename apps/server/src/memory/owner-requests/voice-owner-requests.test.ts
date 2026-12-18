import { expect, spyOn, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Clip } from "../../sources/voice-server/voice-server-speakers";
import { cutOf, NO_DELETIONS } from "../corrections/deletions";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its reader
import * as memoryReads from "../index/memory-reads";
import type { GuessedQueueItem } from "../people/voice-guesses";
import { EPISODES, UNITS } from "../store/memory-paths";
import { localDate } from "../time/zone-store";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its reader
import * as readUnits from "../units/read-units";
import { voiceUnitId } from "../units/unit-ids";
import {
  shownClipsForQueueOf,
  shownClipsOf,
  voiceConfirmationsOf,
  voiceDeletionScopeOf,
} from "./voice-owner-requests";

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

test("clips[].before requires jobId and turnIndex, resolves by in Life from personId alone, strips internal ids, and hides turns, units, frozen chapters, and episodes", () => {
  // Missing jobId or turnIndex is rejected by Life's Clip parser (P2).
  expect(() =>
    Clip.parse({
      at: "2026-10-14T10:00:05.000Z",
      audio: { end: 4, jobId: "job-2", start: 1 },
      before: {
        at: "2026-10-14T10:00:00.000Z",
        personId: null,
        text: "Missing ids",
      },
      text: "Hello",
      until: null,
      words: [],
    })
  ).toThrow();

  const parsedClip = Clip.parse({
    at: "2026-10-14T10:05:05.000Z",
    audio: { end: 4, jobId: "job-2", start: 1 },
    before: {
      at: "2026-10-14T10:04:55.000Z",
      jobId: "job-1",
      personId: "spk-dana",
      text: "Hey Claire, can you send the file?",
      turnIndex: 3,
    },
    conversationId: "c1",
    jobId: "job-2",
    text: "Sure, I will send it tonight.",
    turnIndex: 4,
    until: null,
    words: [[0, 300, 5]],
  });

  const ownerClip = Clip.parse({
    at: "2026-10-14T10:06:05.000Z",
    audio: { end: 8, jobId: "job-2", start: 5 },
    before: {
      at: "2026-10-14T10:05:55.000Z",
      jobId: "job-2",
      personId: "spk-owner",
      text: "Thanks Claire!",
      turnIndex: 5,
    },
    conversationId: "c1",
    jobId: "job-2",
    text: "No problem.",
    turnIndex: 6,
    until: null,
    words: [[0, 300, 2]],
  });

  const voiceOnlyClip = Clip.parse({
    at: "2026-10-14T10:07:05.000Z",
    audio: { end: 10, jobId: "job-2", start: 8 },
    before: {
      at: "2026-10-14T10:06:55.000Z",
      jobId: "job-2",
      personId: "spk-paul-voice-only",
      text: "Paul checking in.",
      turnIndex: 7,
    },
    conversationId: "c1",
    jobId: "job-2",
    text: "Hi Paul.",
    turnIndex: 8,
    until: null,
    words: [[0, 300, 2]],
  });

  const unnamedClip = Clip.parse({
    at: "2026-10-14T10:08:05.000Z",
    audio: { end: 12, jobId: "job-2", start: 9 },
    before: {
      at: "2026-10-14T10:07:55.000Z",
      jobId: "job-2",
      personId: null,
      text: "Anyone want coffee?",
      turnIndex: 9,
    },
    conversationId: "c1",
    jobId: "job-2",
    text: "Yes please.",
    turnIndex: 10,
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
    clips: [parsedClip, ownerClip, voiceOnlyClip, unnamedClip],
    conversations: 1,
    evidence: [],
    guessed: [],
    id: "v-before",
    isLikely: false,
    kind: "new_person",
    likely: [],
    name: null,
    names: { "spk-paul-voice-only": "Paul" },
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
    by: "Paul",
    text: "Paul checking in.",
  });
  expect(card?.check.clips[3]?.before).toEqual({
    by: null,
    text: "Anyone want coffee?",
  });

  // 1. Direct turn deletion or cut hides `before` while keeping the non-deleted clip from job-2.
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

  // 2. Deleted conversation-day unit hides both the clip and `before`.
  const convDay = localDate("2026-10-14T10:05:05.000Z");
  const convUnitId = voiceUnitId("c1", convDay);
  const byConvUnit = shownClipsOf(
    { clips: [parsedClip], evidence: [], voices: item.voices },
    { ...NO_DELETIONS, refs: new Set([convUnitId]) },
    resolvingPeople
  );
  expect(byConvUnit.clips).toEqual([]);

  // 3. Deleted frozen chapter unit:
  //    - Chapter 1 covers `before` (10:04:55) only -> hides `before` while keeping the clip in Chapter 2 (10:05:05).
  //    - Chapter 2 covers the clip (10:05:05) -> hides the clip itself too.
  // 4. Deleted episode covering Chapter 1 or Chapter 2 hides `before` and the clip respectively.
  const unitFile = join(UNITS, `${convDay}.jsonl`);
  const episodeFile = join(EPISODES, `${convDay}.jsonl`);
  const ch1Id = "unit_0000000000c1";
  const ch2Id = "unit_0000000000c2";
  const ep1Id = "ep_0000000000e1";
  const ep2Id = "ep_0000000000e2";
  mkdirSync(UNITS, { recursive: true });
  mkdirSync(EPISODES, { recursive: true });
  try {
    writeFileSync(
      unitFile,
      [
        JSON.stringify({
          date: convDay,
          end: "2026-10-14T10:05:00.000Z",
          hash: "aaaaaaaaaaaaaaaa",
          id: ch1Id,
          key: "c1",
          people: [],
          refs: ["job-0:0@2026-10-14T10:00:00.000Z"],
          schemaVersion: 1,
          source: "voice",
          start: "2026-10-14T10:00:00.000Z",
          stats: { chars: 40, fromMe: 0, items: 1 },
          summary: "Chapter 1 summary",
          title: "Chapter 1",
        }),
        JSON.stringify({
          date: convDay,
          end: "2026-10-14T10:10:00.000Z",
          hash: "bbbbbbbbbbbbbbbb",
          id: ch2Id,
          key: "c1",
          people: [],
          refs: ["job-0:9@2026-10-14T10:05:01.000Z"],
          schemaVersion: 1,
          source: "voice",
          start: "2026-10-14T10:05:01.000Z",
          stats: { chars: 40, fromMe: 0, items: 1 },
          summary: "Chapter 2 summary",
          title: "Chapter 2",
        }),
      ].join("\n") + "\n"
    );
    writeFileSync(
      episodeFile,
      [
        JSON.stringify({
          copies: [],
          day: convDay,
          end: null,
          id: ep1Id,
          importance: 2,
          madeBy: {
            model: "test",
            prompt: "test.v1",
            run: "2026-10-14T23-00-00Z",
          },
          people: [],
          place: null,
          schemaVersion: 1,
          start: null,
          title: "Episode 1",
          units: [ch1Id],
          what: "Episode 1 summary",
          within: null,
        }),
        JSON.stringify({
          copies: [],
          day: convDay,
          end: null,
          id: ep2Id,
          importance: 2,
          madeBy: {
            model: "test",
            prompt: "test.v1",
            run: "2026-10-14T23-00-00Z",
          },
          people: [],
          place: null,
          schemaVersion: 1,
          start: null,
          title: "Episode 2",
          units: [ch2Id],
          what: "Episode 2 summary",
          within: null,
        }),
      ].join("\n") + "\n"
    );

    // Deleting Chapter 1 hides `before` (10:04:55), while the clip in Chapter 2 (10:05:05) stays.
    const ch1Deleted = shownClipsOf(
      { clips: [parsedClip], evidence: [], voices: item.voices },
      { ...NO_DELETIONS, refs: new Set([ch1Id]) },
      resolvingPeople
    );
    expect(ch1Deleted.clips).toHaveLength(1);
    expect(ch1Deleted.clips[0]?.before).toBeUndefined();

    // Deleting Chapter 2 hides the clip itself (closing the live leak on main).
    const ch2Deleted = shownClipsOf(
      { clips: [parsedClip], evidence: [], voices: item.voices },
      { ...NO_DELETIONS, refs: new Set([ch2Id]) },
      resolvingPeople
    );
    expect(ch2Deleted.clips).toEqual([]);

    // Deleting Episode 1 (holding Chapter 1) hides `before` while keeping the clip in Chapter 2.
    const ep1Deleted = shownClipsOf(
      { clips: [parsedClip], evidence: [], voices: item.voices },
      { ...NO_DELETIONS, refs: new Set([ep1Id]) },
      resolvingPeople
    );
    expect(ep1Deleted.clips).toHaveLength(1);
    expect(ep1Deleted.clips[0]?.before).toBeUndefined();

    // Deleting Episode 2 (holding Chapter 2) hides the clip itself.
    const ep2Deleted = shownClipsOf(
      { clips: [parsedClip], evidence: [], voices: item.voices },
      { ...NO_DELETIONS, refs: new Set([ep2Id]) },
      resolvingPeople
    );
    expect(ep2Deleted.clips).toEqual([]);

    // Scope with no timestamps never scans UNITS/EPISODES and returns an empty scope lazily.
    const unitsSpy = spyOn(readUnits, "readRawUnitDays");
    const episodesSpy = spyOn(memoryReads, "readEpisodeLinesForWindow");
    try {
      const noTimeScope = voiceDeletionScopeOf(
        { ...NO_DELETIONS, refs: new Set([ch1Id, ep1Id]) },
        [null, undefined]
      );
      expect(noTimeScope().deletedUnits).toEqual([]);
      expect(noTimeScope().deletedEpisodes).toEqual([]);
      expect(unitsSpy).not.toHaveBeenCalled();
      expect(episodesSpy).not.toHaveBeenCalled();

      // Queue-level scope reads units at most once across multiple items in the same queue.
      const queueReader = shownClipsForQueueOf(
        [
          { clips: [parsedClip], evidence: [], voices: item.voices },
          { clips: [ownerClip], evidence: [], voices: item.voices },
        ],
        { ...NO_DELETIONS, refs: new Set([ch1Id]) },
        resolvingPeople
      );
      // Still lazy before any item is queried.
      expect(unitsSpy).not.toHaveBeenCalled();
      expect(
        queueReader({ clips: [parsedClip], evidence: [], voices: item.voices })
          .clips[0]?.before
      ).toBeUndefined();
      expect(
        queueReader({ clips: [ownerClip], evidence: [], voices: item.voices })
          .clips
      ).toHaveLength(1);
      expect(unitsSpy).toHaveBeenCalledTimes(1);
    } finally {
      unitsSpy.mockRestore();
      episodesSpy.mockRestore();
    }
  } finally {
    rmSync(unitFile, { force: true });
    rmSync(episodeFile, { force: true });
  }
});
