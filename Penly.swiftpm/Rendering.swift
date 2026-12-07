import UIKit
import PencilKit
import PDFKit
import Vision

// MARK: - Paper templates

enum TemplateDrawer {
    /// Draws a paper template. The context must be in page coordinates.
    static func draw(_ template: PaperTemplate, paper: PaperColor, size: CGSize, in ctx: CGContext) {
        let w = size.width, h = size.height
        ctx.setFillColor(paper.fill.cgColor)
        ctx.fill(CGRect(origin: .zero, size: size))
        ctx.setStrokeColor(paper.line.cgColor)
        ctx.setLineWidth(0.6)

        func hLine(_ y: CGFloat, from x0: CGFloat = 0, to x1: CGFloat? = nil) {
            ctx.move(to: CGPoint(x: x0, y: y))
            ctx.addLine(to: CGPoint(x: x1 ?? w, y: y))
        }
        func vLine(_ x: CGFloat, from y0: CGFloat = 0, to y1: CGFloat? = nil) {
            ctx.move(to: CGPoint(x: x, y: y0))
            ctx.addLine(to: CGPoint(x: x, y: y1 ?? h))
        }

        switch template {
        case .blank:
            break

        case .lined, .narrowLined:
            let spacing: CGFloat = template == .lined ? 28 : 21
            var y: CGFloat = 76
            while y < h - 24 { hLine(y); y += spacing }
            ctx.strokePath()
            ctx.setStrokeColor(paper.accentLine.cgColor)
            vLine(64)
            ctx.strokePath()

        case .grid, .smallGrid:
            let spacing: CGFloat = template == .grid ? 20 : 12
            var x = spacing
            while x < w { vLine(x); x += spacing }
            var y = spacing
            while y < h { hLine(y); y += spacing }
            ctx.strokePath()

        case .dotted:
            ctx.setFillColor(paper.line.cgColor)
            let spacing: CGFloat = 20
            let r: CGFloat = 1.0
            var y = spacing
            while y < h {
                var x = spacing
                while x < w {
                    ctx.fillEllipse(in: CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2))
                    x += spacing
                }
                y += spacing
            }

        case .cornell:
            let header: CGFloat = 96
            let cue: CGFloat = min(170, w * 0.28)
            let summary: CGFloat = h - 150
            var y = header + 28
            while y < summary - 4 { hLine(y, from: cue); y += 28 }
            ctx.strokePath()
            ctx.setStrokeColor(paper.accentLine.cgColor)
            ctx.setLineWidth(1.2)
            hLine(header)
            hLine(summary)
            vLine(cue, from: header, to: summary)
            ctx.strokePath()
        }
    }

    static func preview(_ template: PaperTemplate, paper: PaperColor, landscape: Bool = false) -> UIImage {
        let size = landscape ? PageSize.a4Landscape : PageSize.a4
        let format = UIGraphicsImageRendererFormat()
        format.scale = 0.35
        return UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            draw(template, paper: paper, size: size, in: ctx.cgContext)
        }
    }
}

// MARK: - Rendering whole pages (thumbnails + PDF export)

@MainActor
enum PageRenderer {
    static func draw(page: Page, notebookID: UUID, store: LibraryStore, in ctx: CGContext, scale: CGFloat) {
        let rect = CGRect(origin: .zero, size: page.size)

        switch page.background {
        case .template(let template):
            TemplateDrawer.draw(template, paper: page.paper, size: page.size, in: ctx)
        case .pdf(let index):
            ctx.setFillColor(UIColor.white.cgColor)
            ctx.fill(rect)
            if let pdfPage = store.pdfDocument(for: notebookID)?.page(at: index) {
                let target = CGSize(width: page.width * scale, height: page.height * scale)
                pdfPage.thumbnail(of: target, for: .cropBox).draw(in: rect)
            }
        }

        for element in page.elements {
            switch element.content {
            case .image(let name):
                store.image(notebook: notebookID, name: name)?.draw(in: element.frame)
            case .text(let text, let fontSize):
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: UIFont.systemFont(ofSize: fontSize),
                    .foregroundColor: page.paper.textColor
                ]
                let pad = PageElement.textPadding
                (text as NSString).draw(in: element.frame.insetBy(dx: pad, dy: pad), withAttributes: attributes)
            }
        }

        let drawing = store.loadDrawing(notebook: notebookID, page: page.id)
        var ink = UIImage()
        UITraitCollection(userInterfaceStyle: page.paper.interfaceStyle).performAsCurrent {
            ink = drawing.image(from: rect, scale: scale)
        }
        ink.draw(in: rect)
    }

    static func image(page: Page, notebookID: UUID, store: LibraryStore, scale: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = scale
        format.opaque = true
        return UIGraphicsImageRenderer(size: page.size, format: format).image { ctx in
            draw(page: page, notebookID: notebookID, store: store, in: ctx.cgContext, scale: scale)
        }
    }

    static func exportPDF(notebook: Notebook, store: LibraryStore) -> URL? {
        let safeName = notebook.title
            .components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>"))
            .joined(separator: "-")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(safeName).pdf")
        let firstSize = notebook.pages.first?.size ?? PageSize.a4
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: firstSize))
        do {
            try renderer.writePDF(to: url) { ctx in
                for page in notebook.pages {
                    ctx.beginPage(withBounds: CGRect(origin: .zero, size: page.size), pageInfo: [:])
                    draw(page: page, notebookID: notebook.id, store: store, in: ctx.cgContext, scale: 3)
                }
            }
            return url
        } catch {
            return nil
        }
    }
}

// MARK: - Handwriting recognition (on-device, for search)

enum HandwritingRecognizer {
    @MainActor
    static func recognize(_ drawing: PKDrawing, pageSize: CGSize) async -> String {
        guard !drawing.strokes.isEmpty else { return "" }
        let rect = CGRect(origin: .zero, size: pageSize)
        var ink = UIImage()
        UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
            ink = drawing.image(from: rect, scale: 2)
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: pageSize, format: format).image { ctx in
            UIColor.white.setFill()
            ctx.fill(rect)
            ink.draw(in: rect)
        }
        guard let cgImage = image.cgImage else { return "" }

        return await Task.detached(priority: .utility) {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = true
            request.recognitionLanguages = ["de-DE", "en-US"]
            let handler = VNImageRequestHandler(cgImage: cgImage)
            try? handler.perform([request])
            let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
            return lines.joined(separator: "\n")
        }.value
    }
}
