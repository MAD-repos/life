import LifeWire

/// The phone's own words that more than one screen says, each owned once here (`scripts/ui-copy.test.ts`). Words the
/// design library shares are `UICopy`'s.
nonisolated public enum PhoneCopy {
    /// Connection status in the thread and on a running ask.
    public static let offline: String = "You’re offline"
    /// Offline guidance for chat changes.
    public static let connectToChangeChats: String = "Connect to change chats"
    public static let scanAgain = "Scan again"
    public static let cancel = "Cancel"
    /// A voice clip's or a recording's Play while its audio loads, and after it couldn't.
    public static let loadingTheRecording = "Loading the recording"
    public static let couldntLoadTheRecording = "Couldn’t load it. Try again"
    /// A cited conversation's player, over its length.
    public static let theRecording = "The recording"
    public static let tryAgain = "Try again"
    public static let backToChat = "Back to chat"
    // Pairing this phone with Life, as each pairing screen says it.
    public static let pairThisPhone = "Pair this phone"
    public static let pairing = "Pairing…"
    public static let paired = "Paired"
    public static let notPaired = "Not paired"
    public static let pairAgainToSend = "Pair again to send from Messaging"
    /// Sheet title for alternate pairing paths.
    public static let pairOtherWaysTitle: String = "Other ways to pair"
    /// Camera pairing option title.
    public static let pairCameraScanTitle: String = "Scan with iPhone Camera"
    /// Camera pairing option explanation.
    public static let pairCameraScanMessage: String =
        "Point your iPhone Camera at the QR code on your computer and tap the yellow banner. No camera access needed here."
    // A chat's marks, in the chat list and the chat's info.
    public static let pin = "Pin"
    public static let mute = "Mute"
    public static let unmute = "Unmute"
    public static let archive = "Archive"
    public static let onlyInLife = "Only in Life"
    // A settled ask and its draft card.
    /// A settled ask banner title.
    public static let alreadyHandled: String = "Already handled"
    /// A settled ask banner detail.
    public static let askNoLongerWaiting: String = "This ask is no longer waiting on you."
    /// Opens the full chat from a draft card.
    public static let seeFullChat: String = "See full chat"
    /// A draft that replaced an older one.
    public static let replacesOlderDraft: String = "Replaces an older draft"
    /// His words in a sent draft.
    public static let yourOwnWords: String = "Your own words"
    /// The chat page's quiet head over Life's draft.
    public static let lifeDraftedThis: String = "Life drafted this"
    /// The matter page's quiet head over Life's draft.
    public static let lifesDraftNotSent: String = "Life’s draft · not sent"
    /// A draft's head while someone wrote since and Life redrafts it.
    public static let lifeIsRedrafting: String = "Life is redrafting…"
    /// In place of Send while Life redrafts a draft: never tappable.
    public static let updatingReply: String = "Updating reply…"
    /// Under "I'll handle it": what it does.
    public static let takeOverEffect: String = "Nothing is sent. Life stops drafting."
    /// "No reply needed" in a draft's ••• menu, with what it does.
    public static let noReplyNeededEffect: String = "Closes this. Nothing is sent."
    /// Under Later: when it comes back.
    public static func backAt(_ when: String) -> String { "Back \(when)" }
    /// A send its network didn't confirm: inspect only, never a second Send.
    public static func mayHaveGoneLine(_ network: String) -> String {
        "It may have gone. \(network) didn’t confirm it."
    }
    /// Opens the draft's chat in its network's app, to check a send.
    public static let openTheChat: String = "Open the chat ↗"
    /// Copies a draft's words, to send them himself.
    public static let copyTheText: String = "Copy the text"
    /// His words about the whole draft, in Ask Life's field.
    public static let changeSomething: String = "Change something…"
    /// ••• under a draft, for VoiceOver.
    public static let moreAnswers: String = "More answers"
    /// The chat page's way to a draft's whole card.
    public static let seeCard: String = "See card"
    /// Translation attribution on a message.
    public static let translation: String = "Translation"
    /// A message hidden only in Life.
    public static let hiddenInLife: String = "Hidden in Life"
    /// Delivery state on a draft card.
    public static let delivered: String = "Delivered"
    /// Confirm-people sheet title for a picked count.
    public static func confirmPeople(_ count: Int) -> String {
        count == 1 ? "Confirm one person" : "Confirm \(count) people"
    }
    /// Forward sheet title naming the destination chat.
    public static func forwardTo(_ chatName: String) -> String { "Forward to \(chatName)" }
    /// While a chat's newest messages load.
    public static func readingNewest(_ chatName: String) -> String { "Reading \(chatName)'s newest…" }
    /// Expands matter proof on a card.
    public static let matterProofShow: String = "What proved it"
    /// Collapses matter proof on a card.
    public static let matterProofHide: String = "Hide what proved it"
    /// Copies a place answer address.
    public static let copyAddress: String = "Copy address"
    /// Attachment too large for Life.
    public static let fileTooLarge: String = "Too large: Life takes files up to 25 MB."
    /// Message action: copy.
    public static let copyTheMessage: String = "Copy the message"
    /// Message action: copy one or more images.
    public static func copyImages(_ count: Int) -> String { count > 1 ? "Copy images" : "Copy image" }
    /// Message action: reply.
    public static let reply: String = "Reply"
    /// Message action: forward.
    public static let forward: String = "Forward…"
    /// Unsend confirmation title.
    public static let unsendForEveryone: String = "Unsend for everyone?"
    /// Message action: unhide.
    public static let showInLifeAgain: String = "Show in Life again"
    /// Message action: hide in Life.
    public static let hideInLife: String = "Hide in Life"
    /// Chat info: show hidden messages.
    public static let showHiddenMessages: String = "Show hidden messages"
    /// Chat info: hidden messages explanation.
    public static let showHiddenDetail: String = "Messages you hid in Life appear dimmed"
    /// Chat info: bridging still works.
    public static let everythingBelowWorks: String = "You can still change local chat settings"
    /// A chat file the Mac never received.
    public static let notOnYourComputer: String = "Not on your computer"
    /// Replace the paired pendant.
    public static let replace: String = "Replace"
    /// Reconnect a signed-out messaging bridge from this phone.
    public static let reconnect: String = "Reconnect"
    /// Continue a multi-step flow.
    public static let continueAction: String = "Continue"
    /// Attachment source: Photos library.
    public static let photos: String = "Photos"
    /// Dictation status while speech turns into words.
    public static let writing: String = "Writing…"
    /// Decrements a stepper or collapses extra options.
    public static let less: String = "Less"
    /// Increments a stepper or reveals extra options.
    public static let more: String = "More"
    /// Attribution label for what the owner said.
    public static let youSaid: String = "You said"
    /// Title of the Voices list page.
    public static let voices: String = "Voices"

    /// How long a mute lasts, as its choice says it.
    public static func mute(_ mute: ChatMarkTap.Mute) -> String {
        switch mute {
        case .hour: "For 1 hour"
        case .eightHours: "For 8 hours"
        case .week: "For 1 week"
        case .always: "Always"
        }
    }
}
