import SwiftUI
import PencilKit
import PDFKit

/// Owns all notebooks and folders and stores them on the iPad.
///
/// Layout on disk (in the app's Documents folder):
///   Penly/library.json                 – folders, notebooks, page metadata
///   Penly/<notebookID>/<pageID>.drawing – the ink of each page
///   Penly/<notebookID>/source.pdf      – imported PDF (if any)
///   Penly/<notebookID>/<image>.jpg     – inserted photos
@MainActor
final class LibraryStore: ObservableObject {
    @Published private(set) var folders: [Folder] = []
    @Published private(set) var notebooks: [Notebook] = []

    let root: URL
    private var libraryURL: URL { root.appendingPathComponent("library.json") }
    private var pdfCache: [UUID: PDFDocument] = [:]
    private let imageCache = NSCache<NSString, UIImage>()

    private struct Snapshot: Codable {
        var folders: [Folder]
        var notebooks: [Notebook]
    }

    enum StoreError: LocalizedError {
        case unreadablePDF
        var errorDescription: String? { "This PDF could not be opened." }
    }

    init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        root = docs.appendingPathComponent("Penly", isDirectory: true)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        load()
    }

    // MARK: Persistence

    private func load() {
        guard let data = try? Data(contentsOf: libraryURL),
              let snapshot = try? JSONDecoder().decode(Snapshot.self, from: data) else { return }
        folders = snapshot.folders
        notebooks = snapshot.notebooks
    }

    func save() {
        let snapshot = Snapshot(folders: folders, notebooks: notebooks)
        if let data = try? JSONEncoder().encode(snapshot) {
            try? data.write(to: libraryURL, options: .atomic)
        }
    }

    // MARK: Files

    private func folderURL(for notebookID: UUID) -> URL {
        root.appendingPathComponent(notebookID.uuidString, isDirectory: true)
    }

    private func directory(for notebookID: UUID) -> URL {
        let url = folderURL(for: notebookID)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private func drawingURL(notebook: UUID, page: UUID) -> URL {
        directory(for: notebook).appendingPathComponent("\(page.uuidString).drawing")
    }

    private func pdfURL(notebook: UUID) -> URL {
        directory(for: notebook).appendingPathComponent("source.pdf")
    }

    func loadDrawing(notebook: UUID, page: UUID) -> PKDrawing {
        guard let data = try? Data(contentsOf: drawingURL(notebook: notebook, page: page)),
              let drawing = try? PKDrawing(data: data) else { return PKDrawing() }
        return drawing
    }

    func saveDrawing(_ drawing: PKDrawing, notebook: UUID, page: UUID) {
        try? drawing.dataRepresentation().write(to: drawingURL(notebook: notebook, page: page), options: .atomic)
    }

    func copyDrawing(notebook: UUID, from: UUID, to: UUID) {
        let src = drawingURL(notebook: notebook, page: from)
        let dst = drawingURL(notebook: notebook, page: to)
        try? FileManager.default.copyItem(at: src, to: dst)
    }

    func deleteDrawing(notebook: UUID, page: UUID) {
        try? FileManager.default.removeItem(at: drawingURL(notebook: notebook, page: page))
    }

    func pdfDocument(for notebookID: UUID) -> PDFDocument? {
        if let doc = pdfCache[notebookID] { return doc }
        guard let doc = PDFDocument(url: pdfURL(notebook: notebookID)) else { return nil }
        pdfCache[notebookID] = doc
        return doc
    }

    /// Saves a photo (downscaled) into the notebook folder and returns its file name.
    func saveImage(_ data: Data, notebook: UUID) -> String? {
        guard let image = UIImage(data: data) else { return nil }
        let maxSide: CGFloat = 2000
        let scale = min(1, maxSide / max(image.size.width, image.size.height))
        let target = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        guard let jpeg = resized.jpegData(compressionQuality: 0.85) else { return nil }
        let name = "\(UUID().uuidString).jpg"
        do {
            try jpeg.write(to: directory(for: notebook).appendingPathComponent(name), options: .atomic)
            return name
        } catch {
            return nil
        }
    }

    func image(notebook: UUID, name: String) -> UIImage? {
        let key = "\(notebook.uuidString)/\(name)" as NSString
        if let cached = imageCache.object(forKey: key) { return cached }
        guard let image = UIImage(contentsOfFile: directory(for: notebook).appendingPathComponent(name).path) else { return nil }
        imageCache.setObject(image, forKey: key)
        return image
    }

    // MARK: Notebooks

    func notebook(_ id: UUID) -> Notebook? {
        notebooks.first { $0.id == id }
    }

    @discardableResult
    func createNotebook(title: String, cover: CoverColor, template: PaperTemplate,
                        paper: PaperColor, landscape: Bool, folderID: UUID?) -> Notebook {
        let size = landscape ? PageSize.a4Landscape : PageSize.a4
        let page = Page(background: .template(template), paper: paper, width: size.width, height: size.height)
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let notebook = Notebook(title: trimmed.isEmpty ? "Untitled" : trimmed, cover: cover,
                                folderID: folderID, pages: [page])
        notebooks.insert(notebook, at: 0)
        save()
        return notebook
    }

    @discardableResult
    func importPDF(from url: URL, folderID: UUID?) throws -> Notebook {
        let accessing = url.startAccessingSecurityScopedResource()
        defer { if accessing { url.stopAccessingSecurityScopedResource() } }

        let data = try Data(contentsOf: url)
        guard let document = PDFDocument(data: data), document.pageCount > 0 else {
            throw StoreError.unreadablePDF
        }

        var notebook = Notebook(title: url.deletingPathExtension().lastPathComponent,
                                cover: CoverColor.allCases.randomElement() ?? .blue,
                                folderID: folderID, pages: [], hasPDF: true)
        try data.write(to: pdfURL(notebook: notebook.id), options: .atomic)

        for index in 0..<document.pageCount {
            guard let pdfPage = document.page(at: index) else { continue }
            var size = pdfPage.bounds(for: .cropBox).size
            if pdfPage.rotation % 180 != 0 {
                size = CGSize(width: size.height, height: size.width)
            }
            notebook.pages.append(Page(background: .pdf(pageIndex: index),
                                       width: size.width, height: size.height,
                                       pdfText: pdfPage.string ?? ""))
        }

        notebooks.insert(notebook, at: 0)
        save()
        return notebook
    }

    func update(_ notebook: Notebook) {
        guard let i = notebooks.firstIndex(where: { $0.id == notebook.id }) else { return }
        var updated = notebook
        updated.modified = Date()
        notebooks[i] = updated
        save()
    }

    private func mutate(_ id: UUID, _ change: (inout Notebook) -> Void) {
        guard let i = notebooks.firstIndex(where: { $0.id == id }) else { return }
        change(&notebooks[i])
        save()
    }

    func rename(_ id: UUID, to title: String) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        mutate(id) { $0.title = trimmed }
    }

    func setCover(_ id: UUID, _ cover: CoverColor) { mutate(id) { $0.cover = cover } }
    func toggleFavorite(_ id: UUID) { mutate(id) { $0.isFavorite.toggle() } }
    func move(_ id: UUID, to folderID: UUID?) { mutate(id) { $0.folderID = folderID } }

    func setRecognizedText(_ text: String, notebook: UUID, page: UUID) {
        mutate(notebook) { nb in
            if let i = nb.pages.firstIndex(where: { $0.id == page }) {
                nb.pages[i].recognizedText = text
            }
        }
    }

    func duplicate(_ id: UUID) {
        guard var copy = notebook(id) else { return }
        copy.id = UUID()
        copy.title += " Copy"
        copy.created = Date()
        copy.modified = Date()
        try? FileManager.default.copyItem(at: folderURL(for: id), to: folderURL(for: copy.id))
        notebooks.insert(copy, at: 0)
        save()
    }

    func delete(_ id: UUID) {
        notebooks.removeAll { $0.id == id }
        pdfCache[id] = nil
        try? FileManager.default.removeItem(at: folderURL(for: id))
        save()
    }

    // MARK: Folders

    func addFolder(named name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        folders.append(Folder(name: trimmed))
        save()
    }

    func renameFolder(_ id: UUID, to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let i = folders.firstIndex(where: { $0.id == id }) else { return }
        folders[i].name = trimmed
        save()
    }

    /// Deletes the folder; its notebooks are kept and moved back to "All Notebooks".
    func deleteFolder(_ id: UUID) {
        folders.removeAll { $0.id == id }
        for i in notebooks.indices where notebooks[i].folderID == id {
            notebooks[i].folderID = nil
        }
        save()
    }

    // MARK: Search

    func search(_ query: String) -> [SearchHit] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return [] }
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        var hits: [SearchHit] = []

        for notebook in notebooks {
            if notebook.title.range(of: q, options: options) != nil {
                hits.append(SearchHit(notebookID: notebook.id, title: notebook.title, pageIndex: nil, snippet: ""))
            }
            for (index, page) in notebook.pages.enumerated() {
                let text = page.recognizedText + "\n" + page.pdfText
                guard let range = text.range(of: q, options: options) else { continue }
                let line = text[text.lineRange(for: range)].trimmingCharacters(in: .whitespacesAndNewlines)
                hits.append(SearchHit(notebookID: notebook.id, title: notebook.title,
                                      pageIndex: index, snippet: String(line.prefix(140))))
            }
        }
        return hits
    }
}
