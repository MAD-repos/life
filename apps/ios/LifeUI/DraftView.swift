import LifeWire
import SwiftUI
import Translation
import UIKit

/// One draft, drawn the same wherever it shows (plan 2026-12-18-unified-draft, decision 8): the exact message he
/// approves, as a strip of the chat it goes into (decision 82): a header, Life's note or check line, the draft's bubbles
/// (or a mail's sheet), dashed on a wash of the platform's colour until it goes, then solid, and one line under it: where
/// it goes ("Goes to Jonas on WhatsApp", right above the answer bar's Send) while it waits, else where its send stands.
/// Pure value inputs, so the notification extension draws it too. `context` decides only the header and the recent
/// strip: the card and the notification head it with the chat and its last messages; the chat page (the chat is right
/// there) and the matter page head it with one quiet line. Kit decides what each line is (`chatLines`, `textRuns`,
/// `DraftDelivery`, `DraftDestination`); the look alone is the network's (`ChatLook`).
public struct DraftView: View {
    /// Where the draft is drawn.
    public enum Context: String, Sendable, CaseIterable {
        case chat, card, matter, notification
    }

    /// Which part of the draft to draw: `all`; or, for iPhone Duo open landscape, the chat it goes into (`context`: the
    /// head and the last messages, the left pane) apart from what goes (`outgoing`: the draft and its line, the right
    /// pane), each in the same look (SHARED-RULES §9).
    public enum Section: Sendable {
        case all, context, outgoing
    }

    /// Who it goes to as its head draws them.
    public struct Recipient: Sendable, Equatable {
        public let name: String
        /// The network's name ("iMessage", never the app's).
        public let network: String
        /// Who Life holds the chat to be: their face; nil draws initials.
        public let party: Party?
        /// The network's own link to the chat.
        public let openUrl: URL?

        public init(name: String, network: String, party: Party? = nil, openUrl: URL? = nil) {
            (self.name, self.network, self.party, self.openUrl) = (name, network, party, openUrl)
        }
    }

    /// The card it is (its files open by it); empty for a draft of words alone.
    public let card: String
    public let draft: RequestForOwner.Draft
    public let recipient: Recipient
    public let context: Context
    /// Where the send stands: the outline goes once the app has it, and the line under the draft says each step.
    public var delivery: DraftDelivery
    /// Life's quiet note over the draft ("Replaces an older draft").
    public var note: String?
    /// He wrote its words himself: its one provenance is "Your own words", in the header or the note, never both.
    public var isHandEdited: Bool
    /// His Send is under way and nothing went yet: the line under it says "Sending…", never where it goes.
    public var isSending: Bool
    /// Life's check line, in its flag tone ("Guess: …"), under the draft.
    public var check: String?
    /// Someone wrote since: Life redrafts it, its words shimmer and the answer bar's Send waits.
    public var isRedrafting: Bool
    /// The answer bar's Edit (his hand edit): beside "Goes to …", or in the matter's header; nil draws none.
    public var edit: (() -> Void)?
    /// The image of each photo or video, or a loader of it; none draws each as its tile, waiting.
    public var thumbnails: DraftThumbnails?
    /// On the chat page, how many of its bubbles the page already shows as messages: those leave the draft.
    public var landed: Int
    /// On paper of its own (the notification); on a page it sits on the page with no box.
    public var isBoxed: Bool
    /// The chat's own scroll, for a notification that cannot scroll; none on a page, which scrolls once, whole.
    public var maxChatHeight: CGFloat?
    /// Opens the draft's chat page ("See full chat", the head): only the app hands it.
    public var openChat: (() -> Void)?
    /// The part drawn (`all` but on iPhone Duo's split card).
    public var section: Section = .all

    @Environment(\.calendar) private var calendar
    @Environment(\.draftFileOpening) private var opening
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var zoomScope = UUID()

    /// A draft from its parts: the chat page's (`ChatPage.DraftCard`) and any other.
    public init(
        card: String, draft: RequestForOwner.Draft, recipient: Recipient, context: Context,
        delivery: DraftDelivery = .notSent, note: String? = nil, isHandEdited: Bool = false, isSending: Bool = false,
        check: String? = nil, isRedrafting: Bool = false, edit: (() -> Void)? = nil, thumbnails: DraftThumbnails? = nil,
        landed: Int = 0, isBoxed: Bool = false,
        maxChatHeight: CGFloat? = nil, openChat: (() -> Void)? = nil, section: Section = .all, isGuessed: Bool = false
    ) {
        (self.card, self.draft, self.recipient, self.context) = (card, draft, recipient, context)
        self.isGuessed = isGuessed
        self.section = section
        (self.delivery, self.note, self.check, self.isRedrafting) = (delivery, note, check, isRedrafting)
        (self.isHandEdited, self.isSending) = (isHandEdited, isSending)
        (self.edit, self.thumbnails, self.landed, self.isBoxed) = (edit, thumbnails, landed, isBoxed)
        (self.maxChatHeight, self.openChat) = (maxChatHeight, openChat)
    }

