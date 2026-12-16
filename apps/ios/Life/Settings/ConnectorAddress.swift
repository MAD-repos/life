import LifeUI
import SwiftUI

/// Where an assistant (Claude, ChatGPT, any MCP client) adds Life, as `read_settings` gives it (`connectorAddress`):
/// the address with its copy button, and where the pairing code comes from, the Mac step Pair an app. With no web
/// address yet, says so: only his computer reaches Life.
struct ConnectorAddress: View {
    let address: URL?

    var body: some View {
        Part(
            title: "Connect an assistant",
            empty: address == nil ? "Life has no web address yet, so only your computer reaches it." : nil,
            caption: address == nil
                ? nil
                : "Add it as a connector in Claude, ChatGPT or any MCP app. For its pairing code, use Pair an app."
        ) {
            if let address {
                RowGroup {
                    Row(title: address.absoluteString) {
                        CopyButton(text: address.absoluteString, label: "Copy address")
                    }
                    .textSelection(.enabled)
                }
            }
        }
    }
}
