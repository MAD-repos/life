/**
 * Who a read is handed to: his own app (`owner`, proved at pairing), an agent (by the id its token or door proved), or
 * another app (by its OAuth client). Not who wrote it, not a person of his memory.
 */
export type Reader =
  | { kind: "owner" }
  | { id: string; kind: "agent" }
  | { clientId: string; kind: "app" };
