# #3540 data changes (Claude on the embedded T3)

- Agent service store: step 13 `native-session` adds the `native_session` table (a runtime's own session id → the T3
  thread). It runs at the helper's start with a dated backup, adds the table and keeps every row. No backfill: acts
  recorded before it on the embedded T3 named a native id no row holds, and stay unmatched in the action log.
- Settings: `agentService.claudeLogin.email` is now optional and unread; it leaves the schema once his file drops it.
