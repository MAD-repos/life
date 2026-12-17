import LifeUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A fresh, bounded selection for each presentation. Files and Cancel stay outside the Photos service.
struct AttachmentPhotos: View {
    let limit: Int
    let finish: ([AskAttachment]) -> Void
    @State private var selection: [PhotosPickerItem] = []
    @Environment(OutsideThreadDoor.self) private var door
    @State private var reading: Task<Void, Never>?
    @State private var problem: String?
    @State private var partial: [AskAttachment] = []

    var body: some View {
        VStack(spacing: Metrics.Spacing.s) {
            picker
            if let problem {
                Text(problem).font(.line).foregroundStyle(Palette.muted)
                if !partial.isEmpty {
                    Button("Add \(partial.count) available") { finish(partial) }
                }
            }
            HStack {
                Button(PhoneCopy.cancel) { cancel() }
                Spacer()
                Button("Choose from Files") { chooseFiles() }
                    .disabled(reading != nil)
                Spacer()
                if reading != nil {
                    Spinner(size: .small)
                } else {
                    Button(GlanceCopy.add) { loadSelection() }
                        .disabled(selection.isEmpty)
                        .accessibilityIdentifier("photos.add")
                }
            }
            .padding(.horizontal, Metrics.Spacing.l)
            .frame(minHeight: Metrics.tapTarget)
            .padding(.bottom, Metrics.Spacing.m)
        }
        .onDisappear { reading?.cancel() }
    }

    private var picker: some View {
        PhotosPicker(
            selection: $selection, maxSelectionCount: limit, selectionBehavior: .continuousAndOrdered,
            matching: .images
        ) { Text(PhoneCopy.photos) }
        .photosPickerStyle(.inline)
        .photosPickerDisabledCapabilities(.selectionActions)
        .photosPickerAccessoryVisibility(.hidden, edges: .bottom)
        .disabled(reading != nil)
        .onChange(of: selection) { clearProblem() }
    }

    private func chooseFiles() {
        door.open(
            .filesPicker(types: [.image]) { result in
                switch result {
                case .success(let urls):
                    guard urls.count <= limit else {
                        clearProblem()
                        problem = "Choose up to \(limit) images from Files."
                        return
                    }
                    load(count: urls.count) { await AskAttachment.files(at: urls) }
                case .failure:
                    clearProblem()
                    problem = "Couldn’t open those files. Choose again."
                }
            })
    }

    private func cancel() {
        reading?.cancel()
        finish([])
    }

    private func clearProblem() {
        problem = nil
        partial = []
    }

    private func loadSelection() {
        let items = Array(selection.prefix(limit))
        load(count: items.count) { await AskAttachment.photos(items) }
    }

    private func load(count: Int, read: @escaping @MainActor () async -> [AskAttachment]) {
        guard reading == nil, count > 0 else { return }
        clearProblem()
        reading = Task {
            let photos = await read()
            guard !Task.isCancelled else { return }
            reading = nil
            if photos.count == count {
                finish(photos)
            } else {
                partial = photos
                problem = "Loaded \(photos.count) of \(count). Choose again or use Files."
            }
        }
    }
}
