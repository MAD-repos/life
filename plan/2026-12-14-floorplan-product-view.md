# Life’s product view in Floorplan [PAUSED]

Created: 2026-12-14
Updated: 2026-12-15
Branch: t3/try-floorplan-visualizer
Thread: mcp:c9683a70-5964-46fe-82e9-c7b5e561c79e:fork
Worktree: t3-332af179-25f801b53dca4c37
PRs: None

## What the map should answer

“I promised someone yesterday that I’d do something. Did Life hear me, remember it and put it on my list?
If it stopped along the way, where and why?”

Open Life’s local Floorplan and start with **Capture · Memorize · Act**. Keep **Shared** within reach for
controls that affect all three. Let someone follow that question from the product down to individual
files, see what can go wrong and check the evidence for each claim. Keep the native architecture view
one click away.

On December 15 the owner approved publishing milestones 1 through 3 to main.
Keep the separate local build. Refresh automation and changing the default launcher remain out of scope.

## Milestones

- [x] Integrate the product view · Make the original hierarchy searchable in the actual Floorplan viewer.
- [x] Follow one spoken promise · Verify the working path, a refusal and recovery. Present for review.
- [x] Map the remaining capabilities · Reconcile code, journeys, omissions and evidence after the pilot.
- [x] Publish the reviewed product map on main · Keep the default launcher and the local demo intact.
- [ ] Keep the map current · Prove that a refresh preserves editorial choices and surfaces stale claims.

## Pilot outcome · 15 December

The [local build](../scripts/gen/product-view/build.mjs) stages a verified Floorplan 0.11.0 skill,
scans the checkout and writes only the preview in `.journeys/life-floorplan.html`. The original demo
and default launcher remain in place. The native dependency layout put Act first, so the extension
presents the same nodes in product order and keeps the native graph under Architecture.

The [catalog](../scripts/gen/product-view/catalog.json) is now the editable source. All 60 journeys
have a primary home across 21 groups. All 274 OpenSpec file references and 12 extra pilot files resolve.
The rest of the graph uses provisional file placement and Floorplan’s default labels.

Local checks covered the five steps, search, scenarios, a Swift file and back, a direct link, a missing
file, an unassigned capability, the architecture switch, return to a step, compact layout and a missing
plugin. The last good build survived. The saved demo retained its original checksums. All seven OpenSpec
domains validated. These checks establish navigation and evidence links only.

The [pilot notes](../scripts/gen/product-view/promise.json) distinguish observed behavior from gaps.
On macOS at `4482fe42d`, local Whisper tiny.en transcribed a synthesized promise about a library book.
A disposable test adapted the existing headless flow to supply that transcript and scripted model replies.
Life wrote an episode and read back an active, quote-checked promise. With a simulated speaker feed,
the connector refused absent permission and unknown attribution. A fake list rejected the first write,
accepted a fresh request once and showed one open item after a repeat. Marking it done and removing it
were separate operations. Removal suspended automatic adds. The fixture passed 13 assertions, and
93 related tests passed separately. No live device, production speech service, live model or real task
list was exercised. The temporary fixture was separate from the committed test suite.

## Mapping outcome · 15 December

The inventory below describes the reviewed preview at `e93362db2`. Milestone 4 and both schedules
remain paused. The initial demo is untouched.

The [behavior inventory](../scripts/gen/product-view/behaviors.json) consolidates nine Hydrogen reports
from `fc4d58336`. Capture covered recording, communications and personal sources. Memorize covered
evidence processing, people and derived knowledge, and recall and recovery. Act covered answers,
external actions and delegation. The reports supplied leads. The map uses repository paths and keeps
personal material and raw transcripts out of Git. Rebuild from Life’s root with
`bun scripts/gen/product-view/build.mjs` and open `.journeys/life-floorplan.html`.

The reviewed preview has 114 behaviors across 21 groups. Capture has 27, Memorize 28, Act 47 and Shared 12.
Each behavior has a home, links to implementation and related tests, and a description of the limits
of those tests. Follow related behaviors across groups or open a file to see which behaviors use it.
All 60 journeys and 167 scenarios remain available. Zero journeys are unassigned or assigned twice.
All 563 distinct file references across the inventory, pilot and OpenSpec resolve in the 3,310-file
graph. Graph placement beyond the authored links is still provisional.

The overview lists 23 behaviors without a linked journey, including background bridge joins,
continuous mail capture and quote verification. A related journey can cover only part of a behavior.
No behavior lacks a related test file. Direct checks can still be missing, for example for audible
pronunciation. On `90b7a79e5`, 137 isolated Bun tests passed across the 13 files listed in the
[catalog](../scripts/gen/product-view/catalog.json). 17 behaviors reference one or more of these files,
97 reference none. File overlap cannot establish that a whole behavior passed. No live accounts,
devices, models, calendar, list or payment service were exercised in this phase.

