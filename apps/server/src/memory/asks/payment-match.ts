import type { EventFilter } from "../../records/registered-agent";
import { dayStart, localDate } from "../time/zone-store";
import { HALF_CENT, isToPayee } from "./needs";

// Shared payment matching rules used by both `host/owner-requests/done-seen.ts` (payment cards) and
// `memory/matters/matter-observer-actions.ts` (verifying payment claims and closures against booked payments).

/** A bank's own account-name field, which names the payee when the merchant is a shop's name ("SHOP (A/C Name: SHOP CO.,LTD.)"). */
const ACCOUNT_NAME = /\bA\/C Name:/i;

/**
 * Who a payment went to, as its bank line names it: its account-name field when the bank gives one, its own brackets
 * kept ("North (UK) Services Ltd"), to the bracket that closes the one it sits in; else the whole line. A field given
 * blank, or one whose bracket never closes, names no one: its end is not known. Pure.
 */
export function paymentPayeeOf(merchant: string): string {
  const field = ACCOUNT_NAME.exec(merchant);
  if (!field) {
    return merchant;
  }
  let open = 0;
  for (const ch of merchant.slice(0, field.index)) {
    open = Math.max(0, open + (ch === "(" ? 1 : 0) - (ch === ")" ? 1 : 0));
  }
  let depth = 0;
  let name = "";
  for (const ch of merchant.slice(field.index + field[0].length)) {
    depth += ch === "(" ? 1 : 0;
    depth -= ch === ")" ? 1 : 0;
    if (depth < 0) {
      return name.trim();
    }
    name += ch;
  }
  return open > 0 ? "" : name.trim();
}

/** The event filter that sees a payment by its exact amount (within `HALF_CENT`) in its own currency. Pure. */
export const paymentFilterOf = (amount: {
  currency: string;
  value: number;
}): EventFilter => ({
  above: amount.value - HALF_CENT,
  below: amount.value + HALF_CENT,
  channels: ["payments"],
  quantity: `${amount.currency.toLowerCase()}_out`,
});

/** Whether a booked payment came on or after the local day of `since` (exact instant when known, else booking day). Pure. */
export function isPaymentOnOrAfter(
  payment: { at?: string; day?: string },
  since: string
): boolean {
  const dayFloor = dayStart(localDate(since));
  if (payment.at !== undefined) {
    const paidMs = Date.parse(payment.at);
    return Number.isFinite(paidMs) && paidMs >= dayFloor.getTime();
  }
  return (payment.day ?? "") >= localDate(since);
}

/** Structured booked payment evidence attached to a fresh observer read (`FreshRead.payment`). */
export interface BookedPaymentEvidence {
  amount: number;
  at?: string;
  currency?: string;
  day?: string;
  merchant: string;
  note?: string;
  /** True when `amount` uses the payments contract sign (negative = outflow); false/omitted for unsigned fixture amounts. */
  signed?: boolean;
}

/** Expected payment attributes extracted from a demand, invoice, or payment matter. */
export interface ExpectedPayment {
  amount?: { currency: string; value: number };
  payeeNames?: readonly (readonly string[])[];
  since: string;
}

/**
 * Whether a booked payment record satisfies `expected`, using the exact same rules as `done-seen.ts`:
 * money out (never an inflow when signed), on or after the demand's day, matching amount within `HALF_CENT`
 * and currency when known, and matching payee (`isToPayee`) when payee names are known. Pure.
 */
export function matchesBookedPayment(
  payment: BookedPaymentEvidence,
  expected: ExpectedPayment
): boolean {
  const paidOut = payment.signed === true ? -payment.amount : payment.amount;
  if (!(Number.isFinite(paidOut) && paidOut > 0)) {
    return false;
  }
  if (!isPaymentOnOrAfter(payment, expected.since)) {
    return false;
  }
  if (expected.amount !== undefined) {
    if (Math.abs(paidOut - expected.amount.value) >= HALF_CENT) {
      return false;
    }
    if (
      payment.currency !== undefined &&
      payment.currency.toUpperCase() !== expected.amount.currency.toUpperCase()
    ) {
      return false;
    }
  }
  if (expected.payeeNames !== undefined && expected.payeeNames.length > 0) {
    const payee = paymentPayeeOf(payment.merchant);
    if (!isToPayee(payee, expected.payeeNames)) {
      return false;
    }
  }
  return true;
}

