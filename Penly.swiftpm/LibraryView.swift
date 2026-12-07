import SwiftUI
import UniformTypeIdentifiers

struct OpenRequest: Identifiable {
    let id = UUID()
    let notebookID: UUID
    let page: Int
}

struct LibraryView: View {
    @EnvironmentObject private var store: LibraryStore

    enum SidebarItem: Hashable {
        case all, favorites, folder(UUID)
    }

    @State private var selection: SidebarItem? = .all
    @State private var search = ""
    @State private var openRequest: OpenRequest?
    @State private var showNewNotebook = false
    @State private var showImporter = false
    @State private var importError: String?

    @State private var renamingNotebook: Notebook?
    @State private var deletingNotebook: Notebook?
    @State private var renameText = ""

    @State private var showNewFolder = false
    @State private var renamingFolder: Folder?
    @State private var folderName = ""

    private var currentFolderID: UUID? {
        if case .folder(let id) = selection { return id }
        return nil
    }

    private var title: String {
        switch selection ?? .all {
        case .all: return "All Notebooks"
        case .favorites: return "Favorites"
        case .folder(let id): return store.folders.first { $0.id == id }?.name ?? "Folder"
        }
    }

    private var visibleNotebooks: [Notebook] {
        let list: [Notebook]
        switch selection ?? .all {
        case .all: list = store.notebooks
        case .favorites: list = store.notebooks.filter(\.isFavorite)
        case .folder(let id): list = store.notebooks.filter { $0.folderID == id }
        }
        return list.sorted { $0.modified > $1.modified }
    }

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            NavigationStack {
                Group {
                    if search.trimmingCharacters(in: .whitespaces).isEmpty {
                        notebookGrid
                    } else {
                        searchResults
                    }
                }
                .navigationTitle(title)
                .searchable(text: $search, prompt: "Search titles, PDFs and handwriting")
                .toolbar {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        Button { showImporter = true } label: {
                            Label("Import PDF", systemImage: "square.and.arrow.down")
                        }
                        Button { showNewNotebook = true } label: {
                            Label("New Notebook", systemImage: "plus")
                        }
                    }
                }
            }
        }
        .fullScreenCover(item: $openRequest) { request in
            if let notebook = store.notebook(request.notebookID) {
                NotebookView(notebook: notebook, startPage: request.page)
                    .environmentObject(store)
            }
        }
        .sheet(isPresented: $showNewNotebook) {
            NewNotebookSheet { title, cover, template, paper, landscape in
                let notebook = store.createNotebook(title: title, cover: cover, template: template,
                                                    paper: paper, landscape: landscape, folderID: currentFolderID)
                openRequest = OpenRequest(notebookID: notebook.id, page: 0)
            }
        }
        .fileImporter(isPresented: $showImporter, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls):
                for url in urls {
                    do {
                        try store.importPDF(from: url, folderID: currentFolderID)
                    } catch {
                        importError = "\(url.lastPathComponent): \(error.localizedDescription)"
                    }
                }
            case .failure(let error):
                importError = error.localizedDescription
            }
        }
        .alert("Import failed", isPresented: Binding(get: { importError != nil }, set: { if !$0 { importError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(importError ?? "")
        }
        .alert("Rename Notebook", isPresented: Binding(get: { renamingNotebook != nil }, set: { if !$0 { renamingNotebook = nil } })) {
            TextField("Title", text: $renameText)
            Button("Cancel", role: .cancel) {}
            Button("Rename") {
                if let notebook = renamingNotebook { store.rename(notebook.id, to: renameText) }
            }
        }
        .confirmationDialog("Delete \"\(deletingNotebook?.title ?? "")\"?",
                            isPresented: Binding(get: { deletingNotebook != nil }, set: { if !$0 { deletingNotebook = nil } }),
                            titleVisibility: .visible) {
            Button("Delete Notebook", role: .destructive) {
                if let notebook = deletingNotebook { store.delete(notebook.id) }
            }
        } message: {
            Text("All pages and handwriting in this notebook will be deleted.")
        }
        .alert(renamingFolder == nil ? "New Folder" : "Rename Folder",
               isPresented: Binding(get: { showNewFolder || renamingFolder != nil },
                                    set: { if !$0 { showNewFolder = false; renamingFolder = nil } })) {
            TextField("Name", text: $folderName)
            Button("Cancel", role: .cancel) {}
            Button(renamingFolder == nil ? "Create" : "Rename") {
                if let folder = renamingFolder {
                    store.renameFolder(folder.id, to: folderName)
                } else {
                    store.addFolder(named: folderName)
                }
            }
        }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        List(selection: $selection) {
            Section {
                Label("All Notebooks", systemImage: "books.vertical").tag(SidebarItem.all)
                Label("Favorites", systemImage: "star").tag(SidebarItem.favorites)
            }
            Section("Folders") {
                ForEach(store.folders) { folder in
                    Label(folder.name, systemImage: "folder")
                        .tag(SidebarItem.folder(folder.id))
                        .contextMenu {
                            Button {
                                folderName = folder.name
                                renamingFolder = folder
                            } label: { Label("Rename", systemImage: "pencil") }
                            Button(role: .destructive) {
                                if selection == .folder(folder.id) { selection = .all }
                                store.deleteFolder(folder.id)
                            } label: { Label("Delete Folder (keeps notebooks)", systemImage: "trash") }
                        }
                }
                Button {
                    folderName = ""
                    showNewFolder = true
                } label: {
                    Label("New Folder", systemImage: "folder.badge.plus")
                }
            }
        }
        .navigationTitle("Penly")
    }

    // MARK: Grid

    private var notebookGrid: some View {
        ScrollView {
            if visibleNotebooks.isEmpty {
                ContentUnavailableView {
                    Label("No Notebooks", systemImage: "book.closed")
                } description: {
                    Text("Create a notebook or import a PDF to start writing.")
                } actions: {
                    Button("New Notebook") { showNewNotebook = true }
                        .buttonStyle(.borderedProminent)
                }
                .padding(.top, 80)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150, maximum: 190), spacing: 28)], spacing: 28) {
                    ForEach(visibleNotebooks) { notebook in
                        NotebookCoverView(notebook: notebook)
                            .onTapGesture {
                                openRequest = OpenRequest(notebookID: notebook.id, page: 0)
                            }
                            .contextMenu { notebookMenu(notebook) }
                    }
                }
                .padding(28)
            }
        }
    }

    @ViewBuilder
    private func notebookMenu(_ notebook: Notebook) -> some View {
        Button { store.toggleFavorite(notebook.id) } label: {
            Label(notebook.isFavorite ? "Remove from Favorites" : "Add to Favorites",
                  systemImage: notebook.isFavorite ? "star.slash" : "star")
        }
        Button {
            renameText = notebook.title
            renamingNotebook = notebook
        } label: { Label("Rename", systemImage: "pencil") }
        Menu {
            ForEach(CoverColor.allCases) { cover in
                Button(cover.rawValue.capitalized) { store.setCover(notebook.id, cover) }
            }
        } label: { Label("Cover Color", systemImage: "paintpalette") }
        Menu {
            Button("No Folder") { store.move(notebook.id, to: nil) }
            ForEach(store.folders) { folder in
                Button(folder.name) { store.move(notebook.id, to: folder.id) }
            }
        } label: { Label("Move to Folder", systemImage: "folder") }
        Button { store.duplicate(notebook.id) } label: { Label("Duplicate", systemImage: "plus.square.on.square") }
        Divider()
        Button(role: .destructive) { deletingNotebook = notebook } label: {
            Label("Delete", systemImage: "trash")
        }
    }

    // MARK: Search

    private var searchResults: some View {
        let hits = store.search(search)
        return List {
            if hits.isEmpty {
                Text("No results for \"\(search)\"").foregroundStyle(.secondary)
            }
            ForEach(hits) { hit in
                Button {
                    openRequest = OpenRequest(notebookID: hit.notebookID, page: hit.pageIndex ?? 0)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(hit.title).font(.headline)
                        if let page = hit.pageIndex {
                            Text("Page \(page + 1)").font(.caption).foregroundStyle(.secondary)
                            Text(hit.snippet).font(.subheadline).lineLimit(2)
                        } else {
                            Text("Notebook title").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: - Cover

struct NotebookCoverView: View {
    let notebook: Notebook

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 10)
                    .fill(notebook.cover.color.gradient)
                Rectangle()
                    .fill(.black.opacity(0.18))
                    .frame(width: 12)
                VStack(alignment: .leading, spacing: 6) {
                    Text(notebook.title)
                        .font(.headline)
                        .foregroundStyle(.white)
                        .lineLimit(3)
                    Spacer()
                    if notebook.hasPDF {
                        Image(systemName: "doc.richtext")
                            .foregroundStyle(.white.opacity(0.85))
                    }
                }
                .padding(.leading, 24)
                .padding([.top, .trailing, .bottom], 12)
            }
            .aspectRatio(0.75, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .shadow(color: .black.opacity(0.2), radius: 4, y: 2)

            HStack(spacing: 4) {
                Text(notebook.title).font(.subheadline.weight(.medium)).lineLimit(1)
                if notebook.isFavorite {
                    Image(systemName: "star.fill").font(.caption).foregroundStyle(.yellow)
                }
            }
            Text("\(notebook.pages.count) \(notebook.pages.count == 1 ? "page" : "pages") · \(notebook.modified.formatted(date: .abbreviated, time: .omitted))")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .contentShape(Rectangle())
    }
}

// MARK: - New notebook

struct NewNotebookSheet: View {
    @Environment(\.dismiss) private var dismiss
    var onCreate: (String, CoverColor, PaperTemplate, PaperColor, Bool) -> Void

    @State private var title = ""
    @State private var cover: CoverColor = .blue
    @State private var template: PaperTemplate = .lined
    @State private var paper: PaperColor = .white
    @State private var landscape = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Title") {
                    TextField("e.g. Biology", text: $title)
                }
                Section("Cover") {
                    HStack(spacing: 12) {
                        ForEach(CoverColor.allCases) { color in
                            Circle()
                                .fill(color.color)
                                .frame(width: 32, height: 32)
                                .overlay(Circle().stroke(Color.primary, lineWidth: cover == color ? 3 : 0).padding(-4))
                                .onTapGesture { cover = color }
                        }
                    }
                    .padding(.vertical, 6)
                }
                Section("Paper") {
                    Picker("Color", selection: $paper) {
                        ForEach(PaperColor.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    Picker("Orientation", selection: $landscape) {
                        Text("Portrait").tag(false)
                        Text("Landscape").tag(true)
                    }
                    .pickerStyle(.segmented)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 16) {
                            ForEach(PaperTemplate.allCases) { option in
                                VStack(spacing: 6) {
                                    Image(uiImage: TemplateDrawer.preview(option, paper: paper, landscape: landscape))
                                        .resizable()
                                        .aspectRatio(contentMode: .fit)
                                        .frame(height: 130)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 2)
                                                .stroke(template == option ? Color.accentColor : Color.gray.opacity(0.4),
                                                        lineWidth: template == option ? 3 : 1)
                                        )
                                    Text(option.title).font(.caption)
                                }
                                .onTapGesture { template = option }
                            }
                        }
                        .padding(.vertical, 8)
                    }
                }
            }
            .navigationTitle("New Notebook")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        onCreate(title, cover, template, paper, landscape)
                        dismiss()
                    }
                }
            }
        }
    }
}
