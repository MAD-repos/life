-- What a Life.app swap waits on (tools/build-and-swap.sh; test: scripts/release/swap-wait.test.ts): turns really running
-- (begun, not ended, of an active agent). His Ask Life ask (cause main_ask) counts however long it works (his word of
-- 17 Dec 2026: no arbitrary cutoff); another turn within the hour, an older open one being parked or a killed run's leftover.
select count(*) from turn t join agent a on a.id = t.agent_id
  where t.ended_at is null and t.begun_at is not null and a.status = 'active'
    and (t.cause = 'main_ask' or t.started_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour'));