    /// A card's draft, its head and note from the card; nil for a card with no draft.
    public init?(
        requestForOwner: RequestForOwner, context: Context, delivery: DraftDelivery = .notSent,
        isRedrafting: Bool = false, edit: (() -> Void)? = nil, thumbnails: DraftThumbnails? = nil,
        isBoxed: Bool = false, maxChatHeight: CGFloat? = nil, section: Section = .all,
        openChat: (() -> Void)? = nil
    ) {
        guard let draft = requestForOwner.draft else { return nil }
        self.init(
            card: requestForOwner.ref, draft: draft, recipient: .of(requestForOwner), context: context,
            delivery: delivery, note: DraftView.note(of: requestForOwner), isHandEdited: requestForOwner.isHandEdited,
            isRedrafting: isRedrafting || requestForOwner.wroteSince != nil, edit: edit, thumbnails: thumbnails,
            isBoxed: isBoxed, maxChatHeight: maxChatHeight, openChat: openChat, section: section,
            isGuessed: requestForOwner.isRecipientGuessed)
    }

    /// Words alone, for a draft-ready push read without its card: its bubbles, dashed, to whom (empty: unknown, so no
    /// head and no "Goes to" line), on which network.
    public init(words: [String], to: String, channel: String?, context: Context = .notification) {
        self.init(
            card: "", draft: RequestForOwner.Draft(to: to, channel: channel, words: words),
            recipient: Recipient(name: to, network: NetworkName.name(channel)), context: context)
    }

    /// The recipient is Life's guess: its head says so with a "~", its face is initials.
    private var isGuessed = false

    /// Life's note on a card's draft: the older draft it replaces (his own words are its provenance, `isHandEdited`).
    public static func note(of requestForOwner: RequestForOwner) -> String? {
        requestForOwner.replaces != nil ? PhoneCopy.replacesOlderDraft : nil
    }

    private var provenance: DraftProvenance { DraftProvenance(isHandEdited: isHandEdited, isRedrafting: isRedrafting) }
    /// The chat page and the matter page head the draft with its provenance; the card and the notification with its
    /// chat, so their note says it.
    private var shownNote: String? {
        context == .chat || context == .matter ? note : provenance.note ?? note
    }

    private var look: ChatLook { ChatLook.of(draft.channel) }
    private func isDrafted(bubble i: Int) -> Bool { delivery.isDrafted(bubble: i) }
    private var isDrafted: Bool { isDrafted(bubble: 0) }
    private var destination: DraftDestination {
        // The raw name: the destination puts the guess's "~ " on it once, for chat and mail alike.
        DraftDestination(
            draft: draft, name: recipient.name, network: draft.isMail ? nil : recipient.network, isGuessed: isGuessed)
    }
    private var shownName: String { DraftDestination.shownName(recipient.name, isGuessed: isGuessed) }
    /// The chat page draws his side's column: the draft sits right, as his messages do.
    private var isOnHisSide: Bool { context == .chat }
    /// Per-bubble translations paired with chat draft bubbles; mail drafts show a single translation block below.
    private var hasInlineChatTranslations: Bool { !draft.isMail && !draft.bubbleWords.isEmpty }
    /// The translations of its bubbles that have one, in order (shown below mail drafts).
    private var translations: [String] {
        draft.bubbleTranslations.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter {
            !$0.isEmpty
        }
    }

