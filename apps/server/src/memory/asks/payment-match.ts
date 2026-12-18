import type { EventFilter } from "../../records/registered-agent";
import { dayStart, localDate } from "../time/zone-store";
import { HALF_CENT } from "./needs";

// Shared payment normalization and deterministic outgoing-payment checks used by
// `host/owner-requests/done-seen.ts`, `events/event-channels.ts`, and `memory/matters/matter-observer-actions.ts`.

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
  /** When true (raw `Payment` rows), outflows are negative; otherwise `amount` is already a positive outflow. */
  signed?: boolean;
}

/** Whether a booked payment record represents money going out (never an inflow or zero). Pure. */
export function isOutgoingBookedPayment(
  payment: BookedPaymentEvidence
): boolean {
  const paidOut = payment.signed === true ? -payment.amount : payment.amount;
  return Number.isFinite(paidOut) && paidOut > 0;
}