Decisions to review before changing OpenSpec

- J024 covers retention. Messages have a version browser. Notes expose archived changes differently.
- J034 links a worker check. The map connects steering directly to the tested main session and
  separates it from rating an answer. The original OpenSpec evidence remains visible.
- A successful nightly run can now allow history processing later that day. A repeatedly failing
  week can be recorded and skipped. Mac handoffs can remain pending across restarts.
- The registry includes retired Git and GitHub records. Contacts, visits and calendar guests supply
  context. Payment matching and approving a payment transfer are different capabilities. Life only
  matches existing payment evidence.

All seven OpenSpec domains validated. The standalone guide retained 274 linked files. Viewer checks
covered WhatsApp versus imports, J024, J034, file backlinks, the gap list, cross-group navigation
from speech to a task, and searching for the send crash test at desktop and compact widths.

## Publication · 15 December

The publication branch groups the preview commits into one tooling change on current main.
The map distinguishes routing a question from proving that a matter and its draft stay unchanged.
The original fixture results remain tied to their recorded revisions. The landing adds links to
the matter routing, prompt and conversation test. Refresh work remains paused.

## 1. Integrate the product view

- Recreate the [artifact below](#artifact-baseline) inside the existing viewer. Start on the three pillars,
  with Shared secondary. Search across all four by source, behavior or journey ID. A group opens its explanation,
  limits and journeys. A journey opens its path, scenarios, named tests, evidence notes and implementation links.
  Back restores the selection, search and scroll position. Honor existing links directly to a file or node.
- Use a small Git-tracked catalog for stable IDs, ordering, copy, cross-links and hand-traced steps.
  Reuse the readers in [product-map.mjs](../scripts/gen/product-map.mjs) and
  [product-evidence.ts](../scripts/gen/product-evidence.ts) for paths, scenarios and evidence. Keep
  [OpenSpec](../openspec/README.md) authoritative for those records. Give each journey one primary home
  and allow references elsewhere. Keep groups with no journey visible. Treat unassigned journeys as gaps.
- Give the pillars real Floorplan nodes in a separate pilot build. Use the viewer’s panel for deeper choices
  and its flow API for linked steps. A board can show only existing graph items. Each file has one primary
  graph home, even when several capabilities use it. Resolve links by exact repository path against the current
  graph. Keep unmatched references readable and mark them as unmapped. Never invent an import or a file.
- Try a single Life build command. Floorplan 0.11.0 bundles its own `assets/ui/*.js` before computing the
  page’s security policy. Stage a disposable copy of the verified skill from either supported client, add
  Life’s UI there, then run upstream build or refresh. Use `window.Floorplan` v1, escaped data and event
  listeners. Leave the plugin caches, upstream source and generated HTML untouched by hand. This packaging
  detail depends on the version. Prove it first with a tiny graph and stop if the API or policy is incompatible.
- Keep the catalog, UI and authored Floorplan inputs in Git outside ignored output. Keep generated maps and
  private local edits on the Mac. Test in a separate output location. Promote only after successful validation
  and owner review. A failed build retains the last working map. [The launcher](../tools/product-map.command)
  still offers `--guide` and falls back to the guide without creating a map in a clean checkout.

**Check in the viewer.** Search “WhatsApp”, distinguish live capture from imports, open J024, follow a real
file and go back. Search J046 directly. Open mail capture with no dedicated journey. Switch to architecture
and back. Try a missing file and a direct graph link. Confirm local opening works without a network request,
blocked script or second viewer. Record which behaviors were actually exercised.

## 2. Follow one spoken promise

Use one fictional recording and a disposable list. Never read personal material or write to the live list.
Trace these five steps across the graph. At each stop show what happened, what could prevent it, what the
person can do next, the responsible files and the strongest available evidence.

| Step                  | What to demonstrate                                                                           | Failure or recovery to show                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Capture · J018        | Record, disconnect, reconnect, transfer and transcribe.                                       | A pending upload leaves a gap. Check what survives reconnect and when the words become available.       |
| Memorize · J003       | Check who spoke against the source turn.                                                      | A suggested speaker can still be unknown. Recheck attribution after identification.                     |
| Memorize · J025, J027 | Follow the episode to the quoted observation and open the original words.                     | A quote can be correct while the inferred promise is wrong. Show correction or missing evidence.        |
| Act · J046            | Separate an explicit request from a connector asking to add a task under standing permission. | Repeat with uncertain attribution or permission off. Show the refusal and verify the list is unchanged. |
| Act · J046            | Distinguish the attempt, recorded result, actual list item and later completion.              | Show a failed write, a duplicate request and what happens when an automatically added item is removed.  |

Start at [the connector](../apps/server/src/host/http/tools/todo-list-tools.ts) and
[the list writer](../apps/server/src/host/acts/change-todo-item.ts). A promise alone triggers no list write.
The connector’s observation route requires standing permission, a current importance-3 spoken promise or
to-do credited to the owner, a private list and room under the daily cap. Show the explicit request path
separately. Never infer task completion from task creation.

**Evidence.** Label a specification, an implementation, a linked test and a witnessed run separately.
For a run, record the revision, platform, fixture or device, substitutions, result and what remained untested.
The [headless flow](../scripts/e2e/e2e-key-flows.test.ts) substitutes voice and model calls.
The [iOS citation example](../apps/ios/LifeE2E/Flows.swift) uses mail. Neither certifies the whole recording
journey. Mark gaps openly until the relevant device and list behavior has been observed.

**Review together.** Can the owner find the quote, tell why a task appeared or didn’t, and distinguish a
tested result from an assumption without reading code? Decide where the grouping or amount of detail needs
to change before mapping more files.

## 3. Map the remaining capabilities

Use the nine Hydrogen inventories from `fc4d58336` as leads. Trace each capability from the actual trigger
through its checks to an observable result. Record platform differences, limits, failure and recovery.
Keep shared mechanisms linked across groups. Flag obsolete and missing journeys for a decision. For example,
verify J034 against main-session steering as well as the worker test currently linked in OpenSpec.

At planning time the seven domains contain 60 journeys and 167 scenarios. The trial matched 274 evidence
paths. Those counts measure inventory only. Reconcile against the current files at build time. Report
unassigned, multiply assigned and unmapped items separately from behaviors lacking tests or a recorded run.

## 4. Keep the map current

Exercise the same Life build command in a fresh worktree and on an existing map. Compare changed paths,
journey IDs and linked tests to the catalog. Include a behavior-only edit with unchanged exports, a rename,
a missing link, an unrelated change and a second refresh with no changes. Preserve authored text and local
work. A plain upstream rebuild may omit Life’s UI. Detect that case and offer the Life rebuild or the guide.
Keep review advisory, with no automatic amendments, new gates or changes to the two paused schedules.

## Artifact baseline

This is the original proposal for comparison. Edit the catalog and pilot notes for changes.

### Capture

What comes in, and what survives a gap?

**Record the world around me** · J015, J016, J017, J018, J057

Limitless Pendant · Omi · iPhone · Android · Watch

Pair or replace a recorder, check its battery and recording state, pause, resume and catch up. The Watch
controls capture. Android handles Omi sync. Older Omi firmware can release audio before the phone has safely
stored it.

**Keep the right audio** · J019

Speech · speakers · quiet intervals · dictation

Separate speech from silence, transcribe and group conversations. Exclude dictation and audible playback from
ambient transcripts. Dictating into a field and addressing Life aloud have different outcomes. Speaker identity
belongs in Memorize.

**Bring in conversations** · J024

WhatsApp · iMessage and SMS · LINE · Instagram · Messenger · LinkedIn · Telegram

Life reads local Mac stores or uses network bridges. It can keep versions it has already seen, follow replies
and transcribe chat voice notes. Messages deleted before capture may be missing. Connecting a reader and
enabling sends can be separate steps.

**Bring in mail, notes and files** · No dedicated journey

Apple Mail · Gmail · Apple Notes · documents and images

Avoid reading a Google account twice. Keep earlier note versions, extract document text and optionally describe
images. A locked note or a file still in iCloud may be unavailable. There’s no dedicated journey for continuous
mail capture.

**Place events in context** · J020, J021

Phone and FaceTime · Screen Time · Apple Health · Photos · visits

Call logs give participants and duration. Screen Time gives app use and domains. Sleep, workouts and photos help
reconstruct a day. Locations, contacts, calendar guests and time zones supply context even though they have no
separate source entry.

**Choose sources and import history** · J022, J023

Tell Life directly · Claude · ChatGPT · WhatsApp and Instagram exports · older records

Choose sources and history depth. Imports preserve past conversations without triggering new-message alerts.
Life keeps eligible writing from assistant exports. Git and GitHub collection has retired. Older agent task
reports have a separate ledger reader. An explicit “remember this” is traced in J029.

### Memorize

What does Life keep, infer and let me check?

**Keep the original evidence** · No dedicated journey

Source words · attachments · versions · local days

Life groups records into units by conversation and local day. Today’s messages can be searchable ahead of deeper
processing. Voice units refer back to the voice server. Filters keep duplicates, automated noise and Life’s own
output out of extraction.

**Reconstruct what happened** · J027, J028

Episodes · observations · conversation summaries · days

Life groups related records, then extracts selected claims with supporting quotes. A matched quote establishes
the words used. The interpretation can still be wrong. Photos, device use and Health can inform a day without
producing extracted claims.

**Work out who was there** · J003, J004, J031

People · contacts · voices · aliases · organizations

Calendar guests, nearby visits and other evidence can support a speaker suggestion. “Probably” can appear beside
an unnamed voice while later processing still sees an unknown speaker. Your corrections and directory take
precedence.

**Understand what matters** · J026

Relationships · projects · matters · goals · communication styles

Build people and area pages, track open matters, summarize current situations and learn how you write to each
person. Optional personal profiles and relationship histories add depth. You supply your goals. Life uses them
to prioritize work.

**Find and check the evidence** · J025, J060

Search by wording or meaning · chat history · photos · citations

Search across memory and original words, open a source, inspect who said what and review payment evidence. If
semantic search is unavailable, word search can still work. A summary may be absent even when the source is
accessible.

**Correct or forget** · J029, J030

Explicit statements · corrections · deletion preview · rebuilding

Save your words, correct attribution, retire stale facts or preview removal. A changed selection needs a new
preview. Confirmed deletions filter reads and can withdraw cards or affect linked tasks. Original app copies,
recordings, archives and backups can remain.

### Act

What can Life do, and who decides?

**Answer and adapt** · J032, J033, J034, J058

Ask Life · spoken requests · files · steering · ratings · spoken phrases

Ask in writing or aloud, redirect a running answer, stop it, rate it, or show and speak a translated phrase. An
uncertain wake phrase gets a request to repeat. Available controls differ by platform.

**Decide when to involve me** · J005, J002, J013, J035, J036

Alerts · quiet times · requests · snooze · offline recovery

Rules, urgency and signals like a meeting or a call shape when Life interrupts. You can defer, revise, reject or
answer. Some offline answers can wait for reconnection. A chat send cannot be queued for later.

**Manage conversations** · J038, J039, J040, J041, J045

Find chats · read voice notes · mute · pin · archive · read receipts

Browse across networks, follow a voice note word by word, or jump to the original app. Local marks change Life’s
view. Typing and read receipts can reach the network when enabled. Hiding locally and unsending have different
effects.

**Prepare and send messages** · J042, J043, J001, J044

Suggest · translate · edit · forward · react · send · recover

Suggestions are text. Sending requires the reviewed draft and destination. If nothing went out, the card can
reopen. If delivery is uncertain, Life avoids an automatic retry. Editing and unsending depend on the channel.

**Follow through on commitments** · J046, J047, J048

Tasks · appointments · payments · receipt matching

Change a task by request. With permission, a connector can add a task from an eligible spoken promise. Life can
put past activity on a calendar, track agreed meetings, or add an event you approve. Life can recognize a
payment or ask you to confirm a possible match. Matching does not move money.

**Delegate and stay in control** · J049, J050, J037, J006, J059, J051

Agents · event waits · paid runs · takeover · activity history

Let Life pick up eligible matters, assign work yourself, or wait for a reply, visit or payment. You can approve
a capped Apify run, hand coding work to T3 when configured, and report problems to the caretaker. Taking over
holds automatic events until you hand work back. Mac continuation depends on the runtime.

### Shared

Controls that apply across all three pillars

**Connect and recover access** · J007, J008, J009, J010, J011

Computer setup · phone pairing · assistants · sign-in · remote access

Resume setup, recover a failed connection, understand which device is paired and revoke access. Granting a
client access and authorizing an outgoing message are separate decisions.

**Set preferences and limits** · J012, J014, J052

Profile · language · display · startup · providers · budget

Choose how Life reads and displays information, when it runs, and which providers and spending limits it uses.
These controls affect several capabilities at once.

**Protect and move data** · J053, J054, J055, J056

Phone exports · recorder library · computer backup · Mac migration

A phone export, a voice-server transfer and a complete computer recovery protect different material. Keep the
original safe while checking the restored copy. Access and credentials can require setup again.

### Journey notes

- J001 · The lost-result case is about uncertainty. A successful tap alone cannot establish delivery.
- J003 · Voice suggestions can help you identify a speaker. The test for naming a voice uses a simulated card.
- J025 · The iOS quote example uses mail. It cannot certify a recording’s path from Bluetooth to a citation.
- J030 · Life can hide material from subsequent reads even if index rebuilding has to wait. The original source may retain it.
- J034 · The linked server test covers a worker. A separate main-session test checks steering Ask Life. The iOS example checks the order of requests.
- J046 · The connector must request the addition. It checks your prior permission, a current high-priority spoken commitment attributed to you, a private list and the daily cap.
- J048 · A matching amount with an uncertain payee can prompt a question. A payment can settle only one card.