    public var body: some View {
        VStack(alignment: isOnHisSide ? .trailing : .leading, spacing: Metrics.Spacing.xs) {
            header
            if showsOutgoing, !isNoteOverBubbles, let shownNote {
                Text(shownNote).font(.line).foregroundStyle(Palette.muted)
            }
            if draft.isMail {
                if showsOutgoing { mail }
            } else if let maxChatHeight {
                ViewThatFits(in: .vertical) {
                    chat
                    ScrollView { chat }.defaultScrollAnchor(.bottom)
                }
                .frame(maxHeight: maxChatHeight)
                .fixedSize(horizontal: false, vertical: true)
            } else {
                chat
            }
            if showsOutgoing {
                if !hasInlineChatTranslations, !translations.isEmpty { mailTranslation }
                if let check {
                    Text(check).font(.line).foregroundStyle(Palette.flag)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, Metrics.Spacing.s)
                }
                under
            }
        }
        .padding(isBoxed ? Metrics.Spacing.l : Metrics.Spacing.zero)
        .frame(maxWidth: .infinity, alignment: isOnHisSide ? .trailing : .leading)
        .card(isBoxed ? Palette.paper : .clear)
        .motion(Motion.rise, value: delivery)
        .motion(Motion.standard, value: isRedrafting)
        .accessibilityElement(children: .contain)
    }

    // MARK: Header (by context)

    @ViewBuilder private var header: some View {
        switch context {
        case .card where recipient.name.isEmpty, .notification where recipient.name.isEmpty:
            // Words alone (a draft-ready push read without its card): no chat to head it.
            EmptyView()
        case .card where section == .outgoing, .notification where section == .outgoing:
            EmptyView()
        case .card, .notification:
            ChatHead(
                draft: draft, name: shownName, recipient: recipient, isGuessed: isGuessed, look: look,
                openChat: openChat
            )
            .padding(.bottom, Metrics.Spacing.s)
        case .matter:
            HStack(spacing: Metrics.Spacing.s) {
                Text(provenance.headerLine(onMatter: true, delivery: delivery))
                    .font(.metaStrong).foregroundStyle(Palette.muted)
                Spacer(minLength: 0)
                if delivery == .notSent, let edit { EditChip(card: card, edit: edit) }
            }
        case .chat:
            Text(provenance.headerLine(onMatter: false, delivery: delivery))
                .font(.meta).foregroundStyle(Palette.muted)
        }
    }

    /// The card and the notification show the chat's last messages above the draft; the chat page and the matter
    /// page show none (the chat is right there, the matter is the minimal place).
    private var showsRecent: Bool { (context == .card || context == .notification) && section != .outgoing }
    /// The note sits right over what goes when the chat's last messages, or a mail's thread line, show above it.
    private var isNoteOverBubbles: Bool {
        showsRecent && (!draft.isMail || draft.mailSheet(isRecipientGuessed: isGuessed)?.thread != nil)
    }
    /// What goes (the draft, its note, its line) is drawn: all but Duo's left pane.
    private var showsOutgoing: Bool { section != .context }

    // MARK: Under the draft: where it goes, or where its send stands

    @ViewBuilder private var under: some View {
        switch delivery {
        case .notSent where recipient.name.isEmpty:
            EmptyView()
        case .notSent where isSending:
            Text(UICopy.sending).font(.line).foregroundStyle(Palette.muted)
                .padding(.top, Metrics.Spacing.s)
        case .notSent:
            HStack(spacing: Metrics.Spacing.s) {
                Text(destination.goesTo).font(.line).foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if context != .matter, let edit { EditChip(card: card, edit: edit) }
            }
            .padding(.top, Metrics.Spacing.s)
        case .handed:
            Label {
                Text(GlanceCopy.confirming)
            } icon: {
                Glyph(.clock, size: 12)
            }.foregroundStyle(Palette.muted)
                .modifier(DeliveryLineStyle())
        case .sent:
            VStack(spacing: Metrics.Spacing.xs) {
                Text("✓ \(GlanceCopy.sent)").font(.bodyBold).foregroundStyle(Palette.ok)
                Text(destination.sentTo).font(.line).foregroundStyle(Palette.muted)
            }
            .frame(maxWidth: .infinity).padding(.top, Metrics.Spacing.m).transition(.opacity)
        case .partlySent(let sent, let of):
            // The rest surely did not go: his Try again sends it.
            Label {
                Text("\(sent) of \(of) sent · The rest not sent")
            } icon: {
                Glyph(.alert, size: 12)
            }.foregroundStyle(Palette.flag)
                .modifier(DeliveryLineStyle())
        case .mayHaveGone:
            // Never sent again from here: he looks in the chat, or copies the words.
            VStack(spacing: Metrics.Spacing.s) {
                Text(PhoneCopy.mayHaveGoneLine(recipient.network)).font(.line).foregroundStyle(Palette.flag)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                if let url = recipient.openUrl {
                    OpenInAppLink(PhoneCopy.openTheChat, url: url)
                }
                CopyButton(text: draft.bubbleWords.joined(separator: "\n\n"), label: PhoneCopy.copyTheText)
            }
            .frame(maxWidth: .infinity).padding(.top, Metrics.Spacing.m).transition(.opacity)
        }
    }

    private var mailTranslation: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Text(PhoneCopy.translation)
                .font(.metaStrong)
                .foregroundStyle(Palette.muted)
            // One paragraph per bubble, as they go.
            Text(translations.joined(separator: "\n\n"))
                .font(.body15)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Metrics.Spacing.m)
        .background(Palette.paper, in: .rect(cornerRadius: Metrics.Radius.control))
        .padding(.top, Metrics.Spacing.s)
    }

    private func inlineTranslation(for i: Int) -> String? {
        guard hasInlineChatTranslations, draft.bubbleTranslations.indices.contains(i) else { return nil }
        return draft.bubbleTranslations[i]?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
    }

    // MARK: A chat

    private var chat: some View {
        VStack(alignment: isOnHisSide ? .trailing : .leading, spacing: Metrics.Spacing.compact) {
            chatLines
        }
    }

    @ViewBuilder private var chatLines: some View {
        if showsRecent {
            let lines = draft.chatLines(calendar: calendar)
            ForEach(lines.indices, id: \.self) { i in line(lines[i]) }
        }
        if showsOutgoing, isNoteOverBubbles, let shownNote {
            // Under the chat's last messages, right over his outgoing bubbles: it names them, never the message above.
            Text(shownNote).font(.line).foregroundStyle(Palette.muted)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.top, Metrics.Spacing.s)
        }
        if !showsOutgoing {
            EmptyView()
        } else if let reaction = draft.reaction, let quoted = draft.quoted {
            // Nothing proves which of the last messages it is: the message reacted to shows apart, as Life stamped
            // it, the emoji on its corner.
            quote(quoted).padding(.top, Metrics.Spacing.s)
                .overlay(alignment: .bottomTrailing) {
                    Text(reaction).font(.line).padding(.horizontal, Metrics.Spacing.s).padding(
                        .vertical, Metrics.Spacing.hairlineGap
                    )
                    .pillFill(look.sent)
                    .offset(x: -Metrics.Spacing.s, y: Metrics.Spacing.m)
                }
                .padding(.bottom, Metrics.Spacing.m)
        } else {
            // As each path sends it: where a caption goes apart (iMessage), each file then the words; else the words
            // on the first file, then each next file alone. On the chat page, a bubble whose message landed leaves.
            let files = draft.files ?? []
            if look.isCaptionApart, !files.isEmpty, !draft.bubbleWords.isEmpty {
                fileBubbles(files[...])
                if landed < 1 { copyable(drafted(draftBubbleText(words, index: 0)), draft.bubbleWords.first) }
            } else {
                if landed < 1 { copyable(drafted(draftContent), draft.bubbleWords.first) }
                fileBubbles(files.dropFirst())
            }
            // Each next bubble whole, in order, as it goes.
            ForEach(Array(draft.bubbleWords.enumerated().dropFirst(max(1, landed))), id: \.offset) { i, bubble in
                copyable(drafted(draftBubbleText(Text(bubble), index: i), bubble: i), bubble)
            }
        }
    }

    @ViewBuilder private func line(_ line: RequestForOwner.Draft.ChatLine) -> some View {
        if let day = line.newDay {
            Text(SaidWords.day(day, timeZone: calendar.atZone(line.timeZone).timeZone))
                .font(.line).foregroundStyle(Palette.muted).frame(maxWidth: .infinity)
                .padding(.vertical, Metrics.Spacing.xs)
        }
        if let sender = line.sender {
            Text(sender.name).font(.heading).foregroundStyle(ChatLook.senders[sender.tone % ChatLook.senders.count])
                .padding(.leading, Metrics.Spacing.xs).padding(.top, Metrics.Spacing.xs)
        }
        MessageBubble(tone: line.isMine ? .washed : .theirs, look: look) {
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                if let file = line.file {
                    receivedFile(file)
                }
                // Its words, its time at their last line's foot (the prototype's `.tm`).
                HStack(alignment: .lastTextBaseline, spacing: Metrics.Spacing.s) {
                    if let text = line.text { Text(text) }
                    Text(line.at.clock(in: calendar.atZone(line.timeZone).timeZone)).font(.meta).foregroundStyle(
                        Palette.muted)
                }
                if let text = line.text, !line.isMine { MessageTranslation(text: text) }
            }
            .font(.line)
        }
        .messageSide(isMine: line.isMine)
    }

    /// One bubble of his per file, in order.
    @ViewBuilder private func fileBubbles(_ files: ArraySlice<RequestForOwner.Draft.File>) -> some View {
        ForEach(Array(zip(files.indices, files)), id: \.0) { index, file in
            opens(index, file) { drafted(draftFile(index, file)) }
                .messageSide(isMine: true)
        }
    }

    /// A file of the draft: a photo or a video as its thumbnail (`GET /files/<card>/<n>`), anything else its chip.
    @ViewBuilder private func draftFile(_ index: Int, _ file: RequestForOwner.Draft.File) -> some View {
        if file.isPhoto || file.isVideo, !card.isEmpty {
            DraftThumb(
                source: .draftFile(card: card, index: index), name: file.name, isVideo: file.isVideo,
                loader: thumbnails)
        } else {
            fileRow(file.name, size: file.size, glyph: file.glyph)
        }
    }

    @ViewBuilder private func receivedFile(_ file: RequestForOwner.Draft.Recent.File) -> some View {
        let shown: AnyView =
            if let token = file.token, file.kind == .photo || file.kind == .video {
                AnyView(
                    DraftThumb(
                        source: .chatFile(token: token), name: file.name, isVideo: file.kind == .video,
                        loader: thumbnails))
            } else {
                AnyView(fileRow(file.name, size: file.size, glyph: file.kind.glyph))
            }
        if let token = file.token, let opening, let open = opening.openChat {
            let id = "\(zoomScope)/\(token)"
            Button {
                open(token, file.name, id)
            } label: {
                shown
            }.buttonStyle(.plain).matchedTransitionSource(id: id, in: opening.namespace)
        } else {
            shown
        }
    }

    /// A file of the draft: where the app draws it, a tap opens it full page, growing from it.
    @ViewBuilder private func opens(
        _ index: Int, _ file: RequestForOwner.Draft.File, @ViewBuilder _ content: () -> some View
    ) -> some View {
        if let opening, !card.isEmpty {
            let id = "\(zoomScope)/file\(index)"
            Button {
                opening.open(card, index, file.name, id)
            } label: {
                content()
            }
            .buttonStyle(.plain).accessibilityHint("Opens it")
            .matchedTransitionSource(id: id, in: opening.namespace)
        } else {
            content()
        }
    }

    /// The draft's own bubble: its subject (a new issue's title), the message it replies to, its first file, its words.
    private var draftContent: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            if let subject = draft.subject { Text(subject).font(.bodyBold) }
            if let quoted = draft.quoted { quote(quoted, onSent: !isDrafted) }
            if let file = draft.files?.first {
                opens(0, file) { draftFile(0, file) }
            }
            if !draft.bubbleWords.isEmpty { draftBubbleText(words, index: 0) }
        }
    }

    @ViewBuilder private func draftBubbleText(_ body: Text, index: Int) -> some View {
        let shown: AnyView = isRedrafting ? AnyView(ShimmerText(text: body)) : AnyView(body.textSelection(.enabled))
        if let translation = inlineTranslation(for: index) {
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                shown
                Text(translation).font(.meta).foregroundStyle(Palette.fg.opacity(Metrics.Opacity.notSent))
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            shown
        }
    }

    /// The message a reply or a reaction is on, as Life stamped it: its sender as the network named them, its file, and
    /// its whole text, in the platform's quote (WhatsApp's with its bar).
    private func quote(_ quoted: RequestForOwner.Draft.Quoted, onSent: Bool = false) -> some View {
        let accent = onSent ? look.bar : look.accent
        return VStack(alignment: .leading, spacing: Metrics.Spacing.hairlineGap) {
            Text(quoted.sender).font(.heading).foregroundStyle(accent)
            if let file = quoted.file { receivedFile(file).font(.line) }
            if !quoted.text.isEmpty {
                Text(quoted.text).font(.line).fixedSize(horizontal: false, vertical: true).opacity(
                    Metrics.Opacity.dim + Metrics.Opacity.faded)
            }
        }
        .padding(.horizontal, Metrics.Spacing.s).padding(.vertical, Metrics.Spacing.s).frame(
            maxWidth: .infinity, alignment: .leading
        )
        .background(look.quoteTint, in: .rect(cornerRadius: Metrics.Radius.control))
        .overlay(alignment: .leading) { if look.hasQuoteBar { accent.frame(width: Metrics.Stroke.quoteBar) } }
        .clipShape(.rect(cornerRadius: Metrics.Radius.control))
    }

    /// His first bubble's words, each mention the draft names drawn the platform's way; held, they select.
    private var words: Text {
        look.mentionText(draft.textRuns, tone: isDrafted ? .washed : .sent)
    }

    /// A bubble of a draft to copy (`sendBlocked`: Life can't send into its chat) with its copy mark: on his side
    /// (`leading`), placed as a message, each mark in one column just outside the room bubbles take and each row a tap
    /// target tall, so no two marks touch; inside a mail's sheet (`trailing`), beside its words. Any other bubble as it is.
    @ViewBuilder private func copyable(
        _ bubble: some View, _ words: String?, beside edge: HorizontalEdge = .leading
    ) -> some View {
        let mark = words.map { CopyButton(text: $0, label: PhoneCopy.copyTheMessage) }
        switch (edge, draft.sendBlocked != nil ? mark : nil) {
        case (.leading, let mark?):
            bubble.frame(minHeight: Metrics.tapTarget)
                .messageSide(isMine: true, beside: mark.offset(x: -(Metrics.tapTarget + Metrics.Spacing.xs)))
        case (.leading, nil): bubble.messageSide(isMine: true)
        case (.trailing, let mark?):
            HStack(alignment: .top, spacing: Metrics.Spacing.xs) {
                bubble; mark
            }
        case (.trailing, nil): bubble
        }
    }

    /// A drafted bubble (`bubble`, from 0): an outline in the platform's colour, dashed, over a wash of it, until it is
    /// handed; then solid.
    private func drafted(_ content: some View, bubble i: Int = 0) -> some View {
        let isDrafted = isDrafted(bubble: i)
        return MessageBubble(tone: isDrafted ? .washed : .sent, look: look, isDashed: isDrafted) { content.font(.line) }
            .animation(Motion.undrafted, value: isDrafted)
    }

    // MARK: Mail

    @ViewBuilder private var mail: some View {
        let sheet = draft.mailSheet(isRecipientGuessed: isGuessed)
        if showsRecent, let thread = sheet?.thread {
            let who = Text(thread.sender).foregroundStyle(Palette.fg).bold()
            let when =
                thread.at.map {
                    " · "
                        + $0.formatted(
                            Date.FormatStyle(timeZone: calendar.atZone(thread.timeZone).timeZone).day().month(
                                .abbreviated))
                } ?? ""
            Text("\(who)\(when) · \(thread.text)").font(.line).foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
            if isNoteOverBubbles, let shownNote {
                // Under the mail it answers, right over his outgoing sheet: it names his mail, never theirs.
                Text(shownNote).font(.line).foregroundStyle(Palette.muted).padding(.top, Metrics.Spacing.s)
            }
        }
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            ForEach(sheet?.fields ?? [], id: \.label) { field in
                mailFieldRow(field)
            }
            if !draft.bubbleWords.isEmpty {
                copyable(
                    words.font(.body15).padding(.top, Metrics.Spacing.optical).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading),
                    draft.bubbleWords.first, beside: .trailing)
            }
            ForEach(Array((draft.files ?? []).enumerated()), id: \.offset) { index, file in
                opens(index, file) {
                    if file.isPhoto || file.isVideo, !card.isEmpty {
                        draftFile(index, file)
                    } else {
                        Label(
                            "\(file.name) · \(file.size.formatted(.byteCount(style: .file)))",
                            systemImage: file.glyph
                        )
                        .font(.line)
                        .padding(.horizontal, Metrics.Spacing.m).padding(.vertical, Metrics.Spacing.s)
                        .background(Palette.tint, in: .rect(cornerRadius: Metrics.Radius.control))
                    }
                }
            }
        }
        .foregroundStyle(Palette.fg).padding(Metrics.Spacing.content).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.glass, in: .rect(cornerRadius: Metrics.Radius.control))
        .overlay {
            if isDrafted {
                // The same dashes as a chat's draft: Life's own look takes `fg`, softened.
                RoundedRectangle(cornerRadius: Metrics.Radius.control).strokeBorder(
                    look.accent.opacity(Metrics.Opacity.earlier), style: ChatLook.dashed)
            }
        }
    }

    // MARK: Parts

    private func fileRow(_ name: String, size: Int?, glyph: String) -> some View {
        HStack(spacing: Metrics.Spacing.m) {
            Image(systemName: glyph).frame(width: Metrics.ratingMark, height: Metrics.ratingMark)
                .background(look.quoteTint, in: .rect(cornerRadius: Metrics.Radius.control))
            VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
                Text(name).fontWeight(.semibold)
                if let size {
                    Text(size.formatted(.byteCount(style: .file))).font(.line).opacity(
                        Metrics.Opacity.faded + Metrics.Opacity.earlier)
                }
            }
        }
    }

    @ViewBuilder private func mailFieldRow(_ field: RequestForOwner.MailSheet.Field) -> some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: Metrics.Spacing.hairlineGap) {
                Text(field.label).foregroundStyle(Palette.muted)
                Text(field.value).fontWeight(field.isBold ? .semibold : nil)
            }
            .font(.line)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.m) {
                Text(field.label)
                    .foregroundStyle(Palette.muted)
                    .frame(minWidth: Metrics.Chat.rowFace, alignment: .leading)
                    .fixedSize(horizontal: true, vertical: false)
                Text(field.value).fontWeight(field.isBold ? .semibold : nil)
            }
            .font(.line)
        }
    }
}

