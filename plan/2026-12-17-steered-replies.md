# One answer per Ask Life turn [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/steer-session-speed

A follow-up accepted by a running turn belongs above its one activity and answer. Keep independent sends, late replies and failed attempts addressable. Preserve the existing shimmer, question bubbles, reply identity and controls.

## Milestones

- [x] Verify steering and session identity
- [x] Trace live latency, actual outcome and T3 activity summaries
- [x] Review the fix for one live status and correctly ordered replies
- [x] Implement and test live, reloaded and reconnected turns
- [x] Measure the approved prompt and document the evaluation approach
- [x] Review implementation and record proof for delivery

## Approach and proof

1. Carry the main turn's root entry number on the live thinking event after acceptance and on phone history from the existing thread turn link. Do not infer identity from timestamps, words or an empty reply. A refused steer stays separate. Keep existing keys, stop, replay, permissions and storage. No migration.
2. In Kit project the response below the last visible member, keeping individual question and reaction targets. Show one running line. Preserve handoffs, answer actions, errors and late replies. Cover live and reversed settlement, reattachment, restored history, absent roots and independent turns. Exercise C21 through the phone.
3. Use existing provider tool starts and ends. The production trace matched all four nested MCP calls, so a second dispatch observer is unnecessary. Reuse safe category formatting with structured scope such as open matters or project creation. Do not send arguments, private reasoning, raw code or results. Keep this display-only, independent of final reply parsing, with overlapping calls, failure, late events and public words tested. Test slow reads on loopback. Give authenticated reads a 60 second idle window. Two nested calls lost transport around 13 seconds while the server continued working. This is a safeguard, not a proven latency improvement.
4. With owner approval on 17 Dec, remove forced project creation and compulsory unrelated reads in the main brief, distinguish recording from execution, and allow concise public intent or findings during long work. Keep approval and send rules. Measure the brief on synthetic cases and update its catalog. No change to worker policy, live records or model choice.

Review found two races. Only settled entries get a grouping link from history because a live link is provisional until the runtime accepts. Send the root identity on a successful cold replay too. Exercise a refusal during refresh and a restart after settlement. An isolated 25.5 s loopback POST succeeded without changing the timeout. The incident does not prove which layer closed the connection.

The configured evaluator passed all four added scenarios before and after the change. This does not demonstrate a model quality gain. A separate composition regression checks that the instruction forcing directory writes and promising automatic dispatch is gone. The new brief passed eight cases, plus two answer and nine worker composition checks. No live owner request was repeated.

The server tests exercise refusal, live steering, restored history and cold replay. The Kit tests check which response is drawn. The simulator scenario sends a follow-up during a paced reply and checks its position through settlement. The iPhone flow passed through settlement. All 11 focused Kit tests passed. Independent review cleared the code and synthetic prompt receipts. A later compile check caught a union narrowing error in the persisted-reply guard. The retry case now has an explicit discriminant. Delivery is tracked in the coordinating thread.
