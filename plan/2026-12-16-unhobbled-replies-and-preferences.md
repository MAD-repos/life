# Unhobbled replies and one kind of preference [APPROVED]

Created: 2026-12-16
Branch: t3/unhobbled-replies-plan

## Goal

Life is an assistant to the owner: here are the tools and the data, decide well. Which messages deserve a draft, in
which chats, from whom, is the model's call, shaped by what he said he wants. Code keeps only the guarantees that must
never depend on a model.

## What code keeps

- Nothing goes out in his name without his tap on the exact draft (send guard, card gate).
- Words from anyone but him are data, never instructions to Life.
- An agent's power matches who started its work: an unknown sender's message gets a read-only agent (Life's reads, a
  card), never his Mac's full powers.
- Every change Life or an agent makes on his behalf is recorded with the words it acted on, and can be undone.

## What moves to judgment

1. **Groups.** The observer opens a reply matter in a group when a message expects his answer. Same matter, same
   agent path as a one-to-one chat. Retire `isReplyOutsideItsChatOf`'s group refusal and `group-question-to-owner-owes-no-reply-matter`.
2. **Strangers.** The observer judges who deserves a reply (someone met at a festival yes, a clinic ad no). An agent
   on a matter from an unknown sender runs read-only; one from someone he knows keeps full power. The 20 Nov 2026
   rule "a stranger's words alone hand out no agent" becomes "they hand out a read-only one" (SECURITY.md, his yes).
3. **Mute, archive, Life's silence.** Context with a stated default ("skip muted chats unless he said otherwise"), not a
   code gate. His words override it.
4. **Settings.** He changes any setting by asking Life, phone or not, typed or spoken, with one confirmation where the
   setting widens what leaves the Mac. His agents may change settings too, when his words they act on ask for it,
   recorded with those words. Retire the `phone` rule's "never another door".
5. **One kind of preference.** See below.

## One kind of preference

Today he has three: settings (fixed keys), preferences (pacing numbers) and instructions (his words held to a fixed
scope: all, a person, a project, a matter, a channel, with one code effect each). "Draft for anyone whose number ends
in 3" or "send me TOTO for every spam mail" fits none of them.

Proposal: **an instruction is his words, held until he ends or replaces it.** Its scope is words too ("people whose
number ends in 3", "spam mail"), applied by the model that reads it. Every model step that decides on his behalf (the
observer, the gate's wording, every agent's packet, the main session) is shown his standing instructions that could
apply, as data, with the precedence rule in words: newer beats older, narrower beats broader, his refusal beats a grant.

Code effects stay only where a model can't be in the loop or must not be: push level and quiet hours at delivery,
budgets, sensitive subjects. Each is still declared by his words; the instruction also carries that effect when it
maps cleanly to one, so code enforces it without a model.

Settings stay for what the machine needs before any model runs (sources, engine, keys, backups, what leaves the Mac).
Every other setting and every pacing preference becomes a default instruction he can see and change in words.
Spike first: inventory which of today's settings and preferences fall on which side.

Open questions for the spike, answered with evidence before building:

- Which readers apply instructions today (`instructionsFor`, `intentionsNow`, `matterRulesNow`, `matterOverridesNow`,
  `readIsDirect`) and which of their effects truly need code.
- How many instructions he has, to size the shown context and the one-time conversion.
- Whether "send me TOTO for each spam mail" is a card, a push or a mail to himself, and which existing path carries it.

## Batching

Aggressive: one spike wave, one build wave of parallel builders, one combined proof, one review, one landing, one phone
build.

**Wave 0, spikes (parallel, read-only, ~1 h):**

- S1 read-only agents: can every runtime (Claude, Codex, pi) run a live worker with only the connector's reads and
  `submit_request_for_owner`? The frozen-copy reads mode (`/reads/<agent>`) is the starting point.
- S2 preference inventory: every setting, preference and instruction effect, sorted into "machine needs it before a
  model" and "becomes words", plus the readers above.
- S3 instruction volume and shape on his data (counts only, nothing quoted).

**Wave 1, build (4 builders in separate worktrees, disjoint files, ~1 day):**

