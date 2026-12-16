# Chat archive kinds

`chat-marks.json` (state, not memory) gains an optional `archiveKinds` (the kinds of chat archived in Life automatically,
`business` alone for now), and a chat's `archived` widens from `true` to `true` or `false` (`false`: he unarchived it,
which beats a kind). Both are additive: a file written before reads as it did (no field: no kind; `true` as before), so
there is no conversion. Its one writer, `changeLocalChatState`, writes them.
