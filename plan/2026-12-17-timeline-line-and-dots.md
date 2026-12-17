# The timeline block as a line with dots [IMPLEMENTING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/rework-chat-timeline-block
PRs: #3452, follows #3299

## Goal

The owner, on #3299: "it doesn't look like a timeline at all... should be a line with dots, and agents can configure
between each segment, normal dashed, etc ... dot color: default, failure, waiting, success etc."

Success: a `timeline` answer block draws one vertical line with a dot per event, its date on the dot's line, readable
in light and dark; the model says what each event came to and what each stretch is, from the evidence.

## The shape (catalog 4, the old one removed)

`items`, 2 to 20, each `when`, `title`, optional `detail` and `ref` as today, and:

- `state`, what the event came to: `success` (it worked), `failure` (it went wrong), `waiting` (not settled yet),
  `cancelled` (planned, then called off). Left out: an event with no outcome to tell, the default dot. `done` goes.
  `cancelled` stays: without it, a planned event that never took place reads as one that did.
- `stretch`, what lies between the event before it in time and this one: `expected` (this one has not happened yet),
  `unclear` (Life does not know what happened in between). Left out: one led to the next.

Decisions:

- The stretch belongs to the later event, so it survives the phone's sort by `when` and a list needs no second array to
  keep in step. On the earliest event it means nothing and is not drawn; refusing the whole block would cost the answer.
- Meaning, never looks: the guide says nothing of dashes or colours. The model picks both; code never infers `expected`
  from a date. Code checks the enums and refuses anything else.
- A phone on catalog 3 drops the block (`since: 4`). No compatibility path: pre-release. An old stored answer's `done`
  reads as no state on the phone.
- No prompt file changes, so no prompt version bump. The guide reaches the model through the answer blocks tool
  (`agent-tool-mcp.ts`), not the main session's brief, which names the kinds only: the two stages' rendered prompts are
  the same as before, and their receipts are re-run because they digest `answer-blocks.ts`.

## The drawing (`TimelineBlock`)

- The rail is the leading edge: a dot, then the words. No date column, so no gap and full width for titles.
- Each event: its date (and time) first, centred on the dot; then title, then detail. Today, Yesterday and Tomorrow by
  name; the year only when it is not this one. A day is named once: a later event that day shows its time alone.
- Dots: default `muted`, success `ok`, failure `flag`, all filled; waiting an open ring in `fg`; cancelled a small `faint` one,
  its title struck through. Shape tells open from settled without colour; with Differentiate Without Colour, success
  and failure carry a check and a cross.
- Segments run dot to dot, drawn from the dots' own positions, quieter than the dots: solid, dashed (`expected`),
  dotted (`unclear`).
- VoiceOver says the date, title, state, detail and stretch. Nothing moves on its own.

## Checks

- `answer-blocks` tests: each state and stretch passes, `done`, unknown values and unknown fields are refused, catalog 3
  drops the block. The main session's ref-dropping test keeps `state` and `stretch` on the row.
- The plan review's case: two events on one day with no times; the second dot sits on its title, with no empty line.
- Phone parse test: states and stretches read, the stretch stays with its event after the sort.
- TL1 on the simulator, and TL2 with failure, waiting, expected and unclear, in light and dark; a tapped ref still opens.
- Block case `B-block-timeline`, plus one whose evidence has a failed step and a planned one.

## Milestones

- [x] Server shape, guide and tests · T01
- [x] Phone parse, drawing and catalog samples · T02
- [x] TL1, TL2 and screenshots, light and dark · T03
- [ ] Review, landing and report · T04