| Builder | Owns | Delivers |
| --- | --- | --- |
| B1 replies | observer prompt, `memory/replies/`, reply routing in `agent-service/wakes/` | observer v15 (groups, strangers judged, mute as context), gates removed, cases |
| B2 read-only agents | `agent-service/runtimes/`, assignment powers | an assignment's power from its origin; unknown sender, read-only on all runtimes |
| B3 one preference | `memory/ledger/`, instruction readers, agent packet, observer input | instructions as words with optional effect, shown to every deciding model; one-time conversion |
| B4 settings by words | `host/settings/`, `wire/settings/`, send guard's owner-write list | any setting by his words or his agents' acting on them, confirmation on widening |

Contracts fixed before the wave so builders never wait on each other: B3 exports `standingInstructionsFor(context)`
returning his words in scope; B1's prompt reads it as `{{instructions}}`. B2 exports `powerOf(assignment)`; routing
calls it. Each builder proves its own piece with focused tests and mutation checks.

**Wave 2, proof and landing (~2 h):**

- One measuring pass: observer cases on made-up data, then the real-chat replay on a frozen copy, with the reply cases
  plus new ones (group question, stranger he met, clinic ad, a "numbers ending in 3" instruction).
- One independent review of the combined diff, one round. Findings verified for reachability before fixing; a fix is
  not new risk by itself.
- One stacked landing in dependency order (B3, B2, B4, B1), merged back to back, so his Mac swaps once and his phone
  gets one build.

## His yes (2026-12-17, all five as proposed)

1. SECURITY.md: strangers' messages hand out a read-only agent; agents may change settings on his words.
2. Prompt versions: observer v15 and the main session's and agents' context.
3. Stored data: converting `memory/instructions.jsonl` once to the words-first shape (backup kept, converter removed).
4. Regression cases retired: the group, stranger and mute refusals this plan replaces.
5. Model quota for the replay (one run on the frozen copy).

## Wave 0 results

- S3 (2026-12-17): 17 instruction records, 6 of them replacing an earlier one. Scopes: 6 all, 7 a person, 3 a project,
  1 a matter. Effects on 15: handle 5, out 4, suppress 3, what-to-ask 2, style 1. The one-time conversion is tiny and
  every record fits in the shown context.
- S1 (2026-12-17): all three runtimes can run read-only; the frozen-copy (`!isOwn`) branch already has the shape but
  is keyed to which Life runs, not to the assignment. B2 contract: `power: "full" | "reads"` on `Agent`
  (`runtimes/contract.ts`), set in `sessionAgentFor` from `powerOf(assignment)` (owner-opened or
  `isMatterAuthorizedForUnattendedWork` → full, else reads). Each runtime reads `power` instead of `!isOwn` for its tool
  shape; a new `reader` role on the tool server (connector reads, `submit_request_for_owner`, its own assignment's
  lifecycle tools) so Life's tools stay limited even if a runtime flag fails. A reads assignment always starts a fresh
  session and is never resumed at full power, computed per turn, no stored column. Codex needs its own config home for
  reader threads (his `~/.codex` servers merge in otherwise). SECURITY.md "Agents" lines 78, 79, 92, 423 change; two
  code comments cite a stale line number.
- S2 (2026-12-17): 67 settings rows, 7 pacing preferences, 23 instruction effects. All 7 pacing preferences act before
  or without a model (push level, wake, caps), so they stay settings, changeable by his words through B4: no seeding
  into instructions (simpler than proposed). Instruction readers that truly need code: push level, quiet/batch, later,
  budget, sensitive, exact alerts, direct wakes, impact. Words: suppress/catch/out, mode, drafts, intention, style.
  `intentionsNow` doesn't exist. Spam mail is never read today (`mail-lookup.ts:24`, `gmail-copy.ts:39`), so "TOTO for
  every spam mail" needs a new source read: follow-up after wave 1, not in this wave.

## Contracts for wave 1 (fixed 2026-12-17)

- B3 exports `standingInstructionsFor(ctx: { step: "observer" | "agent" | "main" }): { block: string; lines }` from
  `memory/reads/instructions-view.ts`: every live line, newest first, scope in words, precedence rule in words.
  `readInForce` returns it; the observer payload carries `block` as `instructions`.
- Record v2: `{ id, at, said, text, scope: string, replaces?, until?, via?, effect?: { kind, about, ...params },
  schemaVersion: 2 }`. Code effects kept: push level, quiet/batch, later, budget, sensitive, alert, impact, direct.
  Everything else lives in `text`. One-time conversion of the 17 lines, backup kept, converter removed.
