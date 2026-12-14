import { sha256Hex } from "../../core/hash";
import { notDone } from "../../core/refused";
import type { SourceEvent } from "../../records/source";
import type { ChatMessage } from "../../wire/chat-message";
import type { StoredDraft } from "../asks/draft";
import { needRefsOf } from "../asks/needs";
import { chatMessagesShownOf } from "../corrections/chat-deletions";
import { deletionsNow } from "../corrections/corrections";
import { sourceVersionsOfMatter } from "../matters/matter-delivery";
import { readMatterById } from "../matters/matter-index-reads";
import type { Ref } from "../refs/refs";
import { lifeRefsOf, parseRef } from "../refs/refs";
import { readMessageById } from "../units/message-by-id";
import { readFiles } from "../units/read-files";
import { enabledSources } from "../units/sources";
import type { SubmittedRequestDetails } from "./submitted-request-events";

type Evidence = NonNullable<SubmittedRequestDetails["proactiveReply"]>;
type Card = Pick<
  SubmittedRequestDetails,
  "draft" | "proactiveReply" | "changed" | "remainderOf"
>;
type ChatRef = Extract<Ref, { kind: "chat" | "message" }>;
interface Read {
  draft?: StoredDraft;
  ownIds?: ReadonlySet<string>;
  started: number;
}
const unavailable = (): Error =>
  notDone(
    "the reply evidence changed or cannot be verified. Read the conversations again."
  );

const readEvent = (ref: ChatRef): SourceEvent | undefined => {
  if (ref.kind === "chat") {
    return undefined;
  }
  const found = readMessageById(ref);
  if (
    !found.found ||
    found.event.deleted ||
    found.event.isReaction ||
    found.event.phoneCall
  ) {
    throw unavailable();
  }
  return found.event;
};

const isTrigger = (
  draft: StoredDraft,
  event: SourceEvent | undefined,
  last: ChatMessage
): boolean =>
  event !== undefined &&
  !event.fromMe &&
  event.id === last.id &&
  !last.fromMe &&
  last.kind !== "call" &&
  last.kind !== "system" &&
  (draft.onMessage === undefined || draft.onMessage === event.id);

/** Latest message in the canonical chat, ignoring this send's earlier bubbles. */
const readLatest = (
  ref: ChatRef,
  chat: string,
  { started, ownIds }: Read
): ChatMessage => {
  const messaging = enabledSources().find(
    (s) => s.name === ref.source
  )?.messaging;
  if (!messaging) {
    throw unavailable();
  }
  const page = messaging.page(chat, {}, 1 + (ownIds?.size ?? 0));
  const last = chatMessagesShownOf(ref.source, page, deletionsNow()).find(
    (m) => !(m.fromMe && ownIds?.has(m.id) === true)
  );
  if (
    last === undefined ||
    last.deleted ||
    Date.parse(last.at) > started ||
    (last.edited && Date.parse(last.edited.at) > started)
  ) {
    throw unavailable();
  }
  return last;
};

const readChatKey = (
  ref: ChatRef,
  event: SourceEvent | undefined,
  draft?: StoredDraft
): string => {
  const canonical = enabledSources()
    .find((s) => s.name === ref.source)
    ?.messaging?.readChatKeyOf();
  const key = ref.kind === "chat" ? ref.chat : event?.chat;
  if (!(canonical && key)) {
    throw unavailable();
  }
  const chat = canonical(key);
  if (
    draft &&
    (!draft.chat ||
      draft.channel !== ref.source ||
      canonical(draft.chat) !== chat)
  ) {
    throw unavailable();
  }
  return chat;
};

/** An unchanged citation alone cannot prove that nobody corrected it. */
const readChatVersion = (ref: ChatRef, read: Read): unknown => {
  const event = readEvent(ref);
  const chat = readChatKey(ref, event, read.draft);
  const { draft } = read;
  const last = readLatest(ref, chat, read);
  if (draft && !isTrigger(draft, event, last)) {
    throw unavailable();
  }
  return [
    chat,
    event,
    event?.files?.map((f) => readFiles().get(f.ref)),
    last.at,
    last.id,
    last.text,
    last.edited,
    last.files,
    last.sender,
    last.fromMe,
  ];
};

const readMatterVersion = (id: string): string => {
  const m = readMatterById(id);
  if (!m) {
    throw unavailable();
  }
  return sourceVersionsOfMatter(m);
};

const readFileVersion = (ref: string): unknown => {
  const file = readFiles().get(ref);
  if (!file) {
    throw unavailable();
  }
  return file;
};

