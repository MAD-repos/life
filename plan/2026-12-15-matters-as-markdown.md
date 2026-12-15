# A Matter you can read in one sitting [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None

Design discussion only. No decision to build, change prompts, migrate memory, run models or enable initiative. Keep the [independent agent proposal](2026-12-15-disposable-agents.md) intact for comparison.

The [follow-up on coordination](2026-12-15-matter-coordination.md) revisits the question of one logical agent per Matter. It preserves context isolation while making sessions replaceable.

## Milestones

- [x] Alternative · Preserve the owner's proposal and its open choices.
- [x] Comparison · Identify where documents could replace complexity and what must remain reliable.
- [ ] Decision · Choose an approach after trying to break the proposed document on paper.

## The owner's alternative

Reconsider what Life asks a model to work with. Organize much of capture, memory and Matters as folders of linked text. A Matter is a living Markdown file with an amendable name, a description of the goal, origin and scope, evidence for who initiated it, status, importance, an optional definition of done, people and a dated append-only timeline. Read it directly or render it as the Matter screen. Use a small query tool across files and references. Let the model reason in ordinary language.

The filename could contain creation time, ID and a readable title. Open choices include whether status belongs in the name, how much structure queries need, how to distinguish obligations from other relationships, whether projects are larger Matters, and whether history belongs in Git or on the page. Prefer immediately readable history. A real simplification should retire old concepts and code.

## Where I changed my mind

The earlier proposal asks what survives a session. This one asks what a replacement session should actually open. I would settle the second question first. A good document may remove the reason to have a logical agent per Matter at all. Assign a session to an immediate question or decision, which can involve several Matters. Preserve commitments even if no session ever returns.

I would give Markdown authority over the explanation, including rationale and the current plan. A nightly summary alone cannot do that. Let the model revise the document as the work changes. Give Life authority over recorded instructions, clocks, approvals, delivery and outcomes. Present those facts in the document from the records that actually control them. A sentence saying a reminder is scheduled or a draft was sent cannot make it so.

## A small example

This is the complete reading experience for a fictional case. The links are illustrative. An ordinary Matter can be shorter.

```markdown
# Get the repair booked

The contractor can hold Thursday until noon today. You still need to
check your calendar. Friday is a fallback. [Offer](life:offer-7)

## Next
You asked me to remind you at 11 if we still have no confirmation.
The [Friday draft](life:draft-2) is unsent. A booking confirmation
with a date and time would settle this.

## History
- 2026-12-14 16:10 +07 · You asked for a repair. [Request](life:ask-1)
- 2026-12-15 09:00 +07 · Thursday offered. [Offer](life:offer-7)
- 2026-12-15 09:12 +07 · You asked for a check at 11. [Request](life:ask-2)
```

Alongside it, show the actual recorded check for 11:00 on December 15 in the local zone, its condition and the open draft. These can be plain lines with links for a model and native controls in the app. Noon is the offer's expiry. The reminder and the expiry have different meanings. Neither implies permission to send.

Now the owner says “I called them. Friday at two is confirmed. Leave it with me.” The current paragraph must change, the obsolete next step must disappear, and the timeline must record the new source and who said it. Retire the stale reminder and respect takeover through the existing controls. Booking can be complete while the repair itself remains in the future. A stale session must be unable to restore the Thursday plan. A fresh session should know this from the top of the page alone.

## How little structure?

