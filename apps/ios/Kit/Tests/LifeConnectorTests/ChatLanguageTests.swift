import Foundation
import LifeWire
import Testing

// The chat's language: the most common of theirs, else Life's; and whether it is translated, by the server's one table.

@Test func theChatsLanguageIsTheMostCommonOfTheirsElseLifes() {
    let thai: [String] = ["สวัสดีครับ วันนี้เป็นอย่างไรบ้าง", "ขอบคุณมากครับ เจอกันพรุ่งนี้"]
    #expect(ChatLanguage.of(theirs: thai + ["Bonjour, comment vas-tu ce matin ?"], languages: ["fr"]) == "th")
    #expect(ChatLanguage.of(theirs: ["ok", "👍"], languages: ["fr"]) == "fr")
    #expect(ChatLanguage.of(theirs: [], languages: nil) == nil)
}

/// Case `language-rule-one-table`: the phone's rule reads the server's table (`memory/languages.ts` reads the same).
@Test func whatIsTranslatedIsTheServersOneTable() throws {
    struct Table: Decodable {
        let ownerLanguages: [String]?
        let cases: [[Case]]
        enum Case: Decodable {
            case language(String), translated(Bool)
            init(from decoder: any Decoder) throws {
                let c: any SingleValueDecodingContainer = try decoder.singleValueContainer()
                self =
                    if let b = try? c.decode(Bool.self) { .translated(b) } else { .language(try c.decode(String.self)) }
            }
        }
    }
    let tables: [Table] = try JSONDecoder().decode([Table].self, from: Data(wireText("life/language-rule.json").utf8))
    for table in tables {
        for one in table.cases {
            guard case .language(let language) = one[0], case .translated(let expected) = one[1] else { continue }
            #expect(ChatLanguage.isTranslated(language, owner: table.ownerLanguages) == expected, "\(language)")
        }
    }
}
