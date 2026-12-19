# Siri asks data changes

Siri's asks go to the main session as his (the owner's ruling of 19 Dec 2026); the `siri` role is retired.

- `agent-service.sqlite`, store step 19 `retire-siri`: the `siri` agent ends (`outcome` `siri role retired`), with its open assignments and session; `role_runtime_seen` forgets `siri`. Thread entries Siri handed over (screen tab `siri`) stay as they are and now read as his asks.
- `settings.json`: the T3 selection converter (`convertAgentSelectionSettings`) drops a `roleRuntimes.siri`, which no setting holds any more.
- Matter log: agents' `end_matter_steps` writes `step_ended` by `code`, citing raw refs; no new kind or field.

Delete the store step once run on his installation.
