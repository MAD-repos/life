# T3 choice data changes

Agents run on a T3 selection (`{instanceId, model, options?}`), never a runtime name of Life's (the owner's word of 19 Dec 2026: hard one-time migrations, no compatibility aliases).

- `agent-service.sqlite`, store step 17 `selections-from-runtimes` (after Providers' 16): `agent.effort` becomes `agent.options` and `move.from_effort` becomes `move.from_options` (T3's option for that instance: `effort` on Claude, `reasoningEffort` on Codex, `thinking` on pi). Every runtime column maps `claude` to `claudeAgent` (`codex`, `pi` unchanged). `runtime_block` and `role_runtime_seen` are emptied; `runtime_fallback` is dropped (an agent left on pi by it stays there, his to move).
- `settings.json`: `agentService.defaultRuntime`, `roleRuntimes` and `runtimes` become `defaultSelection`, `roleSelections` and `instanceDefaults` (each runtime's model and effort, per T3 instance) through `convertAgentSelectionSettings` (`host/settings/convert-agent-selection.ts`), once, before any process reads the settings, beside a dated copy. Lossless: every explicit agent, role and default selection and every model and effort keeps its value. A value with no exact T3 equivalent (a runtime T3 has no instance for, or a default or role runtime with no model set) is left out and named in the converter's result and log; a start needing it refuses until he picks one.
- The main and Siri sessions' quick default (`low` effort when none is set) stays code, provider-blind: `low` on the model's reasoning option (T3's `role: "reasoning"`) when T3 offers it (`withReasoningOf`). Nothing stored.
- `agent-service/agent-choices.json` is new and derived: T3's catalog as his choices, rewritten by `refreshAgentChoices`.

Delete the converter (#3599), the store step and `agent-service-reads/retired-runtimes.ts` once run on his installation.
