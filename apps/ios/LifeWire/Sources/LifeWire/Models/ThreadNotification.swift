import Foundation

/// A spoken/thread notification rewritten locally on the phone from an authenticated
/// `read_life_conversation(pushId:)` response. Zero owner text ever leaves through APNs or the push relay.
public struct ThreadNotification: Sendable, Equatable {
    /// The APNs category every thread push carries (`ALERTS`, `apps/push-relay/apns-request.ts`).
    public static let category = "life.thread"
    /// Where the service extension stores the matched `thread_entry.id` for immediate reveal on tap.
    public static let entryIdKey = "threadEntryId"

    public let entryId: Int
    public let title: String
    public let body: String

    private static let previewLimit = 180
    private static let askSnippetLimit = 110

    /// Builds a private local preview for `kind` (`thread.heard`, `thread.answered`, `thread.failed`)
    /// from the authenticated `ThreadRead` returned for `pushId`. Returns `nil` when no matching entry exists.
    public static func of(kind: String?, read: ThreadRead) -> Self? {
        let entry: ThreadWireEntry? =
            if let matchedId = read.matchedEntryId {
                read.entries.first { $0.id == matchedId }
            } else {
                read.entries.first { $0.follows == nil } ?? read.entries.first
            }
        guard let entry else { return nil }

        // If an answer or error is already present when a receipt notification is fetched, show the truthful state.
        if let answer = entry.answer, !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let clean = plainPreview(of: answer)
            let body =
                clean.isEmpty
                ? handedSummary(of: entry) ?? "Tap to read the answer."
                : clipped(clean, to: previewLimit)
            return Self(entryId: entry.id, title: "Life", body: body)
        }
        if let error = entry.error, !error.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return Self(
                entryId: entry.id,
                title: "Life couldn't do what you asked",
                body: clipped(error, to: previewLimit))
        }
        if kind == "thread.failed" {
            return Self(
                entryId: entry.id,
                title: "Life couldn't do what you asked",
                body: "Tap to see why.")
        }
        if let progress = entry.progress {
            let line = "\(progress.verb) \(progress.what)"
            return Self(entryId: entry.id, title: "Life heard you", body: clipped(line, to: previewLimit))
        }
        if let words = entry.words?.trimmingCharacters(in: .whitespacesAndNewlines), !words.isEmpty {
            return Self(
                entryId: entry.id,
                title: "Life heard you",
                body: "“\(clipped(words, to: askSnippetLimit))”")
        }
        return Self(entryId: entry.id, title: "Life heard you", body: "On it.")
    }

    /// Strips fenced `life:*` blocks and lightweight Markdown markers for crisp lock-screen display.
    static func plainPreview(of markdown: String) -> String {
        var lines: [String] = []
        var inFence = false
        for raw in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                inFence.toggle()
                continue
            }
            if inFence || trimmed.isEmpty { continue }
            var text = trimmed
            // Convert `[label](url)` -> `label`
            while let openBracket = text.firstIndex(of: "["),
                let closeBracket = text[openBracket...].firstIndex(of: "]"),
                text.index(after: closeBracket) < text.endIndex,
                text[text.index(after: closeBracket)] == "(",
                let closeParen = text[text.index(after: closeBracket)...].firstIndex(of: ")")
            {
                let label = String(text[text.index(after: openBracket)..<closeBracket])
                text.replaceSubrange(openBracket...closeParen, with: label)
            }
            text =
                text
                .replacingOccurrences(of: "**", with: "")
                .replacingOccurrences(of: "__", with: "")
                .replacingOccurrences(of: "`", with: "")
            while text.hasPrefix("#") || text.hasPrefix(">") || text.hasPrefix("- ") || text.hasPrefix("* ") {
                if text.hasPrefix("- ") || text.hasPrefix("* ") {
                    text.removeFirst(2)
                } else {
                    text.removeFirst()
                }
                text = text.trimmingCharacters(in: .whitespaces)
            }
            if !text.isEmpty { lines.append(text) }
        }
        return lines.joined(separator: " ")
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
    }

    private static func handedSummary(of entry: ThreadWireEntry) -> String? {
        guard let work = entry.handed.first else { return nil }
        if work.running == true { return work.title }
        if let status = work.matterStatus, !status.isEmpty {
            return "\(work.title) (\(status.replacingOccurrences(of: "_", with: " ")))"
        }
        return work.title
    }

    private static func clipped(_ text: String, to limit: Int) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > limit else { return trimmed }
        return String(trimmed.prefix(max(1, limit - 1))).trimmingCharacters(in: .whitespacesAndNewlines) + "…"
    }
}
