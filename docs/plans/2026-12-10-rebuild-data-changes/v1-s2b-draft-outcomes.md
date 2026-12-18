# v1 S2b: Distinct Draft Negative Outcomes (`take-over` vs `no_reply_needed`)

## Stored data change

- **Store:** `memory/requests-for-owner.jsonl` (`SubmittedRequestDetails.options`, schema version unchanged at `3`).
- **Change:** Additive optional boolean `takesOver: true` on `StoredOption` in `apps/server/src/memory/owner-requests/submitted-request-events.ts`.
- **Fresh & existing cards:** `withRequiredOptionsOf` in `apps/server/src/memory/owner-requests/submitted-request-state.ts` ensures every non-typed draft card carries both:
  1. A take-over option (`takesOver: true`, wire `role: "take-over"`, default label `"I'll handle it"`): owner takes over the reply, matter control becomes `"owner"` (`take` in `matter-log.jsonl`), obligation stays open, Life stops drafting on the matter/subject until a source changes or hand-back, answer outcome `"take_over"`.
  2. A closing plain-no option (`icon: "drop"`, pre-tap `closes` with `action: "drop"`, default label `"No reply needed"`): closes the linked reply step/to-do/matter as dropped via `endByHisWord(..., isDropped = true)`, answer outcome `"no_reply_needed"`.
- **Migration:** None required. Additive optional field; existing `requests-for-owner.jsonl` lines fold cleanly and open non-typed draft cards receive the two options at read/fold time.
