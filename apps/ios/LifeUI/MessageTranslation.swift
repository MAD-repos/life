import LifeWire
import Foundation
import SwiftUI
import Translation

/// A message translated by the owner's language rule, shared by chat pages and cards.
public struct MessageTranslation: View {
    public let text: String
    public let languages: [String]?
    public let translateInto: String?
    private let sharedVisibility: Binding<MessageTranslationVisibility>?
    @Environment(\.messageTranslationOwner) private var owner
    @State private var translated: String?
    // periphery:ignore - read through `$`, which Periphery misses on `@State`
    @State private var localVisibility = MessageTranslationVisibility.automatic
    @State private var isMissing = false
    @State private var download: TranslationSession.Configuration?

    public init(
        text: String, languages: [String]? = nil, translateInto: String? = nil,
        visibility: Binding<MessageTranslationVisibility>? = nil
    ) {
        (self.text, self.languages, self.translateInto, self.sharedVisibility) = (
            text, languages, translateInto, visibility
        )
    }

    private var visibility: Binding<MessageTranslationVisibility> { sharedVisibility ?? $localVisibility }
    private var isShown: Bool { visibility.wrappedValue.isShown(automatically: shouldTranslate) }
    private var source: String? { ChatLanguage.detect(text) }
    private var target: String? { translateInto ?? owner?.translateInto }
    private var shouldTranslate: Bool {
        target != nil && ChatLanguage.isTranslated(source, owner: languages ?? owner?.languages)
    }
    private var key: String { [text, source ?? "", target ?? "", String(shouldTranslate)].joined(separator: "|") }
    /// Its translation, translated now or earlier in this run (`TranslatedWords`).
    private var shownTranslation: String? { translated ?? TranslatedWords.words(for: key) }

    public var body: some View {
        Group {
            if shouldTranslate, let source, let target {
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                    if isShown, shownTranslation == nil {
                        if isMissing {
                            Button("Download") {
                                download = .init(source: .init(identifier: source), target: .init(identifier: target))
                            }.font(.line)
                        } else {
                            // The room of its words while it translates: the translation lands about where they end,
                            // never a line growing into a paragraph under his finger.
                            Text(text).font(.line).hidden().accessibilityHidden(true)
                                .overlay(alignment: .topLeading) {
                                    ShimmerText(text: Text(GlanceCopy.translating)).font(.meta)
                                }
                        }
                    }
                    Button {
                        visibility.wrappedValue.toggle(automatically: shouldTranslate)
                    } label: {
                        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                            if isShown, let translated = shownTranslation {
                                Text(translated).font(.line).textSelection(.enabled)
                            }
                            Text(
                                isShown
                                    ? "Translated from \(Locale.current.localizedString(forLanguageCode: source) ?? source) · Show original"
                                    : "Original · Show translation"
                            ).font(.meta)
                        }
                    }.buttonStyle(.plain)
                }.foregroundStyle(Palette.muted)
            }
        }
        .task(id: key) { await translate() }
        .downloadsTranslation(download) {
            download = nil; await translate()
        }
    }

    private func translate() async {
        isMissing = false
        guard shouldTranslate, let source, let target else {
            translated = nil
            return
        }
        if let kept = TranslatedWords.words(for: key) {
            translated = kept
            return
        }
        translated = nil
        do {
            let value = try await OnDeviceTranslation.translate(
                text, from: .init(identifier: source), to: .init(identifier: target))
            // Kept even when a fling cancelled the row: coming back shows it at once, never the placeholder again.
            TranslatedWords.keep(value, for: key)
            guard !Task.isCancelled else { return }
            translated = value
        } catch {
            guard !Task.isCancelled else { return }
            isMissing = true
        }
    }
}

extension EnvironmentValues {
    @Entry public var messageTranslationOwner: ChatList.Owner?
}

/// Each message's translation, kept in memory for the app's run: a row scrolled back into view shows its translation
/// at once, never translating again (or growing again). Bounded; the system empties it under memory pressure.
@MainActor private enum TranslatedWords {
    private static let cache: NSCache<NSString, NSString> = {
        let cache = NSCache<NSString, NSString>()
        cache.countLimit = 2000
        return cache
    }()

    static func words(for key: String) -> String? { cache.object(forKey: key as NSString) as String? }

    static func keep(_ words: String, for key: String) { cache.setObject(words as NSString, forKey: key as NSString) }
}
