import { scanProseMatches } from "./payment-text";

// Pure owner-visible prose extraction and closed-card sanitization for payment provenance checks (#3072).

const REDACTED_DETAIL = "[payment details removed]";

interface PaymentAccountNeed {
  bank?: string;
  bic?: string;
  holder?: string;
  holderLocalScript?: string;
  kind: "account";
  number: string;
}

interface PaymentQrNeed {
  kind: "qr";
  payload?: string;
  ref?: string;
  source?: string;
}

interface PaymentTextNeed {
  kind: "text";
  label?: string;
  text: string;
}

interface PaymentOtherNeed {
  address?: string;
  kind: string;
  name?: string;
  place?: string;
  steps?: readonly { text?: string }[];
  title?: string;
  vendor?: string;
  what?: string;
}

type PaymentCardNeed =
  | PaymentAccountNeed
  | PaymentQrNeed
  | PaymentTextNeed
  | PaymentOtherNeed;

interface PaymentCardOption {
  id: string;
  label: string;
}

interface PaymentPlanStep {
  text?: string;
  when?: string;
}

interface PaymentGathered {
  text?: string;
}

interface PaymentCardDraft {
  bubbles?: readonly string[];
  quoted?: {
    subject?: string;
    text?: string;
  };
  recent?: readonly {
    text?: string;
  }[];
  subject?: string;
  text?: string;
  translation?: string;
  translations?: readonly string[];
}

interface PaymentEvidenceCard {
  ask?: string | null;
  context?: string | null;
  doneSeenBy?: string | null;
  draft?: PaymentCardDraft | null;
  edits?: readonly string[] | null;
  gathered?: PaymentGathered | null;
  needs?: readonly PaymentCardNeed[];
  onSilence?: string | null;
  options?: readonly PaymentCardOption[];
  origin?: string;
  plan?: readonly PaymentPlanStep[] | null;
  question?: string | null;
  title?: string | null;
}

type AccountVerifier = (number: string, requiresAccountCue: boolean) => boolean;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** Type guards for structured payment needs checked during provenance and redaction. */
const isQrNeed = (need: PaymentCardNeed): need is PaymentQrNeed =>
  need.kind === "qr";

const isAccountNeed = (need: PaymentCardNeed): need is PaymentAccountNeed =>
  need.kind === "account" && "number" in need;

const isTextNeed = (need: PaymentCardNeed): need is PaymentTextNeed =>
  need.kind === "text" && "text" in need;

/** Whether `card` is a payment card (explicit `doneSeenBy: "payment"` or carries an `account`, `qr` or `amount` need). */
const isPaymentCard = (card: PaymentEvidenceCard): boolean =>
  card.doneSeenBy === "payment" ||
  card.needs?.some(
    (n) => n.kind === "account" || n.kind === "qr" || n.kind === "amount"
  ) === true;

/** Non-empty prose strings carried inside a card's `draft` (body, translations, subject, bubbles, and stored `quoted`/`recent` previews). */
const draftProseOf = (draft: PaymentCardDraft | null | undefined): string[] => {
  if (!draft) {
    return [];
  }
  return [
    draft.text,
    draft.translation,
    draft.subject,
    draft.quoted?.text,
    draft.quoted?.subject,
    ...(draft.bubbles ?? []),
    ...(draft.translations ?? []),
    ...(draft.recent ?? []).map((r) => r.text),
  ].filter(isNonEmptyString);
};

/** Non-empty strings from optional prose fields (`plan`, `gathered`, `edits`). */
const planAndEditsProseOf = (card: PaymentEvidenceCard): string[] =>
  [
    ...(card.edits ?? []),
    card.gathered?.text,
    ...(card.plan ?? []).flatMap((step) => [step.text, step.when]),
  ].filter(isNonEmptyString);

/** Extra owner-visible prose fields carried by a need (`account` bank/holder/local script, `qr.source`, or other need labels). */
const needExtraProseOf = (need: PaymentCardNeed): string[] => {
  if (isAccountNeed(need)) {
    return [need.bank, need.bic, need.holder, need.holderLocalScript].filter(
      isNonEmptyString
    );
  }
  if (isQrNeed(need)) {
    return isNonEmptyString(need.source) ? [need.source] : [];
  }
  if (isTextNeed(need)) {
    return [];
  }
  const accessSteps = (need.steps ?? []).map((s) => s.text);
  return [
    need.name,
    need.vendor,
    need.title,
    need.place,
    need.address,
    need.what,
    ...accessSteps,
  ].filter(isNonEmptyString);
};

/** Owner-visible prose fields (top-level copy, options, plan, gathered, edits, draft, and extra need fields) scanned for bank details. */
const ownerProseFieldsOf = (card: PaymentEvidenceCard): string[] => [
  ...[card.context, card.question, card.title, card.ask, card.onSilence].filter(
    isNonEmptyString
  ),
  ...(card.options ?? []).map((o) => o.label),
  ...planAndEditsProseOf(card),
  ...draftProseOf(card.draft),
  ...(card.needs ?? []).flatMap(needExtraProseOf),
];

