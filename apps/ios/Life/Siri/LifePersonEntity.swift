import AppIntents
import LifeThreadState
import LifeUI
import LifeWire
import SwiftUI

// Siri's tools came with iOS 27.3's SDK: a build on an older Xcode (GitHub's runners) leaves them out.
#if canImport(AppIntents, _version: 301.2.12.2)
    /// Someone he is close to, as Siri may name and show them (`SiriLife.people`): a name, how close, the last exchange.
    /// Siri's model reads every property, so nothing else of theirs is one. Never added to Spotlight.
    @available(iOS 27.3, *)
    struct LifePersonEntity: AppEntity {
        static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Person in Life")
        static let defaultQuery = LifePersonQuery()
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

        /// Their ref in Life.
        let id: String
        @Property(title: "Name") var name: String
        @Property(title: "How close, and the last exchange") var standing: String?

        /// Their picture, for the card alone.
        let party: Party
        let face: CGImage?

        init(_ row: PersonRow, face: CGImage?) {
            (id, party, self.face) = (row.id, row.party, face)
            name = row.party.name
            standing = row.standing()
        }

        var displayRepresentation: DisplayRepresentation {
            guard let standing else { return DisplayRepresentation(title: "\(name)") }
            return DisplayRepresentation(title: "\(name)", subtitle: "\(standing)")
        }
    }

    @available(iOS 27.3, *)
    struct LifePersonQuery: EnumerableEntityQuery {
        @Dependency private var life: LifeStore

        func allEntities() async throws -> [LifePersonEntity] { await people { _ in true } }

        func entities(for ids: [String]) async throws -> [LifePersonEntity] { await people { ids.contains($0.id) } }

        @MainActor
        private func people(where isWanted: (PersonRow) -> Bool) async -> [LifePersonEntity] {
            let rows = await SiriLife(api: life.api).people().filter(isWanted)
            let pictures = life.parties.pictures
            // One person is about to be shown; a whole list only names them.
            if rows.count == 1 { await pictures.want(rows.compactMap(\.party.picture?.id)) }
            return rows.map { row in
                LifePersonEntity(row, face: (row.party.picture?.id).flatMap { pictures.images[$0] })
            }
        }
    }

    @available(iOS 27.3, *)
    extension LifePersonEntity: SnippetRepresentableEntity {
        static var snippet: some Snippet {
            CardSnippet(supportedFamilies: [.standard, .compact]) { person, _ in
                LifePersonCard(party: person.party, standing: person.standing, face: person.face)
                    .containerBackground(for: .cardSnippet) { Palette.card }
            }
        }
    }

    /// The card: their face, their name, then how close and the last exchange.
    private struct LifePersonCard: View {
        let party: Party
        let standing: String?
        let face: CGImage?

        var body: some View {
            HStack(spacing: Metrics.Spacing.m) {
                Face(party: party, size: Metrics.askDisc)
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                    Text(party.name).font(.rowTitle).foregroundStyle(Palette.fg)
                    if let standing {
                        Text(standing).font(.line).foregroundStyle(Palette.muted)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(Metrics.Spacing.l)
            .environment(\.facePictures, pictures)
            .accessibilityElement(children: .combine)
        }

        private var pictures: [String: CGImage] {
            guard let id = party.picture?.id, let face else { return [:] }
            return [id: face]
        }
    }

    #if DEBUG
        #Preview {
            LifePersonCard(party: .owner, standing: "Close · last exchange Tue 17 Nov", face: nil)
                .background(Palette.card)
        }
    #endif
#endif
