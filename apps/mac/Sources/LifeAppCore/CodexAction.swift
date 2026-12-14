import Foundation

/// One managed Codex setup action currently running or available for retry.
public enum CodexAction: Equatable, Sendable {
    /// Listing compatible models from the managed Codex binary.
    case loadingModels
    /// Removing managed Codex binaries while preserving sign-in and pending work.
    case removing
    /// Selecting one compatible model for Codex.
    case selectingModel(String)
    /// Opening the separate ChatGPT login for voice summaries.
    case signingInForVoice
    /// Updating the managed Codex installation.
    case updating
}
