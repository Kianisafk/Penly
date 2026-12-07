import SwiftUI
import PencilKit
import PhotosUI

struct NotebookView: View {
    @EnvironmentObject private var store: LibraryStore
    @Environment(\.dismiss) private var dismiss

    @State private var notebook: Notebook
    @State private var index: Int
    @StateObject private var controller = CanvasController()

    @State private var showThumbnails = false
    @State private var shapeSnapping = false
    @State private var fingerDrawing = false
    @State private var editingElements = false
    @State private var selectedElement: UUID?

    @State private var showTextAlert = false
    @State private var textDraft = ""
    @State private var editingTextID: UUID?
    @State private var showPhotoPicker = false
    @State private var photoItem: PhotosPickerItem?
    @State private var exportItem: ExportItem?
    @State private var confirmDeletePage = false

    @State private var thumbnails: [UUID: UIImage] = [:]
    @State private var dirtyPages: Set<UUID> = []

    init(notebook: Notebook, startPage: Int) {
        _notebook = State(initialValue: notebook)
        _index = State(initialValue: max(0, min(startPage, notebook.pages.count - 1)))
    }

    private var page: Page { notebook.pages[index] }

    private var selected: PageElement? {
        guard let id = selectedElement else { return nil }
        return page.elements.first { $0.id == id }
    }

