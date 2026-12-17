import AppKit
import SwiftUI

/// A Copy chip: puts `text` on the pasteboard, then reads "Copied" for `Brand.Motion.copiedFor` before "Copy" again.
internal struct CopyChip: View {
    internal let text: String
    @State private var copied: Bool = false

    internal var body: some View {
        Chip(words: copied ? "Copied" : "Copy") { copy() }
    }

    private func copy() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        copied = true
        Task {
            do { try await Task.sleep(for: Brand.Motion.copiedFor) } catch { return }
            copied = false
        }
    }
}
