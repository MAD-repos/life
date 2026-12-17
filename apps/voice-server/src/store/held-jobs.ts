import { holdsTurn } from "@voice/db/schema";
import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";

// Whether a live conversation holds the job `job` names (a column or a bound id): the view's rule for one
// job, seeking the job's own turns by its key and stopping at the first one held. A correlated
// `exists (… conversation_jobs where job_id = …)` builds the whole view instead, reading every turn row
// of the archive from disk (hundreds of MB) on each call. Per turn, the live conversation started last
// at or before it answers in one seek; only a turn it doesn't hold walks the rest (an earlier one
// overlapping it, which the archive check reports), and only when some live conversation ends after it
// (a bound SQLite computes once): turns not grouped yet, after them all, never walk.
export const isJobHeldSql = (job: SQL): SQL => sql`exists (
  select 1 from turns held_t where held_t.job_id = ${job} and (
    (select held_l.capture_ended_at from conversations held_l
      where held_l.retired_at is null and held_l.capture_started_at <= held_t.start_at
      order by held_l.capture_started_at desc limit 1) > held_t.start_at
    or (held_t.start_at < (select max(held_e.capture_ended_at) from conversations held_e
        where held_e.retired_at is null)
      and exists (select 1 from conversations held_c
        where held_c.retired_at is null and ${holdsTurn("held_c", "held_t")}))))`;
