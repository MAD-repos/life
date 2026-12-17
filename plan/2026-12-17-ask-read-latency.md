# Ask Life read latency [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/trace-ask-life-latency

The phone should get accurate matter rows even when the voice service's naming queue stalls. Keep full inbox and people reads complete. Preserve status, deletion, payment withholding, action targets and freshness across concurrent writes. No change to public types, permissions, model choices or stored data.

## Milestones

- [x] Measure slow requests and prototype focused improvements
- [x] Review dependencies and narrow the prototype
- [x] Verify correctness and compare the same synthetic workloads
- [x] Prepare standalone proof for review and landing

## Scope

1. Measure the two reads independently. Some delays coincide with a naming timeout. No trace proves which operation stalled every call or why the client disconnected.
2. Keep the CPU fixes that avoid copying growing arrays and repeating name and closing-step lookups. Keep a single rule for closing a matter. Drop the prototype SQLite unit mirror path and unrelated storage changes to avoid adding a second index reader.
3. Give only matter rows an inbox view that skips speaker naming and irrelevant identity lookups. Verify full vs reduced output, including counts, quiet and parked items and changed records. Reuse the same matter book only if equivalent. Separate caches. No reuse of an in-progress full inbox that could hold up matter rows.
4. Coalesce equivalent overlapping builds without weakening freshness. Keep the existing locked refresh and post-lock invalidation. Do not retain a pre-wait snapshot under a newer key. Test rejection, change during a slow voice read, and recovery. No fallback to stale responses or suppressing voice requests on the full inbox.
5. Check with focused synthetic regression, types and gates. Benchmark the revised path against baseline, distinguishing measured wins from live phone performance. No live asks, release changes or replay of owner actions.

Review found that a refresh observed only by one view could leave the other stale. Replace both inbox caches when the lock changes or the five second refresh falls due. Force a new shared base and invalidate row reuse across that boundary. In-flight work keeps only its old cache. Keep the existing indexed matter book reader. Await the naming queue before snapshotting full reads so a late result cannot adopt a newer stamp. Verify both polling orders, overlap and rejection recovery.

The final synthetic run used 4,000 unit files, 17,000 observations, 120 matters and a loopback naming service. With a three-second delay and concurrent cold reads, the first matter result went from 4,652 ms to 670 ms and the full inbox from 4,624 ms to 3,247 ms. With prompt voice responses the cold inbox went from 1,254 ms to 728 ms. The next matter read took 35 ms against a 37 ms baseline. Single-machine measurements vary with load. No live speed claim. Focused checks covered the two view orders across a lock, a late build, both rejection paths and payment withholding. Review and delivery tracked in the coordinating thread.
