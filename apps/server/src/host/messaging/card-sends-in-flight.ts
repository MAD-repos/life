import type { StoredDraft } from "../../memory/asks/draft";

// A card's send in flight (glossary): the parts of a multi-part draft his answer has already sent, by card id, kept in
// this process's memory only until the card's send line is written. A chat page tags each part's message with its card
// (`sentByCard`) as soon as that part is confirmed, so his phone hands the draft's bubbles over one at a time; the send
// line tags them all once it lands. Display only: nothing here is stored or changes what is sent.

/** One card's send in flight: its draft's chat and the ids of the parts confirmed so far, in order. */
interface SendInFlight {
  channel: string;
  chat: string;
  ids: string[];
}

const inFlight = new Map<string, SendInFlight>();

/** Notes that card `card`'s draft part with `ids` was confirmed sent. */
export const noteCardPartSent = (
  card: string,
  draft: Pick<StoredDraft, "channel" | "chat">,
  ids: readonly string[]
): void => {
  if (!(draft.channel && draft.chat && ids.length > 0)) {
    return;
  }
  inFlight.set(card, {
    channel: draft.channel,
    chat: draft.chat,
    ids: [...(inFlight.get(card)?.ids ?? []), ...ids],
  });
};

/** Ends card `card`'s send in flight: its send line, written by now, names its parts from here on. */
export const endCardSendInFlight = (card: string): void => {
  inFlight.delete(card);
};

/** Every card's send in flight now, by card id. */
export const cardSendsInFlight = (): ReadonlyMap<
  string,
  Readonly<SendInFlight>
> => inFlight;