extension DraftView.Recipient {
    /// A card's recipient: the chat as its head names it, the face of whoever Life holds the chat to be.
    public static func of(_ requestForOwner: RequestForOwner) -> Self {
        let draft = requestForOwner.draft
        let network = requestForOwner.head?.network ?? NetworkName.name(draft?.channel)
        let name =
            requestForOwner.isRecipientGuessed
            ? requestForOwner.networkIdentity?.shownName ?? draft?.to ?? ""
            : requestForOwner.head?.name ?? draft?.to ?? ""
        return Self(
            name: name, network: network,
            party: requestForOwner.isRecipientGuessed ? nil : requestForOwner.networkIdentity?.party,
            openUrl: requestForOwner.networkIdentity?.openUrl)
    }
}

/// A photo's or a video's thumbnail where a draft draws it, or a loader of it: the chat page and the card page load
/// chat files by their token (`form=thumb`) and a draft's own files by card and index (`GET /files/<card>/<n>`); the
/// notification hands none and each tile waits, drawn at its final size.
public struct DraftThumbnails {
    public enum Source: Hashable, Sendable {
        case chatFile(token: String)
        case draftFile(card: String, index: Int)

        /// Its key in `Thumbnails`: a chat file's shares its chat bubble's.
        var key: String {
            switch self {
            case .chatFile(let token): token
            case .draftFile(let card, let index): "\(card)/\(index)"
            }
        }

