# T3 turns' cache reads counted once (the owner's yes of 18 Dec 2026, "Rewrite them")

- Agent service store: step 14 `t3-cache-counted-once` runs at the helper's start with a dated backup, in one
  transaction. On ended T3 Codex turns (a `session` on `codex` whose link is `t3-thread:`) that ended before #3538 was
  merged (2026-12-18T16:40:15Z) and whose `tokens_in` still holds its cache reads (`tokens_cached > 0`,
  `tokens_in >= tokens_cached`), it sets `tokens_in` to `tokens_in - tokens_cached`, as every turn since holds it.
  Spending prices a turn's input as `tokens_in + tokens_cached`, so those turns were priced with their cache reads twice.
- Not touched: Life's own Codex driver's turns before T3 (their input never held its cache reads), Pi's T3 turns (its
  settlement subtracted them before the fix), Claude's T3 turns (they ran only after it), turns after the fix, open
  turns and turns with no cache reads.
- On his store (a `.backup` copy, rehearsed): one row, his first live T3 ask (162,028 in, 138,844 cached → 23,184 in),
  from about $1.36 to about $0.25 at list price. No other row changed.
- Derived spending: the night writes a closed day's spending once (`state/spending/<day>.json`); no day file exists yet
  for 18 Dec, so it is written right if this step runs first. Spending reads (`readModelSpending`, the in-turn and
  per-matter caps) price turns at read and read right at once. `memory/` holds no spend.