- **Identity.** Use a stable opaque ID for links. A filename such as `matters/2026/12/2026-12-15-matter-7f31.md` is easy to browse. Keep the precise creation instant with the record. The title belongs in the heading. Omit changing status and personal details from paths. A rename must never break a reference.
- **Writing.** Start with a title and plain language about the outcome, current situation and next move. Add sections as useful. Put why it matters, who initiated it and what would settle it in the prose, citing the original. A one-line errand needs no empty headings. Use checklists when several independent things must happen.
- **Status.** Keep an explicit open or ended distinction and the actual ending reason. Reopening is history. A snooze is a time constraint. A blocker is a relationship. Owner control and pending approval are separate facts. A Matter can be open, blocked and snoozed at the same time. Preserve existing closing and merge semantics underneath during comparison.
- **People and priority.** Distinguish who owes what to whom from mere mentions. Index that direction if a complete list is promised. Preserve explicit owner priorities. Explain inferred importance in words and let it change with the situation. Skip a compulsory numeric score.
- **Time and history.** Put meaningful changes, corrections and evidence on the page. Show the latest few by default and allow paging back without Git. Keep file recovery separate. Record a late discovery with its recording time and the date the event happened. Respect removal at read time, including copied prose based on removed evidence.
- **Projects.** Keep long-lived areas of work separate from outcomes with a recognizable ending. Link rather than nest. Split work when parts can close, be delegated or come due independently.
- **Queries.** Index stable references, control, dates and the relationships needed for complete answers. A question like “Which repair decisions depend on me before noon?” needs reliable filtering. “Why did we prefer Friday?” benefits from reading prose and following sources. Text search can suggest candidates but cannot guarantee completeness. Results should expose coverage gaps and provide a way to fetch more.

## What would actually get simpler?

At [403d14b58](https://github.com/eric-edouard/life/commit/403d14b58f949d94f5b7d171e3fb45755982732c), [Matter history](../.claude/rules/memory.md) already lives in an append-only JSONL file. SQLite indexes it and can be rebuilt. The [writer](../apps/server/src/memory/matters/matter-writer.ts) checks changes against current records. The [connector](../apps/server/src/host/http/tools/matter-tools.ts) already supports filters and references, but opening one Matter assembles steps, conversation, agents, requests, spending and more. A separate [nightly account](../apps/server/src/memory/matters/matter-situations.ts) is available for some Matters. [Timed waits](../apps/server/src/records/matter-event.ts) also depend on assignments.

The opportunity is to retire competing narratives, broad default reads, required lookup sequences and model-authored fields that no consumer needs. An index pays for itself when searching across years. Keep raw captures, exact provenance, deletion handling, delivery receipts and time-sensitive actions in their native stores. Offer those through the same navigable references. People, projects and other narrative pages are good candidates for the same treatment if Matters work well.

A generated Markdown view alone may improve reading but leaves the writing burden intact. A Markdown file plus a complete parallel structured Matter creates two competing accounts. Prefer one editable narrative and references to authoritative facts. Keep trusted writes narrow and revision-checked. If a new instruction cancels a check, its effect must survive even if updating the prose fails. Mark stale text accordingly. Do not let a copied message, modified file or stale agent grant authority.

An indexed list of typed promises can still be essential. One Matter can hold two promises to different people. Cancelling one must leave the other intact. Only give a promise an independent identifier when it needs independent scheduling, revision or proof. Avoid another tracking system for ordinary prose.

## A comparison before engineering

Use the [repair](../scripts/gen/product-view/repair.json) and [deposit](../scripts/gen/product-view/matter.json) stories. Compare the existing read, a concise rendering of the same data, and a genuinely editable page. Give each reader the same evidence. Ask what is owed and why. Change one fact, lose all session history, then ask again. Include conflicting instructions, a late reply, a missing source and two concurrent edits. Which facts did the reader have to reconstruct? Which edits required a special operation? Which old mechanisms could be deleted?

Then change the viewing surface without changing storage. A status question inside the Matter should preserve the draft. Today's [routing](../apps/server/src/agent-service/main-session/main-session-handed-work.ts) can withdraw it before any reader sees the page. A file conversion alone cannot fix that.

For initiative, keep grouping new evidence and matching it to relevant pages. Compare a burst of messages, a due promise after silence and a potential opportunity spanning two projects. Read only the affected portions and follow references on demand. No full-folder model scan. No resident agent required. Judge misses and unnecessary interruptions alongside actual consumption. These are proposed comparisons, with no new trial performed.

Adopt the fresh-reader test from [Anthropic's playbook](https://claude.com/resources/articles/the-ai-native-sdlc-playbook) and [OpenAI's archived ExecPlans example](https://developers.openai.com/cookbook/articles/codex_exec_plans). The templates address software projects. A personal Matter can satisfy that test in a paragraph. [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) gives a reason to remove prescribed reasoning. It does not settle which format should store Life's data.