        /// Whether a tile reads it at all: a draft's own file is served only whole, and a whole video is no picture.
        func isReadable(isVideo: Bool) -> Bool {
            if case .draftFile = self { return !isVideo }
            return true
        }
    }

    public let load: @MainActor (Source) async -> UIImage?

    @preconcurrency public init(load: @escaping @MainActor (Source) async -> UIImage?) { self.load = load }
}

/// One thumbnail, at its final size from the start (a row never grows when its picture lands): the picture once loaded,
/// a video with its play mark; its file's name for VoiceOver ("Photo", as Life names a file with none).
private struct DraftThumb: View {
    let source: DraftThumbnails.Source
    let name: String
    let isVideo: Bool
    let loader: DraftThumbnails?
    /// With its key: a tile reused for another file never keeps the last one's picture.
    @State private var loaded: (key: String, image: UIImage)?
    /// Decoded once while the app runs (`Thumbnails`): drawn at once when the tile comes back.
    private var image: UIImage? {
        loaded.flatMap { $0.key == source.key ? $0.image : nil } ?? Thumbnails.image(source.key)
    }

    var body: some View {
        ZStack {
            Palette.tint
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Glyph(isVideo ? .play : .photo, size: Metrics.Chat.badge).foregroundStyle(Palette.muted)
            }
            if isVideo, image != nil {
                Glyph(.play, size: Metrics.Chat.badge).foregroundStyle(Palette.fg)
            }
        }
        .frame(width: Metrics.attachTile, height: Metrics.attachTile)
        .clipShape(.rect(cornerRadius: Metrics.Radius.control))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .task(id: source) {
            guard image == nil, source.isReadable(isVideo: isVideo), let loader,
                let image = await loader.load(source)
            else { return }
            Thumbnails.keep(image, for: source.key)
            loaded = (source.key, image)
        }
    }
}