const readVersion = (id: string, read: Read): unknown => {
  const ref = parseRef(id);
  if ("error" in ref) {
    throw unavailable();
  }
  if (!read.draft && ref.kind === "file") {
    return readFileVersion(ref.file);
  }
  if (!read.draft && ref.kind === "matter") {
    return readMatterVersion(ref.thread?.matter ?? id);
  }
  if (ref.kind !== "message" && ref.kind !== "chat") {
    throw unavailable();
  }
  return readChatVersion(ref, read);
};

const readDigest = (
  draft: StoredDraft,
  { refs, trigger }: Pick<Evidence, "trigger" | "refs">,
  read: Read
): string =>
  sha256Hex(
    JSON.stringify([
      trigger,
      readVersion(trigger, { ...read, draft }),
      refs.map((id) => [id, readVersion(id, read)]),
    ])
  );

/** A stopped run's remaining bubbles keep their evidence, excluding exactly the preceding bubbles. */
const sentIds = (
  draft: StoredDraft,
  evidence: Evidence,
  ids?: ReadonlySet<string>
): ReadonlySet<string> | undefined => {
  if (!evidence.sent) {
    return ids;
  }
  const path = enabledSources().find((s) => s.name === draft.channel)?.send;
  return new Set([
    ...(ids ?? []),
    ...evidence.sent.map(
      (id) => path?.messageIdOf?.(draft.chat ?? "", id) ?? id
    ),
  ]);
};

type Option = SubmittedRequestDetails["options"][number];

const isPlainChoice = (o: Option): boolean =>
  !(o.outgoing || o.ends || o.adds || o.looks || o.runs || o.takes);

const checkReplyChoices = (
  ask: Pick<SubmittedRequestDetails, "options" | "onSilence">,
  draft: StoredDraft
): void => {
  const skip = ask.options.find((o) => o.id === "skip");
  const action = ask.options.find((o) => o.id !== "skip");
  if (
    ask.onSilence !== null ||
    skip?.label !== "Skip" ||
    !isPlainChoice(skip)
  ) {
    throw notDone(
      "a proactive reply needs a plain Skip option and no action on silence."
    );
  }
  if (draft.sendBlocked) {
    if (
      ask.options.length !== 2 ||
      action?.id !== "done" ||
      action.label !== "Sent it myself" ||
      !isPlainChoice(action)
    ) {
      throw notDone(
        'a copy-only reply needs "Sent it myself" (id done) and Skip, both without actions.'
      );
    }
    return;
  }
  if (
    ask.options.length !== 2 ||
    action?.id !== "send" ||
    !action.outgoing ||
    (action.label !== "Send" && action.label !== "Send it") ||
    action.takes
  ) {
    throw notDone("a proactive reply needs an explicit Send and a plain Skip.");
  }
};

/** Trusted turn metadata. Only references, never versions, can come from the worker. */
export interface ProactiveReply {
  refs?: readonly string[];
  startedAt: string;
  trigger: string;
}

/** Build the preview and stored stamp from fresh server reads. Keep earlier citations through a revision. */
export const readProactiveReply = (
  origin: ProactiveReply,
  ask: Pick<
    SubmittedRequestDetails,
    "context" | "needs" | "options" | "onSilence"
  >,
  {
    draft,
    matter,
    previous,
  }: { draft?: StoredDraft; matter?: string; previous?: Evidence }
): Evidence => {
  const { trigger, startedAt } = origin;
  const started = Date.parse(startedAt);
  if (
    !(draft && Number.isFinite(started)) ||
    (previous && previous.trigger !== trigger)
  ) {
    throw unavailable();
  }
  checkReplyChoices(ask, draft);
  const refs = [
    ...new Set([
      ...(previous?.refs ?? []),
      ...(origin.refs ?? []),
      ...lifeRefsOf(ask.context),
      ...needRefsOf(ask.needs),
      ...(matter === undefined ? [] : [matter]),
    ]),
  ]
    .filter((id) => id !== trigger)
    .sort((a, b) => a.localeCompare(b));
  return {
    trigger,
    refs,
    digest: readDigest(draft, { refs, trigger }, { started }),
  };
};

/** Re-read even when the request fold is cached. A missing source, deletion or read error blocks the proposal. */
export const isReplyCurrent = (
  { draft, proactiveReply: p }: Card,
  ownIds?: ReadonlySet<string>
): boolean => {
  if (!p) {
    return true;
  }
  try {
    return (
      draft !== undefined &&
      readDigest(draft, p, {
        started: Number.POSITIVE_INFINITY,
        ownIds: sentIds(draft, p, ownIds),
      }) === p.digest
    );
  } catch {
    return false;
  }
};

/** His own words stay available for editing or dismissal. Sending still requires current evidence. */
export const isReplyVisible = (d: Card): boolean =>
  d.changed?.includes("edit:hand") === true ||
  d.remainderOf !== undefined ||
  isReplyCurrent(d);