/** Negated or conditional payment phrasing that is NOT an affirmative "has paid" claim. */
const NEGATED_PAYMENT_CLAIM =
  /\b(?:not|never|n't|hasn't|haven't|hadn't|pas|jamais|non|sans|unpaid|impay[eé]s?|if|si|until|avant|once|quand|lorsque)\s+(?:yet\s+|encore\s+|d[eé]j[aà]\s+)?(?:been\s+|a\s+|ont\s+|has\s+|have\s+)?(?:paid|settled|transferred|wired|pay[eé]|r[eé]gl[eé]|vir[eé]|effectu[eé]|re[cç]u)\b/iu;

/** Affirmative assertions that the owner has already paid or settled a demand/invoice. */
const AFFIRMATIVE_PAYMENT_CLAIM = [
  /(?<!\bnot\s)(?<!\bnever\s)(?<!n't\s)\b(?:has|have|had)\s+(?:already\s+)?(?:paid|settled|transferred|wired)\b/iu,
  /(?<!\bnot\s)\balready\s+(?:paid|settled|transferred|wired)\b/iu,
  /\bpayment\s+(?:was|has\s+been)\s+(?:made|sent|completed|received|settled|cleared|booked)\b/iu,
  /\bpayment\s+(?:sent|completed|received|cleared|booked)\b/iu,
  /\b(?:paid|settled)\s+(?:in\s+full|yesterday|today|earlier|on\s+\d)\b/iu,
  /(?<!\bpas\s)(?<!\bjamais\s)(?<!\bn')\b(?:a|ont)\s+(?:d[eé]j[aà]\s+)?(?:pay[eé]|r[eé]gl[eé]|vir[eé])\b/iu,
  /(?<!\bpas\s)\bd[eé]j[aà]\s+(?:pay[eé]|r[eé]gl[eé])\b/iu,
  /\b(?:paiement|virement|r[eè]glement)\s+(?:effectu[eé]|envoy[eé]|re[cç]u|valid[eé]|fait)\b/iu,
];

/** Explicit confirmation words in a distinct receipt/confirmation message (never a demand itself). */
const PAYMENT_RECEIPT_CONFIRMATION = [
  /\b(?:received|confirm(?:ed|ing|ation)?|acknowledged|settled|cleared|processed)\b[^.!?\n]{0,80}\b(?:payment|transfer|wire|settlement|invoice|balance)\b/iu,
  /\b(?:payment|transfer|wire|settlement|invoice)\b[^.!?\n]{0,80}\b(?:received|confirmed|settled|cleared|completed|paid\s+in\s+full|has\s+been\s+paid|was\s+paid|succeeded)\b/iu,
  /\b(?:merci|thank\s+you)\b[^.!?\n]{0,80}\b(?:payment|paiement|r[eè]glement|virement)\b/iu,
  /\b(?:paiement|virement|r[eè]glement)\b[^.!?\n]{0,80}\b(?:re[cç]u|confirm[eé]|valid[eé]|encaiss[eé]|effectu[eé])\b/iu,
  /\b(?:bien\s+re[cç]u|accusons\s+r[eé]ception)\b[^.!?\n]{0,80}\b(?:paiement|virement|r[eè]glement|somme)\b/iu,
];

/** Whether `text` makes an affirmative claim that payment has already been made. Pure. */
export function isPaymentClaimText(text: string): boolean {
  if (NEGATED_PAYMENT_CLAIM.test(text)) {
    return false;
  }
  return AFFIRMATIVE_PAYMENT_CLAIM.some((re) => re.test(text));
}

/** Whether a distinct non-demand raw message explicitly confirms payment was received or completed. Pure. */
export function isPaymentReceiptText(text: string): boolean {
  if (NEGATED_PAYMENT_CLAIM.test(text)) {
    return false;
  }
  return PAYMENT_RECEIPT_CONFIRMATION.some((re) => re.test(text));
}
