import { chatFileTokenOf } from "../../core/chat-file-token";
import type { RecentMessage, StoredDraft } from "../../memory/asks/draft";

/** A decision read mints tokens for archived chat files; the asked line and approved draft remain untouched. */
export function withRequestChatFiles<C extends object>(
  requestForOwner: C & { draft?: StoredDraft | null },
  token = chatFileTokenOf
): C & { draft?: StoredDraft | null } {
  const { draft } = requestForOwner;
  if (!(draft?.channel && draft.chat)) {
    return requestForOwner;
  }
  const source = draft.channel;
  const { chat } = draft;
  const fileOf = (file: RecentMessage["file"], id?: string) =>
    file && id
      ? { ...file, token: token({ c: chat, i: id, p: { file: 0 }, s: source }) }
      : file;
  return {
    ...requestForOwner,
    draft: {
      ...draft,
      ...(draft.recent
        ? {
            recent: draft.recent.map((m) => ({
              ...m,
              file: fileOf(m.file, m.id),
            })),
          }
        : {}),
      ...(draft.quoted
        ? {
            quoted: {
              ...draft.quoted,
              file: fileOf(draft.quoted.file, draft.onMessage),
            },
          }
        : {}),
    },
  };
}
