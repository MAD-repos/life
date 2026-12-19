# T3 choice data changes

Agents run on a T3 selection (`{instanceId, model, options?}`), never a runtime name of Life's (the owner's word of 19 Dec 2026: hard one-time migrations, no compatibility aliases).

- `agent-service.sqlite`, store step 16 `selections-from-runtimes`: `agent.effort` becomes `agent.options` and `move.from_effort` becomes `move.from_options` (T3's option for that instance: `effort` on Claude, `reasoningEffort` on Codex, `thinking` on pi). Every runtime column maps `claude` to `claudeAgent` (`codex`, `pi` unchanged). `runtime_block` and `role_runtime_seen` are emptied; `runtime_fallback` is dropped (an agent left on pi by it stays there, his to move).
- `settings.json`: `agentService.defaultRuntime`, `roleRuntimes` and `runtimes` become `defaultSelection` and `roleSelections` through `convertAgentSelectionSettings` (`host/settings/convert-agent-selection.ts`), once, before any process reads the settings, beside a dated copy. A runtime with no model set is dropped: he picks again.
- `agent-service/agent-choices.json` is new and derived: T3's catalog as his choices, rewritten by `refreshAgentChoices`.

Delete the converter, the store step and `agent-service-reads/retired-runtimes.ts` once run on his installation.
