import type {
  MatterNow,
  MatterWatch,
  RawRef,
} from "../../records/matter-event";
import { matterKeyOf } from "../../records/matter-event";

// Reply matters: someone wrote to him in a chat and he owes an answer (glossary "reply matter").

/** What these rules read of an arrival item (`MatterBatchItem`, `memory/matters/`, which imports this stage). */
interface ReplyItem {
  chat?: string;
  people: readonly string[];
  ref: string;
}

/**
 * A reply matter's key (`reply:<chat key>`). The arrival observer opens one per chat at a time; it ends when he answers
 * there. Pure.
 */
export const isReplyMatterKeyOf = (key: string | undefined): boolean =>
  key !== undefined && key.length > "reply:".length && key.startsWith("reply:");

const channelOfRef = (ref: string) => ref.slice(0, ref.indexOf("|"));

/**
 * A reply matter's people, whatever the model names (the trust boundary reads them): who wrote its messages
 * (`replyWritersOf`), else whoever it already involves. Not a reply key: undefined. Pure.
 */
export const replyPeopleOf = (
  key: string | undefined,
  existing: { people: readonly string[] } | undefined,
  sources: readonly { ref: string }[],
  items: readonly ReplyItem[]
): string[] | undefined => {
  if (!isReplyMatterKeyOf(key)) {
    return undefined;
  }
  const writers = replyWritersOf({ matterKey: key }, sources, items);
  return writers.length > 0 ? writers : [...(existing?.people ?? [])];
};

/**
 * Who wrote a reply matter's sources, whatever the model names: the one person each source message's arrival item
 * names, in the reply's own chat. Nothing for any other matter, nor for a group's items (their `people` are the whole
 * day's unit, so a known participant could vouch for a stranger). Pure.
 */
const replyWritersOf = (
  a: { matterKey?: string },
  sources: readonly { ref: string }[],
  items: readonly ReplyItem[]
): string[] => {
  const chat = a.matterKey?.slice("reply:".length);
  const refs = new Set(sources.map((x) => x.ref));
  const mine = items.filter((i) => refs.has(i.ref));
  const isOneToOne =
    isReplyMatterKeyOf(a.matterKey) &&
    mine.length > 0 &&
    mine.every((i) => i.chat === chat && i.people.length === 1);
  // Only resolved people: an `unknown:` sender is no one he knows, and no person ref.
  return isOneToOne
    ? [
        ...new Set(
          mine.flatMap((i) => i.people).filter((p) => p.startsWith("person:"))
        ),
      ]
    : [];
};

/**
 * Whether an observer's `open` of `key` on `primaryRef` lands on matter `m`: the same key (case-blind) and the same
 * opening message; for a reply matter, the chat's open one whatever message opened it (one per chat), its key exact
 * and on the same network. Pure.
 */
export const isSameOpeningOf = (
  m: Pick<MatterNow, "id" | "matterKey" | "primary">,
  key: string,
  primaryRef: string,
  isOpen: boolean
): boolean =>
  isReplyMatterKeyOf(key)
    ? matterKeyOf(m) === key &&
      (m.primary.ref === primaryRef ||
        (isOpen && channelOfRef(m.primary.ref) === channelOfRef(primaryRef)))
    : matterKeyOf(m).trim().toLowerCase() === key.trim().toLowerCase() &&
      m.primary.ref === primaryRef;

/**
 * Whether an observer's write on reply key `key` cites a message outside a one-to-one chat named by the key: another
 * chat (the key picks the chat checked for mute and archive, so it must be the cited one), or a group (one reply
 * matter per chat would let a stranger's question there ride on a known participant's trust; a group reply is his
 * "Draft a reply" tap), or a message outside this batch (only the batch's items carry their chat), or none at all
 * (nothing to bind the key to). A group with one speaker that day passes here: routing checks the chat's membership
 * (`isAskedReplyOf`). Not a reply key: never. Pure.
 */
export const isReplyOutsideItsChatOf = (
  key: string | undefined,
  sources: readonly { ref: string }[],
  items: readonly ReplyItem[]
): boolean => {
  if (!isReplyMatterKeyOf(key)) {
    return false;
  }
  const chat = key?.slice("reply:".length);
  const refs = new Set(sources.map((x) => x.ref));
  const cited = items.filter((i) => refs.has(i.ref));
  return (
    cited.length === 0 ||
    cited.length < refs.size ||
    cited.some((i) => i.chat !== chat || i.people.length !== 1)
  );
};

/** Why a write breaks a reply rule: a `from_me` watch on a chat it doesn't cite, or a reply key off its chat. */
export const replyRejectionOf = (
  a: { matterKey?: string; watch?: MatterWatch | null },
  existing: MatterNow | undefined,
  sources: readonly RawRef[],
  items: readonly ReplyItem[]
) => {
  if (hasReplyChatViolation(a.watch, sources, items, existing)) {
    return "reply_chat_not_in_source";
  }
  // A reply matter stays on its chat and people: no revision moves one to or from a reply key.
  if (
    existing &&
    a.matterKey !== undefined &&
    a.matterKey !== existing.matterKey &&
    (isReplyMatterKeyOf(a.matterKey) || isReplyMatterKeyOf(existing.matterKey))
  ) {
    return "reply_key_changed";
  }
  return isReplyOutsideItsChatOf(
    a.matterKey ?? existing?.matterKey,
    sources,
    items
  )
    ? "reply_outside_its_one_to_one_chat"
    : undefined;
};

function hasReplyChatViolation(
  watch: MatterWatch | null | undefined,
  sources: readonly RawRef[],
  items: readonly ReplyItem[],
  existing: MatterNow | undefined
) {
  if (!watch) {
    return false;
  }
  const cited = new Set(
    items.filter((i) => sources.some((s) => s.ref === i.ref)).map((i) => i.chat)
  );
  const prior = existing?.watch?.triggers.map((e) => e.chat) ?? [];
  return watch.triggers.some(
    (e) => e.from_me && e.chat && !cited.has(e.chat) && !prior.includes(e.chat)
  );
}
