import SwiftUI
import UIKit

// MARK: - Page sizes

enum PageSize {
    /// A4 in PDF points (1/72 inch).
    static let a4 = CGSize(width: 595, height: 842)
    static let a4Landscape = CGSize(width: 842, height: 595)
}

// MARK: - Paper

enum PaperTemplate: String, Codable, CaseIterable, Identifiable {
    case blank, lined, narrowLined, grid, smallGrid, dotted, cornell

    var id: String { rawValue }

    var title: String {
        switch self {
        case .blank: return "Blank"
        case .lined: return "Lined"
        case .narrowLined: return "Narrow Lined"
        case .grid: return "Grid"
        case .smallGrid: return "Small Grid"
        case .dotted: return "Dotted"
        case .cornell: return "Cornell"
        }
    }
}

enum PaperColor: String, Codable, CaseIterable, Identifiable {
    case white, cream, dark

    var id: String { rawValue }

    var title: String {
        switch self {
        case .white: return "White"
        case .cream: return "Cream"
        case .dark: return "Dark"
        }
    }

    var fill: UIColor {
        switch self {
        case .white: return .white
        case .cream: return UIColor(red: 0.99, green: 0.97, blue: 0.90, alpha: 1)
        case .dark: return UIColor(white: 0.12, alpha: 1)
        }
    }

    var line: UIColor {
        switch self {
        case .white, .cream: return UIColor(red: 0.68, green: 0.79, blue: 0.90, alpha: 1)
        case .dark: return UIColor(white: 0.32, alpha: 1)
        }
    }

    var accentLine: UIColor {
        switch self {
        case .white, .cream: return UIColor(red: 0.92, green: 0.52, blue: 0.52, alpha: 1)
        case .dark: return UIColor(red: 0.60, green: 0.35, blue: 0.35, alpha: 1)
        }
    }

    var textColor: UIColor { self == .dark ? .white : .black }
    var interfaceStyle: UIUserInterfaceStyle { self == .dark ? .dark : .light }
}

enum CoverColor: String, Codable, CaseIterable, Identifiable {
    case blue, red, green, orange, purple, teal, pink, graphite

    var id: String { rawValue }

    var color: Color {
        switch self {
        case .blue: return Color(red: 0.20, green: 0.42, blue: 0.85)
        case .red: return Color(red: 0.85, green: 0.27, blue: 0.27)
        case .green: return Color(red: 0.22, green: 0.62, blue: 0.40)
        case .orange: return Color(red: 0.95, green: 0.55, blue: 0.20)
        case .purple: return Color(red: 0.55, green: 0.35, blue: 0.80)
        case .teal: return Color(red: 0.15, green: 0.60, blue: 0.65)
        case .pink: return Color(red: 0.92, green: 0.40, blue: 0.62)
        case .graphite: return Color(red: 0.30, green: 0.32, blue: 0.36)
        }
    }
}

// MARK: - Page content

enum PageBackground: Codable, Hashable {
    case template(PaperTemplate)
    case pdf(pageIndex: Int)
}

/// A text box or image placed on a page (underneath the ink).
struct PageElement: Codable, Identifiable, Hashable {
    enum Content: Codable, Hashable {
        case text(String, fontSize: Double)
        case image(fileName: String)
    }

    var id: UUID = UUID()
    var content: Content
    var x: Double
    var y: Double
    var width: Double
    var height: Double

    var frame: CGRect {
        get { CGRect(x: x, y: y, width: width, height: height) }
        set {
            x = newValue.origin.x
            y = newValue.origin.y
            width = newValue.size.width
            height = newValue.size.height
        }
    }

    static let textPadding: CGFloat = 4

    static func textFrameSize(_ text: String, fontSize: Double, maxWidth: Double) -> CGSize {
        let pad = textPadding * 2
        let rect = (text as NSString).boundingRect(
            with: CGSize(width: maxWidth - pad, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: [.font: UIFont.systemFont(ofSize: fontSize)],
            context: nil
        )
        return CGSize(width: ceil(rect.width) + pad, height: ceil(rect.height) + pad)
    }
}

struct Page: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var background: PageBackground
    var paper: PaperColor = .white
    var width: Double = PageSize.a4.width
    var height: Double = PageSize.a4.height
    var elements: [PageElement] = []
    /// Text recognized from handwriting (used for search).
    var recognizedText: String = ""
    /// Text contained in the imported PDF page (used for search).
    var pdfText: String = ""

    var size: CGSize { CGSize(width: width, height: height) }

    var template: PaperTemplate? {
        if case .template(let t) = background { return t }
        return nil
    }
}

struct Notebook: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var title: String
    var cover: CoverColor
    var folderID: UUID? = nil
    var pages: [Page]
    var hasPDF: Bool = false
    var isFavorite: Bool = false
    var created: Date = Date()
    var modified: Date = Date()
}

struct Folder: Codable, Identifiable, Hashable {
    var id: UUID = UUID()
    var name: String
}

struct SearchHit: Identifiable, Hashable {
    let notebookID: UUID
    let title: String
    let pageIndex: Int?
    let snippet: String
    var id: String { "\(notebookID.uuidString)-\(pageIndex ?? -1)" }
}
