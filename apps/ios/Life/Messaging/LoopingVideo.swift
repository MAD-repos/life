import LifeWire
import AVFoundation
import ImageIO
import LifeUI
import Lottie
import SwiftUI
import UIKit

struct LoopingVideo: View {
    let url: URL
    var open: ChatOpen?
    /// Its corner while it plays; it fits its container (a GIF's tile, a sticker's box).
    var radius: CGFloat = 0
    /// "21:04", on its failure tile.
    var time: String?
    @Environment(\.accessibilityPlayAnimatedImages) private var playsAnimated
    @State private var isPlayable: Bool?

    var body: some View {
        Group {
            switch isPlayable {
            case true?:
                LoopingPlayer(url: url, isPlaying: playsAnimated).scaledToFit()
                    .clipShape(.rect(cornerRadius: radius))
            case false?:
                // Inside its box (a GIF's tile, a sticker's), never a size of its own.
                MediaFailed(
                    isVideo: true, text: "Couldn’t play this video", open: open, time: time, radius: radius,
                    isInTile: true)
            case nil: Color.clear
            }
        }
        .accessibilityHidden(isPlayable != false)
        .task(id: url) { isPlayable = (try? await AVURLAsset(url: url).load(.isPlayable)) ?? false }
    }
}
