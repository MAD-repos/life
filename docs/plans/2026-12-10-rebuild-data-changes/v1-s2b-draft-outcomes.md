# v1 S2b: Distinct Draft Negative Outcomes (`take-over` vs `no_reply_needed`)

## Stored data change

- **Store:** None (`memory/requests-for-owner.jsonl` schema version unchanged at `3`, `SubmittedRequestDetails.options` unchanged).
- **Read-time synthesis:** `withRequiredOptionsOf` in `apps/server/src/memory/owner-requests/submitted-request-state.ts` appends read-time options on non-typed draft cards while keeping the original stored `askedOptions` (restored by `askedCopyOf` on hand-edit and remainder copies so 3- and 4-option cards never exceed the 4-option storage cap):
  1. Take-over option (`takesOver: true`, wire `role: "take-over"`, default label `"I'll handle it"`): owner takes over the reply, matter control becomes `"owner"` (`take` in `matter-log.jsonl`), obligation stays open, Life stops drafting on the matter/subject until a source changes or hand-back, answer outcome `"take_over"`.
  2. Explicit `"No reply needed"` option (`id: "no-reply"`, `icon: "drop"`, pre-tap `closes` with `action: "drop"`): closes only the open subject step (and its matter if that step was the last open step) as dropped via `endByHisWord(..., isDropped = true)`; when the card has no open subject step (e.g., subject is the matter itself or already closed), closes nothing (`matterOutcome: "no_matter"`, empty `steps`/`todoItems`) and never falls back to closing unrelated steps. Existing plain-no options (`drop`, `no`, `skip`, `cancel`, `dont-send`) keep their prior drop-only meaning.
- **Migration:** None required.