/// The Edit chip: his hand edit of the draft, in the one field.
private struct EditChip: View {
    let card: String
    let edit: () -> Void

    var body: some View {
        Button(action: edit) {
            Text(GlanceCopy.edit)
                .font(.heading).foregroundStyle(Palette.fg)
                .padding(.horizontal, Metrics.Spacing.m).frame(minHeight: Metrics.chip)
                .pillFill(Palette.tint)
                .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Change it before it goes")
        // `AID.draftEdit` in the app.
        .accessibilityIdentifier("draft.edit.\(card)")
    }
}

/// What a tap on a draft's file does where the app draws it (the notification's draft opens none): opens the
/// `index`th file of card `card` full page, growing from the view `zoomFrom` names in `namespace`.
public struct DraftFileOpening {
    public let open: (_ card: String, _ index: Int, _ name: String, _ zoomFrom: String) -> Void
    public let namespace: Namespace.ID
    public let openChat: ((_ token: String, _ name: String, _ zoomFrom: String) -> Void)?

    public init(
        open: @escaping (_ card: String, _ index: Int, _ name: String, _ zoomFrom: String) -> Void,
        namespace: Namespace.ID,
        openChat: ((_ token: String, _ name: String, _ zoomFrom: String) -> Void)? = nil
    ) { (self.open, self.namespace, self.openChat) = (open, namespace, openChat) }
}

extension EnvironmentValues {
    @Entry public var draftFileOpening: DraftFileOpening?
}

/// A draft card's head: the face, who it goes to (Life's guess with a "~", no more) on which network, and, when the
/// chat has a link of its network's, the arrow that opens it there.
private struct ChatHead: View {
    let draft: RequestForOwner.Draft
    let name: String
    let recipient: DraftView.Recipient
    let isGuessed: Bool
    let look: ChatLook
    /// Opens its chat page (P5): the head's tap, and its menu beside Open in <app>; none where nothing can push a page.
    let openChat: (() -> Void)?

