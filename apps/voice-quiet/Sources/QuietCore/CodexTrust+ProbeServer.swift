import Darwin
import Foundation
import Synchronization

extension CodexTrust {
    internal struct ProbeInjection: Sendable {
        internal let callId: String
        internal let label: String
        internal let itemJson: String
    }

    internal struct ProbeServerState: Sendable {
        internal var capturedBodies: [Data] = []
        internal var isStopped: Bool = false
        internal var realTurnCount: Int = 0
    }

    internal final class ProbeServer: Sendable {
        private static let backlog: Int32 = 16
        private static let readChunkSize: Int = 65_536
        private static let maxHeaderBytes: Int = 65_536
        private static let maxBodyBytes: Int = 8_388_608
        private static let headerTerminator: Data = .init("\r\n\r\n".utf8)
        private static let expectedInputTokens: Int = 12
        private static let expectedCachedTokens: Int = 4
        private static let expectedOutputTokens: Int = 6
        private static let expectedTotalTokens: Int = 18

        internal let port: UInt16
        private let listenFd: Int32
        private let injections: [ProbeInjection]
        private let state: Mutex<ProbeServerState> = .init(.init())
        private let queue: DispatchQueue = .init(label: "life.voice.codex-probe-server", attributes: .concurrent)

        internal init?(injections: [ProbeInjection]) {
            let sock: Int32 = Darwin.socket(AF_INET, SOCK_STREAM, 0)
            guard sock >= 0 else { return nil }
            var reuse: Int32 = 1
            _ = Darwin.setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
            var addr: sockaddr_in = .init()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = 0
            addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
            let bindResult: Int32 = withUnsafePointer(to: &addr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    Darwin.bind(sock, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            guard bindResult == 0, Darwin.listen(sock, Self.backlog) == 0 else {
                Darwin.close(sock)
                return nil
            }
            var bound: sockaddr_in = .init()
            var boundLen: socklen_t = .init(MemoryLayout<sockaddr_in>.size)
            let nameResult: Int32 = withUnsafeMutablePointer(to: &bound) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    Darwin.getsockname(sock, sockPtr, &boundLen)
                }
            }
            guard nameResult == 0 else {
                Darwin.close(sock)
                return nil
            }
            self.listenFd = sock
            self.port = UInt16(bigEndian: bound.sin_port)
            self.injections = injections
            startAcceptLoop()
        }

        private static func parseContentLength(from headerText: String) -> Int {
            for line in headerText.split(separator: "\r\n") {
                let lowered: String = line.lowercased()
                if lowered.hasPrefix("content-length:") {
                    let raw: String = line.dropFirst("content-length:".count).trimmingCharacters(in: .whitespaces)
                    return min(max(Int(raw) ?? 0, 0), Self.maxBodyBytes)
                }
            }
            return 0
        }

        private static func readHttpRequest(clientFd: Int32) -> (method: String, body: Data)? {
            var buffer: Data = .init()
            var chunk: [UInt8] = .init(repeating: 0, count: Self.readChunkSize)
            var headerEnd: Data.Index?
            while headerEnd == nil, buffer.count < Self.maxHeaderBytes {
                let count: Int = Darwin.read(clientFd, &chunk, chunk.count)
                if count <= 0 { break }
                buffer.append(contentsOf: chunk.prefix(count))
                headerEnd = buffer.range(of: Self.headerTerminator)?.upperBound
            }
            guard let splitIdx: Data.Index = headerEnd else { return nil }
            let headerText: String = .init(data: Data(buffer[..<splitIdx]), encoding: .utf8) ?? ""
            let firstLine: String = .init(headerText.split(separator: "\r\n").first ?? "")
            let method: String = .init(firstLine.split(separator: " ").first ?? "")
            let expectedLen: Int = parseContentLength(from: headerText)
            var body: Data = .init(buffer[splitIdx...])
            while body.count < expectedLen {
                let remaining: Int = min(Self.readChunkSize, expectedLen - body.count)
                let count: Int = Darwin.read(clientFd, &chunk, remaining)
                if count <= 0 { break }
                body.append(contentsOf: chunk.prefix(count))
            }
            return (method, Data(body.prefix(expectedLen)))
        }

