# Life tool clarity audit · 19 December 2026

Frozen at `b388dc0c8fc78afeb21f170c304ba55a6ff0d594`. The original answer follows in full with portable links. Its proposals are hypotheses to check against current behavior. Keep the [catalog](catalog.md) and this audit unchanged when scoring later revisions.

**Coverage correction.** The catalog listed 71 tools. The original tables rated 70. This addendum covers the missing row.

| Tool | What it does | Clarity |
|---|---|---|
| `read_people_and_organization_pictures` | Read profile pictures by picture ID from a party record. Owner connector only. | 🟢 |

The complete baseline has 36 green, 27 amber and 8 red ratings. Reader and Siri counts describe potential access. The ten UI blocks are a separate capability.

---

I've gone through the actual tool definitions, their descriptions, their availability by agent role, and the instructions surrounding them.

**My verdict is that Life has excellent capabilities, but the way we explain them to the intelligence needs quite a bit of work.**

There are **71 distinct Life tools**. Some are beautifully straightforward. Others read like internal engineering documentation that we've handed to an intelligent agent and expected it to decipher.

And we've definitely introduced some hobbling through the descriptions themselves.

I've also extracted [all 71 exact tool descriptions, including their role-specific variants](catalog.md) for reference.

## 1. What does each agent actually get?

| Environment | Life tools available |
|---|---:|
| Personal T3 with Life MCP, like this session | 53 |
| Ask Life main session | Up to 41 |
| Full Life worker | Up to 40 |
| Read-only worker | Up to 31 |
| Siri | Up to 23 reads |

These counts exclude T3's native capabilities, shell, browser, web search, additional MCP servers, skills and so on.

Some tools depend on enabled integrations. Read-only execution and Siri remain blocked on the embedded runtime pending confinement.

An important observation already. **27 of the 53 tools advertised to this T3 session carry an owner-token restriction.** The connector mixes capabilities intended for AI agents with capabilities intended for the Life app itself. Whether a particular call succeeds depends on its credentials and authorization.

That's unnecessary cognitive overhead.

---

# 2. Every Life tool

I've condensed what each tool currently tells the agent into plain English below, alongside my assessment of its current description.

- 🟢 Clear and useful.
- 🟠 Useful, but the description could be substantially improved.
- 🔴 Confusing, overly prescriptive or structurally problematic.

## A. Memory and understanding your life

These are arguably Life's most valuable tools. Available to Ask Life and workers, as well as external MCP clients.

| Tool | What it does | Clarity |
|---|---|---|
| `search` | Search across conversations, messages, emails, notes and extracted memories. | 🟠 |
| `fetch` | Open a specific source, document, memory, conversation, attachment or help page. | 🟠 |
| `read_day` | Reconstruct a day, including conversations, commitments, appointments and activity. | 🟠 |
| `read_people_and_organizations` | Understand a person or company, relationship, communication style and ongoing matters. | 🟠 |
| `read_area_page_by_area_or_project` | Understand an area of your life or a project and its recent developments. | 🟠 |
| `read_chat_history` | Read historical conversations, including archived deleted messages. | 🟠 |
| `read_places_visited` | Find where you were, when, and associated conversations. | 🟢 |
| `read_observation` | Inspect a specific remembered fact, its evidence, attribution and corrections. | 🟢 |
| `read_payments` | Explore payments, merchants, categories and associated life events. | 🟠 |
| `read_open_todo_items` | Read your current to-do lists and their items. | 🟢 |
| `read_life_calendar_appointment` | Inspect an appointment Life added to your calendar and its source. | 🟠 |

**My biggest concern here is discoverability of the data itself.**

An agent sees `search`, but does it immediately understand that Life contains years of potentially searchable evidence, voice recordings, historical message versions, inferred relationships and cross-source context?

I don't think it does sufficiently.

Look at the actual `search` description:

> Find anything by its words or topic (a message about a flat, a talk about a trip) in his memory (episodes; observations, each saying who spoke when not him; units), recorded words, chats and mail (no newsletters, the newest 5 thread-days; the last 90 days by default) and Apple Notes versions holding all the words (any age); `from`/`to` bound every section; one cut at 12 says so. Returns cited passages with ids; `fetch` one for more. How he or someone is: `read_people_and_organizations` first.

That's a mouthful.

I'd prefer something like:

> Search the owner's personal history across messages, email, recorded conversations, notes and extracted memories. Returns ranked passages with source references. Open any result with `fetch`. Chat and email searches default to 90 days. Use `from` and `to` for historical research.

The technical details and limitations remain available in the tool's documentation and results.

## B. Matters, Attention and continuity

**This is where we should be absolutely world-class.**

| Tool | What it does | Clarity |
|---|---|---|
| `read_matters` | Discover ongoing, dormant or closed Matters, ordered by importance. | 🟢 |
| `read_matter` | Understand one Matter, its history, progress, people, agents and outstanding decisions. | 🟢 |
| `create_matter` | Record a new ongoing objective from an owner's request. | 🔴 |
| `replace_matter_work_notes` | Update the persistent working document for a Matter, including progress and ETA. | 🟠 |
| `read_registered_agents` | Discover agents, their assignments, status, models, waits and health. | 🟠 |
| `read_assignment` | Inspect one assignment, its status, Matter, notes and outstanding requests. | 🔴 |
| `read_agent_turn_context` | Retrieve the worker's current context, instructions, assignment and outstanding events. | 🟠 |
| `read_events_since_cursor` | Poll for new messages, calls, payments, arrivals and other events. | 🟠 |
| `set_assignment_wake_conditions` | Arrange for work to resume on matching events or at a chosen fallback deadline. | 🔴 |
| `finish_assignment` | Finish work, release execution resources and optionally deliver its result. | 🟠 |

Several issues here.

### `create_matter`

The description actually begins:

> Open one Matter per ask.

Why are we telling the agent that?

You might ask five things about the same ongoing insurance claim. They should probably belong to one Matter. The agent should understand what a Matter represents and decide when creating one adds value.

This is particularly relevant given the duplicate Matter observed in the demonstration.

### `set_assignment_wake_conditions`

This is one of Life's most powerful tools, and its description is **3,150 characters long**.

It explains regexes, channel names, filters, recordings, payments, geolocation, timing, quantities, event settling, standing watches, progress reporting and more.

Buried inside this is an extraordinary capability.

I'd introduce it approximately like this:

> Suspend this work and automatically resume when something relevant happens. You can wait for messages, emails, completed calls, recorded conversations, arrivals, payments, decisions or other assignments' results. Choose a fallback deadline in case the event never arrives. Life persists the wait across restarts.

Then give it excellent parameter descriptions, examples and reference documentation.

### Where is Attention?

There is no dedicated `read_attention` tool in the current inventory.

Attention operates through the existing Matter, event, assignment and wake machinery. That's perfectly reasonable architecturally.

But I would want the intelligence to easily understand:

- Why something was brought to its attention.
- What else is currently competing for the owner's attention.
- What has already been handled.
- What the owner is handling personally.
- What deserves interruption now.

Some of this information already exists across the tools. We should evaluate how easily the agent can assemble that picture before adding anything.

## C. Delegation and collaboration

This is where I see the biggest opportunity for simplification following the T3 migration.