    @Environment(\.openURL) private var openURL
    /// The system took no app for the chat's link: said under the head.
    @State private var isUnopened = false

    var body: some View {
        let url = recipient.openUrl
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            head(url)
            if isUnopened { Text(GlanceCopy.couldnTOpenTheChat).font(.line).foregroundStyle(Palette.flag) }
        }
        .motion(Motion.standard, value: isUnopened)
    }

    private func head(_ url: URL?) -> some View {
        HStack(spacing: Metrics.Spacing.m) {
            if let openChat {
                Button(action: openChat) { who }.buttonStyle(.plain).accessibilityHint("Opens the chat")
            } else {
                who
            }
            Spacer(minLength: 0)
            if let openChat, !draft.isMail {
                Button(PhoneCopy.seeFullChat, action: openChat)
                    .font(.metaStrong)
                    .foregroundStyle(look.accent)
                    .frame(minHeight: Metrics.tapTarget)
                    .contentShape(.rect)
                    .buttonStyle(.plain)
            }
            if let openChat {
                // The whole chat in Life, or the network's own app, one tap away (P5).
                Menu {
                    Button(action: openChat) {
                        Label {
                            Text(PhoneCopy.seeFullChat)
                        } icon: {
                            Glyph.image(.bubble)
                        }
                    }
                    if let url {
                        Button {
                            open(url)
                        } label: {
                            Label {
                                Text(UICopy.openChat(NetworkName.app(recipient.network)))
                            } icon: {
                                Glyph.image(.open)
                            }
                        }
                    }
                } label: {
                    arrow
                }
                .accessibilityLabel("Chat")
            } else if let url {
                Button {
                    open(url)
                } label: {
                    arrow
                }
                .buttonStyle(.plain).accessibilityLabel(UICopy.openChat(NetworkName.app(recipient.network)))
            }
        }
    }