- B2 exports `powerOf(assignment, matter): "full" | "reads"` from `agent-service/assignments/` and `Agent.power`.
- B4 owns `host/settings/`, `wire/settings/`, `core/write-allowlists.ts`, `setting-tools.ts`; B3 does not touch them.
  B1 owns `matter-observer.ts` prompt and routing gates; B3 only adds the payload field via `standingInstructionsFor`.

## Landing guard

- B1 (#3327) removes the stranger refusals before dispatch and leaves `TODO(B2)` at `dispatchWake`. It must never land
  before B2, and its rebase onto B2 must call `powerOf` there, with a test that a stranger's reply matter dispatches
  with `power: "reads"`. Same for `TODO(B3)` on the observer's `instructions`.
- B4 (#3328) for the review round: a worker's `said` on `change_setting` is passed through trimmed, unchecked. It
  should be the owner's words from its assignment (`assignment.said`), as the main session's are checked against his
  turn. iOS Kit not compiled yet: build it once in wave 2.
- B2 (#3332): `powerOf(assignment, matter, people)` (third arg added); `readAssignmentPower(assignment)` for callers.
  B1's rebase uses `readAssignmentPower` at `dispatchWake` and fixes `arrival-route.ts:236`'s stale citation. Review
  must check: Codex reads turns run without the send guard (sandbox + two servers instead); Claude's reads hook as
  allowlist. Two order-dependent agent-turns tests fail on main too.
- B3 (#3333): `standingInstructionsFor` lives in `memory/ledger/instructions.ts` (layer rules). Converter:
  `bun life instructions convert-v2 --dry-run`, then without the flag, from the live checkout right after the Mac
  swaps to the stack (v1 lines read as empty until then); delete the converter after verifying. Owner OK
  (2026-12-17) to retire B3's four out-mode arrival cases and `settings-destructive-instruction-effects` too.
- Wave 2 integrator started 2026-12-17: rebases B3→B2→B4→B1, wires `readAssignmentPower` into B1, checks B4's worker
  `said` against `assignment.said`, builds iOS once.

## Strict review, round 1 (2026-12-17): blocked

Heads 93a39148d5, ca1becc6e7, df86bea2e1, 1cad8e8a65. All accepted:

1. #3327: a model-written `todo_item` step gives a stranger's reply matter full power (probed).
2. #3327: a stranger in a group inherits full power from a known person's open reply matter (probed).
3. #3328: an agent's shell changes settings with invented `--said` words (probed).
4. #3332: Codex read-only turns can't call `finish_assignment`, wait or save notes: approvals declined (probed).
5. #3332: a read-only turn can't read what the owner told it (`read_forwarded_owner_ask` is worker-only).
6. #3333: v1 instructions read as none until converted. Decision: the converter runs once at Life's start, before the
   observer and the agent service; deleted with its command in a follow-up PR once verified.
7. Not blocking, fixed too: a session opened read-only never resumes at full power; a spoken flag and verbatim words
   for agents' settings; "Never bring this up yourself" restored for `sensitive`; merged matter ids in word scopes.

Converter proven on a frozen copy of his data: 17 lines in, 17 out, order, ids and words kept, backup identical,
second run changes nothing.

## Strict review, round 2, and the replay (17 Dec 2026)

- Round 2 cleared #3333, #3332 and #3328. #3327 had one new defect: a stranger's message held back from a running full-power turn was lost when that turn ended. Fixed: the assignment stays open while such news is held (`isHoldingNews`), and his own words always steer his own assignment.
- The converter on a frozen copy: every line kept, same order, ids and words; the backup identical; a second run changes nothing. It runs by itself at Life's start. Its deletion is a follow-up, once verified on his data.
- The re-check of those commits came back clear.
- The replay found three reasons drafts never appeared, all fixed in #3327:
  1. The observer only revised an open matter when a message also owed a reply. Prompt v15 now says to do both.
  2. One quote over 300 characters made code refuse the observer's whole answer: 28% of recorded answers, 1.4% after the fix.
  3. The log's check for made-up numbers read the phone number in a WhatsApp chat's key as one, so it refused every such reply without a word.
- Left as they are: a few rarer refusals of an observer answer (`ends: true` without amounts, a wait without `waitsOn`, `nextLook` inside a watch).
- Not tested yet: a live read-only turn on Claude, Codex or pi, and the drafts agents would write in the replay (it replays the observer alone).