    var body: some View {
        NavigationStack {
            HStack(spacing: 0) {
                if showThumbnails {
                    thumbnailSidebar
                        .frame(width: 170)
                        .transition(.move(edge: .leading))
                    Divider()
                }
                PageCanvas(
                    notebookID: notebook.id,
                    page: page,
                    controller: controller,
                    shapeSnapping: shapeSnapping,
                    fingerDrawing: fingerDrawing,
                    editingElements: editingElements,
                    selectedElement: selectedElement,
                    onDrawingChanged: { drawing in
                        store.saveDrawing(drawing, notebook: notebook.id, page: page.id)
                        dirtyPages.insert(page.id)
                    },
                    onElementsChanged: { elements in
                        notebook.pages[index].elements = elements
                        persist()
                    },
                    onSelectElement: { selectedElement = $0 }
                )
                .id(page.id)
                .ignoresSafeArea(edges: .bottom)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbarContent }
        }
        .alert(editingTextID == nil ? "Add Text" : "Edit Text", isPresented: $showTextAlert) {
            TextField("Text", text: $textDraft)
            Button("Cancel", role: .cancel) {}
            Button(editingTextID == nil ? "Add" : "Save") { commitText() }
        }
        .confirmationDialog("Delete this page?", isPresented: $confirmDeletePage, titleVisibility: .visible) {
            Button("Delete Page", role: .destructive) { deletePage(at: index) }
        }
        .photosPicker(isPresented: $showPhotoPicker, selection: $photoItem, matching: .images)
        .onChange(of: photoItem) { _, item in
            guard let item else { return }
            Task { await insertPhoto(item) }
        }
        .onChange(of: editingElements) { _, editing in
            if !editing { selectedElement = nil }
        }
        .sheet(item: $exportItem) { item in
            ShareSheet(items: [item.url])
        }
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarLeading) {
            Button {
                close()
            } label: {
                Label("Library", systemImage: "chevron.backward")
                    .labelStyle(.titleAndIcon)
            }
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { showThumbnails.toggle() }
            } label: {
                Image(systemName: "sidebar.left")
            }
        }

        ToolbarItem(placement: .principal) {
            HStack(spacing: 14) {
                Button { go(to: index - 1) } label: { Image(systemName: "chevron.left") }
                    .disabled(index == 0)
                VStack(spacing: 0) {
                    Text(notebook.title).font(.headline).lineLimit(1)
                    Text("Page \(index + 1) of \(notebook.pages.count)")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Button { go(to: index + 1) } label: { Image(systemName: "chevron.right") }
                    .disabled(index >= notebook.pages.count - 1)
            }
        }

        ToolbarItemGroup(placement: .topBarTrailing) {
            if let element = selected {
                if case .text(let text, _) = element.content {
                    Button("Edit Text") {
                        editingTextID = element.id
                        textDraft = text
                        showTextAlert = true
                    }
                }
                Button(role: .destructive) { deleteSelectedElement() } label: {
                    Image(systemName: "trash")
                }
            }

            Button { controller.undo() } label: { Image(systemName: "arrow.uturn.backward") }
            Button { controller.redo() } label: { Image(systemName: "arrow.uturn.forward") }

            Toggle(isOn: $shapeSnapping) {
                Image(systemName: "square.on.circle")
            }
            .toggleStyle(.button)
            .help("Shapes: lines, rectangles and circles snap clean")

            Toggle(isOn: $editingElements) {
                Image(systemName: "hand.point.up.left")
            }
            .toggleStyle(.button)
            .help("Move, resize or delete text boxes and photos")

            Menu {
                Button {
                    editingTextID = nil
                    textDraft = ""
                    showTextAlert = true
                } label: { Label("Text Box", systemImage: "textformat") }
                Button { showPhotoPicker = true } label: { Label("Photo", systemImage: "photo") }
            } label: {
                Image(systemName: "plus.circle")
            }

            pageMenu

            Menu {
                Toggle(isOn: $fingerDrawing) { Label("Draw with Finger", systemImage: "hand.draw") }
                Button { export() } label: { Label("Export as PDF", systemImage: "square.and.arrow.up") }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
        }
    }

    private var pageMenu: some View {
        Menu {
            Section("Add Page After This One") {
                ForEach(PaperTemplate.allCases) { template in
                    Button(template.title) { addPage(template) }
                }
            }
            Button { duplicatePage() } label: { Label("Duplicate Page", systemImage: "plus.square.on.square") }
            if page.template != nil {
                Menu {
                    ForEach(PaperTemplate.allCases) { template in
                        Button(template.title) { setPaper(template: template, color: page.paper) }
                    }
                    Divider()
                    ForEach(PaperColor.allCases) { color in
                        Button(color.title) { setPaper(template: page.template ?? .blank, color: color) }
                    }
                } label: {
                    Label("Change Paper", systemImage: "doc.text")
                }
            }
            if notebook.pages.count > 1 {
                Button(role: .destructive) { confirmDeletePage = true } label: {
                    Label("Delete Page", systemImage: "trash")
                }
            }
        } label: {
            Image(systemName: "doc.badge.plus")
        }
    }

    // MARK: Thumbnails

    private var thumbnailSidebar: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 16) {
                    ForEach(Array(notebook.pages.enumerated()), id: \.element.id) { i, p in
                        Button { go(to: i) } label: {
                            VStack(spacing: 4) {
                                thumbnail(for: p)
                                    .aspectRatio(p.width / p.height, contentMode: .fit)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 3)
                                            .stroke(i == index ? Color.accentColor : Color.gray.opacity(0.3),
                                                    lineWidth: i == index ? 3 : 1)
                                    )
                                Text("\(i + 1)").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                        .id(p.id)
                        .contextMenu {
                            Button { movePage(from: i, by: -1) } label: { Label("Move Up", systemImage: "arrow.up") }
                                .disabled(i == 0)
                            Button { movePage(from: i, by: 1) } label: { Label("Move Down", systemImage: "arrow.down") }
                                .disabled(i == notebook.pages.count - 1)
                            if notebook.pages.count > 1 {
                                Button(role: .destructive) { deletePage(at: i) } label: {
                                    Label("Delete Page", systemImage: "trash")
                                }
                            }
                        }
                        .onAppear {
                            if thumbnails[p.id] == nil { renderThumbnail(p) }
                        }
                    }
                }
                .padding(14)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .onAppear { proxy.scrollTo(page.id, anchor: .center) }
            .onChange(of: index) { _, _ in
                withAnimation { proxy.scrollTo(page.id, anchor: .center) }
            }
        }
    }

    @ViewBuilder
    private func thumbnail(for p: Page) -> some View {
        if let image = thumbnails[p.id] {
            Image(uiImage: image).resizable()
        } else {
            Rectangle().fill(Color(uiColor: p.paper.fill))
        }
    }

    private func renderThumbnail(_ p: Page) {
        thumbnails[p.id] = PageRenderer.image(page: p, notebookID: notebook.id, store: store, scale: 0.35)
    }

    // MARK: Navigation

    private func go(to newIndex: Int) {
        guard notebook.pages.indices.contains(newIndex), newIndex != index else { return }
        finishEditingCurrentPage()
        selectedElement = nil
        index = newIndex
    }

    /// Updates the thumbnail and runs handwriting recognition for the page being left.
    private func finishEditingCurrentPage() {
        let current = page
        guard dirtyPages.contains(current.id) else { return }
        dirtyPages.remove(current.id)
        if showThumbnails { renderThumbnail(current) } else { thumbnails[current.id] = nil }

        let notebookID = notebook.id
        let drawing = store.loadDrawing(notebook: notebookID, page: current.id)
        Task {
            let text = await HandwritingRecognizer.recognize(drawing, pageSize: current.size)
            store.setRecognizedText(text, notebook: notebookID, page: current.id)
            if let i = notebook.pages.firstIndex(where: { $0.id == current.id }) {
                notebook.pages[i].recognizedText = text
            }
        }
    }

    private func close() {
        finishEditingCurrentPage()
        persist()
        dismiss()
    }

    private func persist() {
        store.update(notebook)
    }

    // MARK: Pages

    private func newPageSettings() -> (PaperColor, CGSize) {
        // PDF pages are followed by normal A4 pages.
        if page.template == nil { return (.white, PageSize.a4) }
        return (page.paper, page.size)
    }

    private func addPage(_ template: PaperTemplate) {
        let (paper, size) = newPageSettings()
        let newPage = Page(background: .template(template), paper: paper, width: size.width, height: size.height)
        notebook.pages.insert(newPage, at: index + 1)
        persist()
        go(to: index + 1)
    }

    private func duplicatePage() {
        var copy = page
        copy.id = UUID()
        store.copyDrawing(notebook: notebook.id, from: page.id, to: copy.id)
        notebook.pages.insert(copy, at: index + 1)
        persist()
        go(to: index + 1)
    }

    private func deletePage(at i: Int) {
        guard notebook.pages.count > 1, notebook.pages.indices.contains(i) else { return }
        let removed = notebook.pages.remove(at: i)
        store.deleteDrawing(notebook: notebook.id, page: removed.id)
        thumbnails[removed.id] = nil
        dirtyPages.remove(removed.id)
        if index >= notebook.pages.count || i < index { index = max(0, index - 1) }
        selectedElement = nil
        persist()
    }

    private func movePage(from i: Int, by offset: Int) {
        let target = i + offset
        guard notebook.pages.indices.contains(target) else { return }
        let currentID = page.id
        notebook.pages.swapAt(i, target)
        index = notebook.pages.firstIndex { $0.id == currentID } ?? index
        persist()
    }

    private func setPaper(template: PaperTemplate, color: PaperColor) {
        notebook.pages[index].background = .template(template)
        notebook.pages[index].paper = color
        thumbnails[page.id] = nil
        persist()
    }

    // MARK: Elements

    private func commitText() {
        let text = textDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        let maxWidth = page.width * 0.75

        if let id = editingTextID,
           let i = notebook.pages[index].elements.firstIndex(where: { $0.id == id }),
           case .text(_, let fontSize) = notebook.pages[index].elements[i].content {
            let size = PageElement.textFrameSize(text, fontSize: fontSize, maxWidth: maxWidth)
            notebook.pages[index].elements[i].content = .text(text, fontSize: fontSize)
            notebook.pages[index].elements[i].width = size.width
            notebook.pages[index].elements[i].height = size.height
        } else {
            let fontSize = 20.0
            let size = PageElement.textFrameSize(text, fontSize: fontSize, maxWidth: maxWidth)
            let element = PageElement(content: .text(text, fontSize: fontSize),
                                      x: (page.width - size.width) / 2, y: page.height * 0.3,
                                      width: size.width, height: size.height)
            notebook.pages[index].elements.append(element)
            editingElements = true
            selectedElement = element.id
        }
        editingTextID = nil
        persist()
    }

    private func insertPhoto(_ item: PhotosPickerItem) async {
        defer { photoItem = nil }
        guard let data = try? await item.loadTransferable(type: Data.self),
              let name = store.saveImage(data, notebook: notebook.id),
              let image = store.image(notebook: notebook.id, name: name) else { return }
        let maxWidth = page.width * 0.6
        let maxHeight = page.height * 0.5
        let scale = min(maxWidth / image.size.width, maxHeight / image.size.height, 1)
        let w = image.size.width * scale
        let h = image.size.height * scale
        let element = PageElement(content: .image(fileName: name),
                                  x: (page.width - w) / 2, y: (page.height - h) / 2, width: w, height: h)
        notebook.pages[index].elements.append(element)
        editingElements = true
        selectedElement = element.id
        persist()
    }

    private func deleteSelectedElement() {
        guard let id = selectedElement else { return }
        notebook.pages[index].elements.removeAll { $0.id == id }
        selectedElement = nil
        persist()
    }

    // MARK: Export

    private func export() {
        finishEditingCurrentPage()
        persist()
        if let url = PageRenderer.exportPDF(notebook: notebook, store: store) {
            exportItem = ExportItem(url: url)
        }
    }
}

struct ExportItem: Identifiable {
    let id = UUID()
    let url: URL
}

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }

    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