    /// The face and who it goes to, on which network.
    private var who: some View {
        HStack(spacing: Metrics.Spacing.m) {
            if !isGuessed, let party = recipient.party {
                Face(party: party, size: Metrics.disc)
            } else {
                Face(name: name, size: Metrics.disc)
            }
            VStack(alignment: .leading, spacing: Metrics.Spacing.optical) {
                Text(name).font(.rowTitle).foregroundStyle(Palette.fg)
                // The network's name ("iMessage"), never the app's ("Messages"); mail with its mark, its subject in the
                // sheet's own row.
                HStack(spacing: Metrics.Spacing.xs) {
                    if draft.isMail { Glyph(.mail, size: Metrics.Chat.badge) }
                    Text(recipient.network)
                }
                .font(.line).foregroundStyle(Palette.muted)
            }
        }
        .contentShape(.rect)
    }

    private var arrow: some View {
        Glyph(.open, size: 18).foregroundStyle(look.accent)
            .frame(width: Metrics.tapTarget, height: Metrics.tapTarget)
            .background(look.accent.opacity(Metrics.Opacity.wash), in: .circle)
    }

    private func open(_ url: URL) {
        isUnopened = false
        openURL(url) { isUnopened = !$0 }
    }
}

extension FileKind {
    /// Its glyph in a chat's file bubble.
    fileprivate var glyph: String {
        switch self {
        case .photo: "photo"
        case .video: "video"
        case .audio: "waveform"
        case .pdf, .document, .unknown: "doc"
        }
    }
}

extension RequestForOwner.Draft.File {
    fileprivate var glyph: String { isPhoto ? "photo" : isVideo ? "video" : "doc" }
    fileprivate var isVideo: Bool { mime?.hasPrefix("video/") ?? false }
}

/// Apple's on-device Translation, the app's one door to it, both ways: a message into his language (`MessageTranslation`),
/// his words into a chat's and back (the composer). The words never leave the phone. It translates only between
/// languages the phone already holds; else it throws.
public enum OnDeviceTranslation {
    public static func translate(_ text: String, from source: Locale.Language, to target: Locale.Language) async throws
        -> String
    {
        try await TranslationSession(installedSource: source, target: target).translate(text).targetText
    }
}

extension View {
    /// Once `pair` is set, the system's own prompt asks him to download its languages for Translation (nothing when
    /// they are there); then `done`, downloaded or not. The one door to a download.
    @preconcurrency
    public func downloadsTranslation(
        _ pair: TranslationSession.Configuration?, then done: @escaping @MainActor @Sendable () async -> Void
    ) -> some View {
        translationTask(pair) { @concurrent session in
            try? await session.prepareTranslation()
            await done()
        }
    }
}

/// A draft's delivery line: small, on his side, under his last bubble.
private struct DeliveryLineStyle: ViewModifier {
    func body(content: Content) -> some View {
        content.font(.meta).labelStyle(.titleAndIcon).frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.top, Metrics.Spacing.optical).transition(.opacity)
    }
}
