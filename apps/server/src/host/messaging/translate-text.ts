import { z } from "zod";
import { clock, MIN, SECOND } from "../../core/clock";
import type { ChatStyleRead } from "../../memory/communication-styles/communication-style-read";
import { isBeingMade } from "../../memory/communication-styles/communication-style-read";
import { styleOrWant } from "../../memory/communication-styles/record-style-wants";
import { readStylePeople } from "../../memory/communication-styles/style-samples";
import {
  readCanonicalChatRef,
  readOnce,
  styleTargetOfChat,
} from "../../memory/communication-styles/style-targets";
import { chatMessagesShownOf } from "../../memory/corrections/chat-deletions";
import { sentDraftsNow } from "../../memory/owner-requests/submitted-requests";
import { chatRefOf } from "../../memory/refs/refs";
import { begin, readsOf } from "../../memory/runs/run";
import { Bcp47 } from "../../records/people-file";
import type { ChatMessage } from "../../wire/chat-message";
import type { ChatReadDeps } from "./chat-fold";
import { chatReadDepsNow } from "./chat-fold";
import { chatOf, readChatMarks } from "./chat-marks";

// `adapt_message_to_chat_language` (spec §6.3, "Better wording"): his words in a chat's language, as he writes there, on his provider, on
// his one tap. Translation is otherwise on his phone; nothing is stored.

export const TRANSLATE_PROMPT = "messaging-translate.v1";
/** How many of the chat's messages the model reads beside his words. */
const RECENT = 10;
/** How many messages are read from the chat before filtering hidden/deleted ones, leaving headroom for `RECENT`. */
const CHAT_READ_LIMIT = 30;
/** How long a translation waits for its chat's style while the maker makes it (§7.3), and how often it looks. */
const STYLE_WAIT = { every: 2 * SECOND, ms: MIN };

export const TranslateRequest = z.object({
  chat: z.string().startsWith("chat:"),
  into: Bcp47,
  text: z.string().trim().min(1).max(4000),
});
export type TranslateRequest = z.infer<typeof TranslateRequest>;

/** What the translate prompt is given: his text, the target, the chat's style (required: §7.3) and its last messages, oldest first. Pure. */
export const translateInputOf = (
  a: TranslateRequest,
  style: ChatStyleRead,
  messages: readonly ChatMessage[]
) => ({
  into: a.into,
  recent: messages
    .slice(0, RECENT)
    .toReversed()
    .map((m) => ({
      text: m.text,
      who: m.fromMe ? "me" : (m.senderName ?? m.sender),
    })),
  style: { lines: style.lines },
  text: a.text,
});

/**
 * Chat `ref`'s recent messages for translation, newest first, with his deletions (`chatMessagesShownOf`) and hidden
 * messages removed so nothing he deleted reaches his provider; none when no messaging source reads it.
 */
export function readChatForTranslation(
  ref: string,
  now = clock(),
  reads: Pick<ChatReadDeps, "deletions" | "sources"> = chatReadDepsNow
): Promise<readonly ChatMessage[] | undefined> {
  const { chat, source } = chatOf(ref);
  const s = reads.sources().find((d) => d.name === source);
  if (!s) {
    return Promise.resolve(undefined);
  }
  const key = s.messaging.readChatKeyOf()(chat);
  const marks = readChatMarks(now);
  const folded = chatRefOf(source, key);
  const hidden = new Set(marks.chats[folded]?.hidden);
  return Promise.resolve(
    chatMessagesShownOf(
      source,
      s.messaging.page(key, {}, CHAT_READ_LIMIT),
      reads.deletions()
    ).filter((m) => !hidden.has(m.id))
  );
}

/**
 * One call of `prompt` on his provider as its own run (`begin`: its spend in `read_model_spending` as `memory.<step>`),
 * shown chat `chat`'s messages at instants `at`.
 */
async function askInChat(
  step: string,
  prompt: string,
  input: unknown,
  read: { at: readonly string[]; chat: string }
) {
  const run = await begin(step, "fast", { prompt });
  try {
    const { source } = chatOf(read.chat);
    const reply = await run.ask({
      dir: run.dir,
      input,
      prompt,
      reads: readsOf(read.at.map((at) => ({ source, unit: at }))),
    });
    run.end({ ok: 1 });
    return reply;
  } catch (e) {
    run.end({ ok: 0 });
    throw e;
  }
}

/**
 * Chat `ref`'s communication style for a translation (§7.3): the style its draft takes (`styleTargetOfChat`) as stored,
 * else its want appended (`styleOrWant`) and waited for up to `STYLE_WAIT.ms`; none past that ("being made"). `"none"`
 * only where he has no writing there.
 */
export async function readChatStyleWaited(
  ref: string,
  now = clock,
  wait = STYLE_WAIT
): Promise<ChatStyleRead | undefined> {
  const chatRef = readCanonicalChatRef(ref);
  const target = await styleTargetOfChat(
    chatRef,
    readOnce(readStylePeople),
    undefined,
    now()
  );
  const until = now().getTime() + wait.ms;
  const look = async (): Promise<ChatStyleRead | undefined> => {
    const style = await styleOrWant(target, chatRef, now(), () =>
      sentDraftsNow(now())
    );
    if (!isBeingMade(style)) {
      return style;
    }
    if (now().getTime() >= until) {
      return;
    }
    await Bun.sleep(wait.every);
    return look();
  };
  return look();
}

/** What translating reads and calls, injectable for tests: the chat's recent messages, its style and the model. */
export interface TranslateDeps {
  ask: (
    input: ReturnType<typeof translateInputOf>,
    read: { at: readonly string[]; chat: string }
  ) => Promise<unknown>;
  /** The chat's recent messages (deletions and hidden messages removed); none when no source reads it. */
  chat: (ref: string) => Promise<readonly ChatMessage[] | undefined>;
  /** The chat's style, waited for up to a minute while it is made (§7.3); none past that. */
  style: (ref: string) => Promise<ChatStyleRead | undefined>;
}

export const translateDepsNow: TranslateDeps = {
  ask: (input, read) =>
    askInChat("messaging-translate", TRANSLATE_PROMPT, input, read),
  chat: (ref) => readChatForTranslation(ref),
  style: (ref) => readChatStyleWaited(ref),
};

/** His `text` in `into`, written as he writes in `chat`; refused while the chat's style is being made. */
export async function adaptMessageToChatLanguage(
  a: TranslateRequest,
  deps: TranslateDeps = translateDepsNow
) {
  const messages = await deps.chat(a.chat);
  if (!messages) {
    throw new Error(`Not done: ${a.chat} is no chat Life reads.`);
  }
  const style = await deps.style(a.chat);
  if (!style) {
    throw new Error(
      "Not ready: this chat's style is being made; try again in a minute."
    );
  }
  const reply = z.object({ text: z.string().trim().min(1) }).parse(
    await deps.ask(translateInputOf(a, style, messages), {
      at: messages.slice(0, RECENT).map((m) => m.at),
      chat: a.chat,
    })
  );
  return { text: reply.text };
}