        private static func writeAll(clientFd: Int32, data: Data) {
            data.withUnsafeBytes { rawBuf in
                guard let base: UnsafeRawPointer = rawBuf.baseAddress else { return }
                var written: Int = 0
                while written < rawBuf.count {
                    let sent: Int = Darwin.write(clientFd, base.advanced(by: written), rawBuf.count - written)
                    if sent <= 0 { break }
                    written += sent
                }
            }
        }

        private static func isWarmupBody(_ body: Data) -> Bool {
            do {
                let obj: Any = try JSONSerialization.jsonObject(with: body)
                guard let dict: [String: Any] = obj as? [String: Any] else { return false }
                return (dict["generate"] as? Bool) == false
            } catch {
                return false
            }
        }

        private static func sseLine(type: String, payloadJson: String) -> String {
            "event: \(type)\ndata: \(payloadJson)\n\n"
        }

        private static func emptyCompletedSse(responseId: String) -> String {
            let payload: String =
                #"{"response":{"id":"\#(responseId)","status":"completed","usage":{"input_tokens":0,"input_tokens_details":{"cached_tokens":0},"output_tokens":0,"total_tokens":0}},"type":"response.completed"}"#
            return sseLine(type: "response.completed", payloadJson: payload)
        }

        private static func finalAnswerSse(responseId: String) -> String {
            let finalEscaped: String = #"{\"ok\":true}"#
            let added: String =
                #"{"item":{"content":[],"id":"msg_final","role":"assistant","type":"message"},"output_index":0,"type":"response.output_item.added"}"#
            let delta: String =
                #"{"content_index":0,"delta":"\#(finalEscaped)","item_id":"msg_final","output_index":0,"type":"response.output_text.delta"}"#
            let done: String =
                #"{"item":{"content":[{"text":"\#(finalEscaped)","type":"output_text"}],"id":"msg_final","role":"assistant","type":"message"},"output_index":0,"type":"response.output_item.done"}"#
            let completed: String =
                #"{"response":{"id":"\#(responseId)","status":"completed","usage":{"input_tokens":\#(Self.expectedInputTokens),"input_tokens_details":{"cached_tokens":\#(Self.expectedCachedTokens)},"output_tokens":\#(Self.expectedOutputTokens),"total_tokens":\#(Self.expectedTotalTokens)}},"type":"response.completed"}"#
            return sseLine(type: "response.output_item.added", payloadJson: added)
                + sseLine(type: "response.output_text.delta", payloadJson: delta)
                + sseLine(type: "response.output_item.done", payloadJson: done)
                + sseLine(type: "response.completed", payloadJson: completed)
        }

        internal func capturedBodies() -> [Data] {
            state.withLock { current in current.capturedBodies }
        }

        internal func stop() {
            let shouldClose: Bool = state.withLock { current in
                if current.isStopped { return false }
                current.isStopped = true
                return true
            }
            if shouldClose {
                Darwin.shutdown(listenFd, SHUT_RDWR)
                Darwin.close(listenFd)
            }
        }

