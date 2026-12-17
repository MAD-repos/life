# Chat filters

`chat-marks.json` (state, not memory) loses the optional `archiveKinds` and gains the optional `filters` (his chat filters, in
his words; absent: the default). His live file held no `archiveKinds` on 17 Dec 2026, so there is no conversion. A chat's
`archived` stays `true` or `false` (`false`: he unarchived it, which beats every filter).
A new rebuildable file, `chat-filter-readings.json`, holds what a model made of each chat. `owner-changes.jsonl` lines may carry
`from: "filter"`.
