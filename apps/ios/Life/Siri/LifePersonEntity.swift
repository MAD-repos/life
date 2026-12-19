import AppIntents
import LifeThreadState
import LifeUI
import LifeWire
import SwiftUI

// Siri's tools came with iOS 27.3's SDK: a build on an older Xcode (GitHub's runners) leaves them out.
#if canImport(AppIntents, _version: 301.2.12.2)
    /// Someone he is close to, as Siri may name and show them (`SiriLife.people`): a name, how close, the last exchange.
    /// Siri's model reads every property, so nothing else of theirs is one, and a list of them holds names alone. Never added to Spotlight.
    @available(iOS 27.3, *)
    struct LifePersonEntity: AppEntity {
        static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Person in Life")
        static let defaultQuery = LifePersonQuery()
        static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }

        /// Their ref in Life.
        let id: String
        @Property(title: "Name") var name: String
        @Property(title: "How close, and the last exchange") var standing: String?

        /// Their picture, for the card alone.
        let party: Party
        let face: CGImage?

        init(_ person: SiriPerson, face: CGImage?) {
            (id, party, self.face) = (person.party.ref, person.party, face)
            name = person.party.name
            standing = person.standing
        }

        var displayRepresentation: DisplayRepresentation {
            guard let standing else { return DisplayRepresentation(title: "\(name)") }
            return DisplayRepresentation(title: "\(name)", subtitle: "\(standing)")
        }
    }

    @available(iOS 27.3, *)
    struct LifePersonQuery: EnumerableEntityQuery {
        @Dependency private var life: LifeStore

        /// Siri picks whom he named from these.
        func allEntities() async throws -> [LifePersonEntity] {
            await SiriLife(api: life.api).people().map { LifePersonEntity($0, face: nil) }
        }

        func entities(for ids: [String]) async throws -> [LifePersonEntity] {
            if ids.count == 1 { return await [shown(ids[0])].compactMap(\.self) }
            return try await allEntities().filter { ids.contains($0.id) }
        }

        /// The one person he asks to see, with their picture.
        @MainActor
        func shown(_ ref: String) async -> LifePersonEntity? {
            guard let person = await SiriLife(api: life.api).person(ref) else { return nil }
            let pictures = life.parties.pictures
            guard let id = person.party.picture?.id else { return LifePersonEntity(person, face: nil) }
            await pictures.want([id])
            return LifePersonEntity(person, face: pictures.images[id])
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
