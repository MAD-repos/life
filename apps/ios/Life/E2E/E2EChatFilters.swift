#if DEBUG
    import Foundation
    import Synchronization

    /// His chat filters in the fake Life: its changes (`change_local_chat_state {filter}`) and "Keep in my list" held until the
    /// app ends, and every `read_chat_list` after them answered with what now holds. What the filters catch is the step's
    /// `read_chat_list.filter` fixture, a list of chats each with its `caught`.
    internal nonisolated enum E2EChatFilters {
        private struct Held {
            var filters: [[String: String]] = [["id": "cf_ads", "words": "Ads, promotions and marketing"]]
            var off: Set<String> = []
            var kept: Set<String> = []
        }
        private static let held = Mutex(Held())

        /// A filter's change or a caught chat's Keep, answered as Life does; nil: another write.
        internal static func write(_ arguments: [String: Any]) -> [String: Any]? {
            if let change = arguments["filter"] as? [String: Any] {
                return ["marks": [["scope": "list", "filters": changed(by: change)]]]
            }
            guard arguments["archived"] as? Bool == false, let chats = arguments["chats"] as? [[String: Any]] else {
                return nil
            }
            let refs = chats.compactMap { $0["chat"] as? String }
            held.withLock { $0.kept.formUnion(refs) }
            return ["marks": refs.map { ["scope": $0, "archived": false] }]
        }

        private static func changed(by change: [String: Any]) -> [[String: Any]] {
            held.withLock { now in
                let id = change["id"] as? String ?? "cf_\(now.filters.count)"
                let at = now.filters.firstIndex { $0["id"] == id }
                if change["remove"] as? Bool == true { now.filters.removeAll { $0["id"] == id } }
                if let words = change["words"] as? String {
                    if let at {
                        now.filters[at]["words"] = words
                    } else {
                        now.filters.append(["id": id, "words": words])
                    }
                }
                switch change["on"] as? Bool {
                case true?: now.off.remove(id)
                case false?: now.off.insert(id)
                case nil: break
                }
                return now.filters.map { listed($0, off: now.off) }
            }
        }

        private static func listed(_ filter: [String: String], off: Set<String>) -> [String: Any] {
            ["id": filter["id"] ?? "", "on": !off.contains(filter["id"] ?? ""), "words": filter["words"] ?? ""]
        }

        /// `list` as his filters leave it: each with its count, and the chats `filter` keeps out when asked for one.
        internal static func applied(to list: [String: Any], caught: [[String: Any]], filter: String?) -> [String: Any]
        {
            let now = held.withLock { $0 }
            let on = now.filters.compactMap { $0["id"] }.filter { !now.off.contains($0) }
            let out = caught.filter { !now.kept.contains($0["ref"] as? String ?? "") }
            func chats(of id: String) -> [[String: Any]] {
                !on.contains(id)
                    ? []
                    : out.filter { ($0["caught"] as? [[String: Any]] ?? []).contains { $0["filter"] as? String == id } }
            }
            var list = list
            list["filters"] = now.filters.map { filter in
                listed(filter, off: now.off).merging(["caught": chats(of: filter["id"] ?? "").count, "toRead": 0]) {
                    $1
                }
            }
            if let filter { list["chats"] = chats(of: filter) }
            return list
        }
    }
#endif
