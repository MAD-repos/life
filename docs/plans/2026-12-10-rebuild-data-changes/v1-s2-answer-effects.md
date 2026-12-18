# v1 S2: Answer effects bound to what he saw

Additive stored-shape changes only (no migration required; existing lines parse identically):

- `memory/corrections.jsonl` (`records/correction.ts`): added `kind: "step-not-yet"` (`ref`, `until`, optional `matter`, `step`, `note`) for "Not yet" answers on `your move` and `ending` checks, keeping the step and matter open with its due date unchanged instead of writing a matter `defer` or `snooze` control.
- `memory/matter-log.jsonl` (`records/matter-event.ts`): added optional `askAgainAt` (`isoDateTime`) on `opened`/`revised` (`READING`, nullable) and `step` events so model-chosen return times (S1) persist on matters/steps and feed into S2.
- `memory/requests-for-owner.jsonl` (`memory/owner-requests/request-submission.ts`): added optional `askAgainAt` (`isoDateTime`) on `Ask` / `SubmittedRequestDetails`.