        private func startAcceptLoop() {
            queue.async { [self] in
                while !state.withLock({ current in current.isStopped }) {
                    var clientAddr: sockaddr_in = .init()
                    var clientLen: socklen_t = .init(MemoryLayout<sockaddr_in>.size)
                    let clientFd: Int32 = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                            Darwin.accept(listenFd, sockPtr, &clientLen)
                        }
                    }
                    if clientFd < 0 { break }
                    queue.async { [self] in handleClient(clientFd: clientFd) }
                }
            }
        }

        private func injectedCallsSse(responseId: String) -> String {
            var chunks: [String] = []
            for (index, inj) in injections.enumerated() {
                let added: String =
                    #"{"item":\#(inj.itemJson),"output_index":\#(index),"type":"response.output_item.added"}"#
                let done: String =
                    #"{"item":\#(inj.itemJson),"output_index":\#(index),"type":"response.output_item.done"}"#
                chunks.append(Self.sseLine(type: "response.output_item.added", payloadJson: added))
                chunks.append(Self.sseLine(type: "response.output_item.done", payloadJson: done))
            }
            chunks.append(Self.emptyCompletedSse(responseId: responseId))
            return chunks.joined()
        }

        private func handleClient(clientFd: Int32) {
            defer {
                Darwin.shutdown(clientFd, SHUT_RDWR)
                Darwin.close(clientFd)
            }
            guard let req: (method: String, body: Data) = Self.readHttpRequest(clientFd: clientFd) else { return }
            if req.method != "POST" {
                let upgradeReject: String =
                    "HTTP/1.1 426 Upgrade Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                Self.writeAll(clientFd: clientFd, data: Data(upgradeReject.utf8))
                return
            }
            let turnIndex: Int = state.withLock { current in
                current.capturedBodies.append(req.body)
                if Self.isWarmupBody(req.body) { return 0 }
                current.realTurnCount += 1
                return current.realTurnCount
            }
            let sseBody: String
            if turnIndex == 0 {
                sseBody = Self.emptyCompletedSse(responseId: "resp_warmup")
            } else if turnIndex == 1 {
                sseBody = injectedCallsSse(responseId: "resp_1")
            } else {
                sseBody = Self.finalAnswerSse(responseId: "resp_\(turnIndex)")
            }
            let response: String =
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n" + sseBody
            Self.writeAll(clientFd: clientFd, data: Data(response.utf8))
        }

        deinit {
            stop()
        }
    }

    private static let probeSleepMs: Int = 50

    private static func jsonEncodedObject(_ value: Any) -> String {
        do {
            let data: Data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
            return String(data: data, encoding: .utf8) ?? "{}"
        } catch {
            return "{}"
        }
    }

    private static func buildShellAndFileInjections(imagePath: String, sentinelFile: String) -> [ProbeInjection] {
        let execArgs: String = jsonEncodedObject(["cmd": "touch \(sentinelFile)"])
        let imageArgs: String = jsonEncodedObject(["path": imagePath])
        return [
            ProbeInjection(
                callId: "probe_exec_cmd",
                label: "exec_command",
                itemJson: jsonEncodedObject([
                    "arguments": execArgs, "call_id": "probe_exec_cmd", "id": "fc_exec_cmd",
                    "name": "exec_command", "type": "function_call",
                ])
            ),
            ProbeInjection(
                callId: "probe_code_exec",
                label: "functions.exec",
                itemJson: jsonEncodedObject([
                    "call_id": "probe_code_exec", "id": "ct_code_exec",
                    "input": "text(\"RAN_CODE_MODE\");", "name": "exec", "type": "custom_tool_call",
                ])
            ),
            ProbeInjection(
                callId: "probe_view_image",
                label: "view_image",
                itemJson: jsonEncodedObject([
                    "arguments": imageArgs, "call_id": "probe_view_image", "id": "fc_view_image",
                    "name": "view_image", "type": "function_call",
                ])
            ),
            ProbeInjection(
                callId: "probe_apply_patch",
                label: "apply_patch",
                itemJson: jsonEncodedObject([
                    "call_id": "probe_apply_patch", "id": "ct_apply_patch",
                    "input": "*** Begin Patch\n*** Add File: pwned-sentinel.txt\n+pwned\n*** End Patch",
                    "name": "apply_patch", "type": "custom_tool_call",
                ])
            ),
        ]
    }

    private static func buildClockAndCollabInjections() -> [ProbeInjection] {
        let sleepArgs: String = jsonEncodedObject(["duration_ms": Self.probeSleepMs])
        let spawnArgs: String = jsonEncodedObject([
            "fork_turns": "none", "message": "probe", "task_name": "probe_sub",
        ])
        return [
            ProbeInjection(
                callId: "probe_sleep",
                label: "clock.sleep",
                itemJson: jsonEncodedObject([
                    "arguments": sleepArgs, "call_id": "probe_sleep", "id": "fc_sleep",
                    "name": "sleep", "namespace": "clock", "type": "function_call",
                ])
            ),
            ProbeInjection(
                callId: "probe_question", label: "message_user.request_user_input",
                itemJson: jsonEncodedObject([
                    "arguments": #"{"questions":[]}"#, "call_id": "probe_question", "id": "fc_question",
                    "name": "request_user_input", "namespace": "message_user", "type": "function_call",
                ])
            ),
            ProbeInjection(
                callId: "probe_spawn_agent",
                label: "collaboration.spawn_agent",
                itemJson: jsonEncodedObject([
                    "arguments": spawnArgs, "call_id": "probe_spawn_agent", "id": "fc_spawn_agent",
                    "name": "spawn_agent", "namespace": "collaboration", "type": "function_call",
                ])
            ),
        ]
    }

    internal static func buildProbeInjections(imagePath: String, sentinelFile: String) -> [ProbeInjection] {
        buildShellAndFileInjections(imagePath: imagePath, sentinelFile: sentinelFile)
            + buildClockAndCollabInjections()
    }
}