| Tool | What it does | Clarity |
|---|---|---|
| `forward_owner_ask_to_agent` | Forward your original request to a registered agent or ask about existing work. | 🔴 |
| `read_forwarded_owner_ask` | Retrieve the owner's original words and associated screen context. | 🟠 |
| `read_assignment_origin_conversation` | Recover conversation context preceding a handed-off request. | 🟢 |
| `read_assignment_question` | Retrieve a question sent to a worker through Ask Life. | 🟠 |
| `answer_assignment_question` | Answer that question while continuing the underlying work. | 🟢 |
| `report_work_result` | Deliver a verified result to the original requester. | 🟠 |
| `read_work_result` | Retrieve results from assignments reporting to this worker. | 🟠 |
| `answer_follow_up` | Answer a new message immediately while continuing a longer task. | 🟢 |
| `change_registered_agent` | Start, stop, resume, rename, reassign or change an agent's model. | 🔴 |

Look at this list again.

We have **nine tools related to agent collaboration and control**, before counting T3's own delegation tools.

Some serve a legitimate purpose because registered agents have durable responsibilities and identity. Others appear to overlap with native T3 capabilities.

The distinction I'd establish is:

| Need | Responsible system |
|---|---|
| Ask another agent to research something | T3 |
| Run three investigations concurrently | T3 |
| Receive a helper's completed result | T3 |
| Continue a conversation with a helper | T3 |
| Follow a Matter over several months | Life |
| Resume when an email arrives | Life |
| Remember the owner's commitments | Life |
| Display ongoing work on the phone | Life using T3 events |

I'd challenge every single collaboration tool against this distinction.

The current `forward_owner_ask_to_agent` description alone is **1,012 characters**, explaining assignment IDs, event names, handoffs, reporting relationships, deduplication and requests-only mode.

That's exactly the kind of internal complexity we wanted to get out of the intelligence's way.

## D. Human interaction, decisions and approval

| Tool | What it does | Clarity |
|---|---|---|
| `submit_request_for_owner` | Ask you a question, request approval, propose a draft, request access or present a decision. | 🔴 |
| `read_pending_owner_requests` | See decisions and requests currently awaiting your attention. | 🟠 |
| `answer_request_for_owner` | Record your explicit answer to a request and execute the authorized action. | 🟠 |
| `read_contested_request` | Inspect competing draft requests targeting the same conversation. | 🔴 |
| `ask_life` | Send a message to Ask Life, steer ongoing work, stop it or react. | 🟠 |
| `read_life_conversation` | Read the conversation with Life, including previous answers and cards. | 🟢 |

### `submit_request_for_owner` is the worst offender

This should be one of the most exciting tools an agent encounters.

It gives the agent a native interface to a human who can answer, approve, authenticate, supply documents, make decisions and authorize actions.

The worker's current description is **4,476 characters**.

It contains instructions like:

> First check you can't do it yourself.

> Checked first: read everything your tools reach that bears on it.

> Never a reminder of something [...] knows, a fact to confirm, or something already past.

Then it proceeds through formatting constraints, deadlines, labels, card conflicts, merging, withdrawals, recommendations and escalation mechanics.

There are legitimate guarantees in there. But a lot of this is prescribing judgment.

I'd prefer:

> Send the owner an interactive card when their input, decision, access or approval would help move work forward. Cards can contain questions, selectable options, message drafts, payment details, sign-in requests and supporting evidence. The owner can respond immediately or later. Their answer automatically resumes the relevant work. External actions require explicit approval of the exact proposal.

Then expose the available components properly.

**Just this tool and the wake tool account for approximately 61% of all worker-specific tool description text**, with all optional tools enabled.

That's striking.

## E. Memory corrections and preferences

| Tool | What it does | Clarity |
|---|---|---|
| `correct_memory` | Correct facts, speakers, identities, names and the state or ownership of Matters. | 🔴 |
| `delete_from_memory` | Preview and confirm deletion of specified memories or source material. | 🟢 |
| `save_owner_words_to_memory` | Preserve something you explicitly asked Life to remember. | 🟢 |
| `change_directory_entry` | Manage people, organizations, projects, areas, goals and identity records. | 🟠 |
| `read_instructions` | Read active standing instructions and optionally their history. | 🟢 |
| `apply_owner_instruction` | Add, amend, replace or end an instruction, preference or alert. | 🟠 |

