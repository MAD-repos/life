internal enum ClientNamingMigrationFixtures {
    internal static let legacyRead: String = """
        {
          "version": "v-pre",
          "opening": {
            "greeting": "Good morning",
            "parts": [{"part": "now", "refs": ["dec_open1", "dec_opening_only"], "says": "Waiting on you"}],
            "asks": [
              {
                "kind": "ask",
                "ref": "dec_opening_only",
                "state": "needs_you",
                "isOpen": true,
                "decision": {
                  "ref": "dec_opening_only",
                  "cardVersion": "cv0",
                  "pushId": "0000111122223333",
                  "group": "agent question",
                  "title": "Opening ask",
                  "question": "Check the label ‘desk’?",
                  "asker": "desk",
                  "options": [],
                  "clips": [],
                  "likelyPeople": [],
                  "links": [],
                  "lifeLinks": [{"ref": "dec_open_link", "kind": "decision"}]
                }
              }
            ]
          },
          "items": [
            {
              "kind": "ask",
              "ref": "dec_open1",
              "state": "needs_you",
              "isOpen": true,
              "decision": {
                "ref": "dec_open1",
                "cardVersion": "cv1",
                "pushId": "0123456789abcdef",
                "group": "agent question",
                "title": "Reply to Maya",
                "question": "Send this?",
                "asker": "desk",
                "draft": {"to": "Maya", "text": "Keep ‘desk’ in this draft."},
                "options": [{"id": "send", "label": "Send", "outgoing": true}],
                "clips": [],
                "likelyPeople": [],
                "links": [],
                "lifeLinks": [
                  {"ref": "dec_prev", "kind": "decision"},
                  {"ref": "ep_1", "kind": "episode"}
                ],
                "confirm": [
                  {
                    "ref": "dec_confirm1",
                    "cardVersion": "cv_c",
                    "group": "guessed person",
                    "title": "Is this Maya?",
                    "question": "Confirm Maya?",
                    "asker": "desk",
                    "options": [],
                    "clips": [],
                    "likelyPeople": [],
                    "links": [],
                    "lifeLinks": [{"ref": "dec_nested", "kind": "decision"}]
                  }
                ]
              }
            },
            {
              "kind": "ask",
              "ref": "dec_closed1",
              "state": "settled",
              "isOpen": false,
              "decision": {
                "ref": "dec_closed1",
                "cardVersion": "cv2",
                "group": "agent question",
                "title": "Closed card",
                "question": "Done?",
                "asker": "desk",
                "options": [],
                "clips": [],
                "likelyPeople": [],
                "links": [],
                "answer": {"options": ["yes"], "note": "Keep the word ‘desk’"}
              }
            },
            {
              "kind": "entry",
              "id": 7,
              "at": "2026-12-11T10:00:00Z",
              "words": "Remember the word ‘desk’",
              "answer": "Noted.",
              "handed": [],
              "reactions": [],
              "refs": []
            }
          ]
        }
        """
    internal static let legacyChatList: String = """
        {
          "version": "c-pre",
          "earlier": null,
          "unreadChats": 1,
          "archivedCount": 0,
          "networkReach": [
            {"source": "whatsapp", "label": "WhatsApp", "unread": 1, "state": "ok", "reads": true, "why": "Connected before cutover", "signals": {"readReceipts": false, "typing": false}, "takes": {"readReceipts": true, "typing": true}},
            {"source": "imessage", "label": "iMessage", "unread": 0, "state": "ready", "signals": {"readReceipts": false, "typing": false}, "takes": {"readReceipts": true, "typing": true}},
            {"source": "telegram", "label": "Telegram", "unread": 0, "state": "connecting", "signals": {"readReceipts": false, "typing": false}, "takes": {"readReceipts": true, "typing": true}},
            {"source": "signal", "label": "Signal", "unread": 0, "state": "signed_out", "signals": {"readReceipts": false, "typing": false}, "takes": {"readReceipts": true, "typing": true}}
          ],
          "chats": [
            {
              "ref": "chat:whatsapp|33600000001@s.whatsapp.net",
              "source": "whatsapp",
              "name": "Maya",
              "isGroup": false,
              "members": 2,
              "unread": 1,
              "unreadFrom": "network",
              "marks": {"archived": false, "markedUnread": false},
              "network": {},
              "last": {
                "id": "msg:whatsapp|whatsapp:33600000001@s.whatsapp.net/1",
                "at": "2026-12-11T11:00:00.000Z",
                "fromMe": false,
                "senderName": "Maya",
                "kind": "text",
                "preview": "Private rent code 8821",
                "deleted": false
              }
            }
          ]
        }
        """
    internal static let legacySettings: String = """
        {
          "version": "s-pre",
          "sections": [{"id": "agents", "title": "Agents"}, {"id": "app", "title": "App"}],
          "settings": [
            {"key": "desk", "label": "Run agents", "section": "agents", "control": {"kind": "switch"}, "default": false, "value": true, "isChanged": true, "rules": []},
            {"key": "desk.defaultRuntime", "label": "Runtime", "section": "agents", "control": {"kind": "text"}, "default": "claude", "value": "codex", "isChanged": true, "rules": []},
            {"key": "desk.claudeLogin", "label": "Login", "section": "agents", "control": {"kind": "text"}, "default": null, "value": "ok", "isChanged": true, "rules": []},
            {"key": "phone.appearance", "label": "Appearance", "section": "app", "control": {"kind": "text"}, "default": "auto", "value": "dark", "isChanged": true, "rules": []},
            {"key": "memory.deskNote", "label": "Unrelated", "section": "app", "control": {"kind": "text"}, "default": null, "value": "desk", "isChanged": true, "rules": []}
          ]
        }
        """
}