/** Replaces unverified IBANs and (on payment cards) 9–20 digit account runs in prose, leaving links intact. */
const sanitizeProse = (
  text: string,
  shouldIncludeNumbers: boolean,
  isVerified: AccountVerifier
): string => {
  const matches = scanProseMatches(text, shouldIncludeNumbers);
  if (matches.length === 0) {
    return text;
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const m of matches) {
    parts.push(
      text.slice(cursor, m.start),
      isVerified(m.number, m.requiresAccountCue)
        ? text.slice(m.start, m.end)
        : REDACTED_DETAIL
    );
    cursor = m.end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
};

/** Sanitizes an optional prose field if it is a string. */
const sanitizeField = (
  value: string | null | undefined,
  shouldIncludeNumbers: boolean,
  isVerified: AccountVerifier
): string | null | undefined =>
  typeof value === "string"
    ? sanitizeProse(value, shouldIncludeNumbers, isVerified)
    : value;

/** Sanitizes owner-visible option labels on a closed card whose payment evidence failed. */
const sanitizeOptions = (
  options: readonly PaymentCardOption[] | undefined,
  shouldIncludeNumbers: boolean,
  isVerified: AccountVerifier
): readonly PaymentCardOption[] | undefined =>
  options?.map((o) => ({
    ...o,
    label: sanitizeProse(o.label, shouldIncludeNumbers, isVerified),
  }));

/** Sanitizes stored `quoted` preview strings on a closed card's `draft`. */
const sanitizeQuotedDraft = <Q extends NonNullable<PaymentCardDraft["quoted"]>>(
  quoted: Q,
  clean: (value: string) => string
): Q => ({
  ...quoted,
  ...(quoted.subject === undefined ? {} : { subject: clean(quoted.subject) }),
  ...(quoted.text === undefined ? {} : { text: clean(quoted.text) }),
});

/** Sanitizes owner-visible prose fields on a closed card's `draft` (including stored `quoted` and `recent` previews) when payment evidence failed. */
const sanitizeDraft = <D extends PaymentCardDraft>(
  draft: D | null | undefined,
  shouldIncludeNumbers: boolean,
  isVerified: AccountVerifier
): D | null | undefined => {
  if (!draft) {
    return draft;
  }
  const clean = (value: string): string =>
    sanitizeProse(value, shouldIncludeNumbers, isVerified);
  return {
    ...draft,
    ...(draft.bubbles === undefined
      ? {}
      : { bubbles: draft.bubbles.map(clean) }),
    ...(draft.quoted === undefined
      ? {}
      : { quoted: sanitizeQuotedDraft(draft.quoted, clean) }),
    ...(draft.recent === undefined
      ? {}
      : {
          recent: draft.recent.map((r) =>
            r.text === undefined ? r : { ...r, text: clean(r.text) }
          ),
        }),
    ...(draft.subject === undefined ? {} : { subject: clean(draft.subject) }),
    ...(draft.text === undefined ? {} : { text: clean(draft.text) }),
    ...(draft.translation === undefined
      ? {}
      : { translation: clean(draft.translation) }),
    ...(draft.translations === undefined
      ? {}
      : { translations: draft.translations.map(clean) }),
  };
};

/** Sanitizes `plan`, `gathered`, `edits`, and `onSilence` on a closed card whose payment evidence failed. */
const sanitizePlanAndEdits = <T extends PaymentEvidenceCard>(
  card: T,
  shouldIncludeNumbers: boolean,
  isVerified: AccountVerifier
): Partial<PaymentEvidenceCard> => {
  const clean = (value: string): string =>
    sanitizeProse(value, shouldIncludeNumbers, isVerified);
  return {
    ...(card.edits === undefined
      ? {}
      : { edits: card.edits ? card.edits.map(clean) : card.edits }),
    ...(card.gathered === undefined
      ? {}
      : {
          gathered: card.gathered
            ? {
                ...card.gathered,
                ...(card.gathered.text === undefined
                  ? {}
                  : { text: clean(card.gathered.text) }),
              }
            : card.gathered,
        }),
    ...(card.onSilence === undefined
      ? {}
      : {
          onSilence: sanitizeField(
            card.onSilence,
            shouldIncludeNumbers,
            isVerified
          ),
        }),
    ...(card.plan === undefined
      ? {}
      : {
          plan: card.plan
            ? card.plan.map((step) => ({
                ...step,
                ...(step.text === undefined ? {} : { text: clean(step.text) }),
                ...(step.when === undefined ? {} : { when: clean(step.when) }),
              }))
            : card.plan,
        }),
  };
};

export type {
  PaymentCardNeed,
  PaymentEvidenceCard,
  PaymentQrNeed,
  PaymentTextNeed,
};
export {
  isAccountNeed,
  isPaymentCard,
  isQrNeed,
  isTextNeed,
  needExtraProseOf,
  ownerProseFieldsOf,
  sanitizeDraft,
  sanitizeField,
  sanitizeOptions,
  sanitizePlanAndEdits,
};