### `correct_memory` deserves particular attention

This tool is currently responsible for all kinds of different operations, including:

- Correcting a factual observation.
- Correcting a speaker's identity.
- Merging two people.
- Closing a Matter.
- Dropping a Matter.
- Reopening a Matter.
- Putting a Matter on hold.
- Recording that you're taking over responsibility.

Remember what happened in the demonstration?

**“I'm handling it” resulted in the Matter being dropped.**

The correct operation already exists. It's a `matter-holder` correction with `holder: "owner"`.

But the most explicit explanation of that distinction is buried in the extended help page of a tool called `correct_memory`.

I can't establish that the wording caused the failure. I can absolutely see how it contributes to the problem.

The agent should clearly understand the distinction between changing who is responsible for a Matter and declaring that the Matter is finished.

## F. Messaging and external communication

Most of these are connector tools intended for the owner-facing app.

| Tool | What it does | Clarity |
|---|---|---|
| `read_chat_list` | List messaging conversations across connected platforms. | 🟢 |
| `read_messaging_chat_page` | Open a conversation or combine messages across a person's chats. | 🟢 |
| `search_chat_messages` | Search messaging conversations by text. | 🟢 |
| `read_message_versions` | Read previous versions of an edited message. | 🟢 |
| `read_voice_note_transcript` | Read a voice message transcript with timestamps. | 🟢 |
| `adapt_message_to_chat_language` | Adapt wording to the language and style of a conversation. | 🟢 |
| `change_local_chat_state` | Manage pinned, muted, archived and hidden conversations in Life. | 🟢 |
| `act_in_chat` | Apply an authorized chat action such as unsending or marking read. | 🟠 |
| `reconnect_messaging_network` | Reconnect a messaging account or bridge. | 🟢 |

These are generally much clearer.

But there is an interesting discrepancy. The embedded worker has `read_chat_history`, while edited-message versions and dedicated messaging search are owner-token tools.

I'd investigate whether any of these distinctions unnecessarily limit the intelligence's ability to understand conversations, while respecting the actual privacy boundary.

## G. To-dos and calendar actions

| Tool | What it does | Clarity |
|---|---|---|
| `change_todo_item` | Add, edit, complete, restore or remove to-dos in Apple Reminders or Google Tasks. | 🟠 |
| `remove_or_restore_life_appointment` | Remove or restore an appointment previously created by Life. | 🟢 |

Interesting here too. A new calendar event can be proposed through a request card. There isn't a dedicated general-purpose calendar creation tool.

The capability exists, but an agent needs to discover that the card system supports it.

## H. External research and authenticated websites

These are additional worker capabilities, conditional on their integrations being available.

| Tool | What it does | Clarity |
|---|---|---|
| `find_apify_actors` | Discover available web scraping services and their prices. | 🟢 |
| `read_apify_run` | Retrieve progress, spending and results from an approved scraping run. | 🟢 |
| `read_signed_in_site` | Read a website you authenticated for the agent and download authorized files. | 🟠 |

These make sense as specialized capabilities Life can provide alongside the ordinary native T3 environment.

## I. Settings, health, diagnostics and administration

| Tool | What it does | Clarity |
|---|---|---|
| `read_life_status` | Check system health, data freshness and processing status. | 🟢 |
| `read_processing_runs` | Inspect background processing runs and errors. | 🟢 |
| `read_memory_changes` | Explore what Life has learned, corrected or updated. | 🟢 |
| `read_action_log` | Determine what Life did and what authorization justified it. | 🟢 |
| `read_integrations` | Discover available integrations and their setup status. | 🟢 |
| `read_system_resource_samples` | Inspect CPU, memory, battery and system performance. | 🟢 |
| `read_model_spending` | Examine model usage and estimated costs. | 🟢 |
| `read_settings` | Inspect settings, values, defaults and available options. | 🟢 |
| `change_setting` | Change authorized Life settings. | 🟠 |
| `read_design_catalog` | Discover available appearance settings. | 🟢 |
| `change_design` | Change or reset appearance settings. | 🟢 |
| `open_mac_setup_step` | Open a specific setup or permission step on the Mac. | 🟠 |
| `mint_pairing_code` | Generate a code for pairing another app. | 🟢 |
| `revoke_paired_app` | Revoke access to a paired app. | 🟢 |

---

# 3. What can an agent render for you?

This is another important part of the picture. Life exposes capabilities beyond MCP tools through its response format.

Ask Life currently supports ten structured UI components.

| Component | Capability |
|---|---|
| `document` | Display evidence from an original document. |
| `items` | Display live Matters, steps and requests. |
| `phrase` | Display something you can say in another language. |
| `pictures` | Display photographs. |
| `place` | Display a destination that opens in Maps. |
| `question` | Offer selectable replies. |
| `settings` | Present interactive settings. |
| `table` | Display structured comparisons and figures. |
| `timeline` | Display chronological events. |
| `which_person` | Resolve ambiguous identities. |

The main prompt explicitly mentions these capabilities and points to `fetch("ask/answer_blocks")` for the detailed specifications.

**I actually think this implementation is quite good.** This is much closer to how I would design the entire environment.

Tell the agent what it can do. Make the complete specification available when it needs it.

Source: [Answer blocks](../../apps/server/src/wire/answer-blocks.ts#L51).

---

# 4. What I would change through the Unhobble lens

I'd concentrate on five things, in this order.

### P0. Make Life's capabilities immediately obvious

Every agent should understand from the beginning:

- What information Life possesses.
- How to investigate historical and current information.
- What a Matter represents.
- How to follow something over time.
- How to interact with you.
- What it can present on your phone.
- What requires your authorization.
- How to acquire additional capabilities.

Short, always-on context. No prescribed investigation sequence.

### P1. Radically simplify tool descriptions

Every tool description should primarily answer three questions.

1. What can I accomplish with this?
2. When is it useful?
3. What important consequences and limitations should I know?

Parameter definitions belong in schemas. Complex examples and uncommon capabilities belong in discoverable documentation. Enforcement belongs in code.

### P2. Eliminate unnecessary coordination machinery

Evaluate the nine collaboration tools individually against native T3.

Keep the functionality that adds durable Life responsibilities. Delete redundant orchestration wherever T3 already handles it.

### P3. Make human interaction a first-class capability

The agent should discover `submit_request_for_owner` as easily as it discovers `request_user_input` in T3.

It should immediately understand the breadth of things it can request from you, without reading a miniature constitution.

### P4. Expose relevant state more naturally

An intelligent agent should know what is happening around it. The current context should make it easy to understand existing Matters, related work, pending decisions, previous commitments and recent developments.

Avoid making the agent reconstruct its entire environment through a chain of administrative tool calls.

---

## My overall assessment

I wouldn't optimize for having fewer tools just for the sake of it. A capable model can handle a substantial tool catalog.

**I'd optimize for the intelligence understanding its environment immediately and being able to accomplish its goal with as little friction as possible.**

The irony is that our most differentiated capabilities currently have some of our worst descriptions. Waking on real-world events, maintaining continuity, collaborating across agents and interacting with you are precisely the things that should feel effortless.

We have already built most of the superpowers. We need to make them substantially easier to use.

---

**Verification:** I compared all 53 live connector descriptions against the source definitions, extracted the role-specific tool catalog, and ran 29 existing tool and permission tests. All passed. This was a read-only audit. No production changes were made.

[Full verbatim tool catalog](catalog.md) · [Connector registry](../../apps/server/src/host/http/mcp.ts#L40) · [Registered agent tools](../../apps/server/src/agent-service/registered-agent-tools/agent-tool-mcp.ts)
