import SwiftUI
import PencilKit

// MARK: - Tool picker / undo controller

/// Shares one PencilKit tool picker across pages so the chosen pen stays selected.
@MainActor
final class CanvasController: ObservableObject {
    let toolPicker = PKToolPicker()
    private(set) weak var canvas: PKCanvasView?
    private var pickerVisible = true

    func attach(_ canvas: PKCanvasView) {
        if let old = self.canvas, old !== canvas {
            toolPicker.removeObserver(old)
        }
        self.canvas = canvas
        toolPicker.addObserver(canvas)
        toolPicker.setVisible(pickerVisible, forFirstResponder: canvas)
        DispatchQueue.main.async { canvas.becomeFirstResponder() }
    }

    func setToolPickerVisible(_ visible: Bool) {
        guard let canvas else { return }
        if visible != pickerVisible {
            pickerVisible = visible
            toolPicker.setVisible(visible, forFirstResponder: canvas)
        }
        if visible, !canvas.isFirstResponder {
            DispatchQueue.main.async { canvas.becomeFirstResponder() }
        }
    }

    func undo() { canvas?.undoManager?.undo() }
    func redo() { canvas?.undoManager?.redo() }
}

// MARK: - Background (paper / PDF), drawn in tiles so it stays sharp when zoomed

private final class InstantTiledLayer: CATiledLayer {
    override class func fadeDuration() -> CFTimeInterval { 0 }
}

final class PageBackgroundView: UIView {
    override class var layerClass: AnyClass { InstantTiledLayer.self }

    var page: Page { didSet { setNeedsDisplay() } }
    private let pdfImage: UIImage?

    init(page: Page, pdfImage: UIImage?) {
        self.page = page
        self.pdfImage = pdfImage
        super.init(frame: CGRect(origin: .zero, size: page.size))
        if let tiled = layer as? CATiledLayer {
            tiled.levelsOfDetail = 4
            tiled.levelsOfDetailBias = 4
            tiled.tileSize = CGSize(width: 512, height: 512)
        }
        isOpaque = true
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        switch page.background {
        case .template(let template):
            TemplateDrawer.draw(template, paper: page.paper, size: page.size, in: ctx)
        case .pdf:
            ctx.setFillColor(UIColor.white.cgColor)
            ctx.fill(bounds)
            pdfImage?.draw(in: bounds)
        }
    }
}

// MARK: - Text boxes and photos

final class ElementView: UIView {
    let elementID: UUID
    private let imageView = UIImageView()
    private let label = UILabel()

    var isSelectedElement = false {
        didSet {
            layer.borderWidth = isSelectedElement ? 2 : 0
            backgroundColor = isSelectedElement ? UIColor.systemBlue.withAlphaComponent(0.06) : .clear
        }
    }

    init(element: PageElement, image: UIImage?, textColor: UIColor) {
        elementID = element.id
        super.init(frame: element.frame)
        layer.borderColor = UIColor.systemBlue.cgColor
        layer.cornerRadius = 3

        switch element.content {
        case .image:
            imageView.image = image
            imageView.contentMode = .scaleAspectFit
            imageView.frame = bounds
            imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(imageView)
        case .text(let text, let fontSize):
            label.text = text
            label.font = .systemFont(ofSize: fontSize)
            label.numberOfLines = 0
            label.textColor = textColor
            let pad = PageElement.textPadding
            label.frame = bounds.insetBy(dx: pad, dy: pad)
            label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(label)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func setFontSize(_ size: CGFloat) { label.font = .systemFont(ofSize: size) }
}

// MARK: - One page: paper + elements + ink, with zoom and scroll

final class PageCanvasView: UIView, PKCanvasViewDelegate {
    let canvas = PKCanvasView()
    private let pageView = UIView()
    private let backgroundView: PageBackgroundView
    private let elementsView = UIView()
    private let imageProvider: (String) -> UIImage?

    private(set) var page: Page
    private var selectedID: UUID?
    private var lastWidth: CGFloat = 0
    private var lastStrokeCount = 0
    private var isReplacingStroke = false

    var shapeSnapping = false
    var onDrawingChanged: ((PKDrawing) -> Void)?
    var onElementsChanged: (([PageElement]) -> Void)?
    var onSelectElement: ((UUID?) -> Void)?

    var isEditingElements = false {
        didSet {
            guard isEditingElements != oldValue else { return }
            // While arranging elements the ink layer lets touches through.
            canvas.isUserInteractionEnabled = !isEditingElements
            elementsView.isUserInteractionEnabled = isEditingElements
        }
    }

    init(page: Page, drawing: PKDrawing, pdfImage: UIImage?, imageProvider: @escaping (String) -> UIImage?) {
        self.page = page
        self.backgroundView = PageBackgroundView(page: page, pdfImage: pdfImage)
        self.imageProvider = imageProvider
        super.init(frame: .zero)

        backgroundColor = .secondarySystemBackground

        pageView.bounds = CGRect(origin: .zero, size: page.size)
        pageView.layer.shadowColor = UIColor.black.cgColor
        pageView.layer.shadowOpacity = 0.18
        pageView.layer.shadowRadius = 6
        pageView.layer.shadowOffset = CGSize(width: 0, height: 2)
        pageView.isUserInteractionEnabled = true
        backgroundView.frame = pageView.bounds
        elementsView.frame = pageView.bounds
        elementsView.isUserInteractionEnabled = false
        pageView.addSubview(backgroundView)
        pageView.addSubview(elementsView)
        addSubview(pageView)

        let backgroundTap = UITapGestureRecognizer(target: self, action: #selector(handleBackgroundTap(_:)))
        elementsView.addGestureRecognizer(backgroundTap)

        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.drawing = drawing
        canvas.delegate = self
        canvas.contentInsetAdjustmentBehavior = .never
        canvas.showsHorizontalScrollIndicator = false
        canvas.alwaysBounceVertical = true
        canvas.overrideUserInterfaceStyle = page.paper.interfaceStyle
        addSubview(canvas)

        lastStrokeCount = drawing.strokes.count
        reloadElements()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    // MARK: Layout & zoom

    override func layoutSubviews() {
        super.layoutSubviews()
        canvas.frame = bounds
        guard bounds.width > 0 else { return }

        if abs(bounds.width - lastWidth) > 1 {
            lastWidth = bounds.width
            let fit = max(0.1, (bounds.width - 48) / page.size.width)
            canvas.minimumZoomScale = fit * 0.5
            canvas.maximumZoomScale = fit * 6
            canvas.zoomScale = fit
            updateContentSize()
            canvas.contentOffset = CGPoint(x: -canvas.contentInset.left, y: -canvas.contentInset.top)
        }
        updateContentSize()
        syncPage()
    }

    private func updateContentSize() {
        let z = canvas.zoomScale
        let size = CGSize(width: page.size.width * z, height: page.size.height * z)
        canvas.contentSize = size
        let insetX = max(24, (bounds.width - size.width) / 2)
        let insetY = max(24, (bounds.height - size.height) / 2)
        canvas.contentInset = UIEdgeInsets(top: insetY, left: insetX, bottom: insetY, right: insetX)
    }

    /// Keeps the paper and elements exactly under the ink while scrolling/zooming.
    private func syncPage() {
        let z = canvas.zoomScale
        let offset = canvas.contentOffset
        pageView.transform = CGAffineTransform(scaleX: z, y: z)
        pageView.center = CGPoint(x: -offset.x + page.size.width * z / 2,
                                  y: -offset.y + page.size.height * z / 2)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { syncPage() }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        updateContentSize()
        syncPage()
    }

    // MARK: Ink

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        guard !isReplacingStroke else { return }
        let strokes = canvasView.drawing.strokes
        let isInkTool = canvasView.tool is PKInkingTool
        if shapeSnapping, isInkTool, strokes.count == lastStrokeCount + 1,
           let last = strokes.last, let snapped = ShapeRecognizer.snap(last) {
            isReplacingStroke = true
            var drawing = canvasView.drawing
            drawing.strokes[drawing.strokes.count - 1] = snapped
            canvasView.drawing = drawing
            isReplacingStroke = false
        }
        lastStrokeCount = canvasView.drawing.strokes.count
        onDrawingChanged?(canvasView.drawing)
    }

    // MARK: Updates from SwiftUI

    func update(with newPage: Page, selected: UUID?) {
        if newPage.background != page.background || newPage.paper != page.paper {
            page.background = newPage.background
            page.paper = newPage.paper
            backgroundView.page = page
            canvas.overrideUserInterfaceStyle = page.paper.interfaceStyle
            reloadElements()
        }
        if newPage.elements != page.elements {
            page.elements = newPage.elements
            reloadElements()
        }
        if selected != selectedID {
            selectedID = selected
            for case let view as ElementView in elementsView.subviews {
                view.isSelectedElement = view.elementID == selected
            }
        }
    }

    // MARK: Elements

    private func reloadElements() {
        elementsView.subviews.forEach { $0.removeFromSuperview() }
        for element in page.elements {
            var image: UIImage?
            if case .image(let name) = element.content { image = imageProvider(name) }
            let view = ElementView(element: element, image: image, textColor: page.paper.textColor)
            view.isSelectedElement = element.id == selectedID
            view.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:))))
            view.addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:))))
            view.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap(_:))))
            elementsView.addSubview(view)
        }
    }

    private func select(_ id: UUID?) {
        guard id != selectedID else { return }
        selectedID = id
        for case let view as ElementView in elementsView.subviews {
            view.isSelectedElement = view.elementID == id
        }
        onSelectElement?(id)
    }

    @objc private func handleTap(_ gesture: UITapGestureRecognizer) {
        guard let view = gesture.view as? ElementView else { return }
        select(view.elementID)
    }

    @objc private func handleBackgroundTap(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: elementsView)
        if elementsView.hitTest(point, with: nil) === elementsView { select(nil) }
    }

    @objc private func handlePan(_ gesture: UIPanGestureRecognizer) {
        guard let view = gesture.view as? ElementView else { return }
        select(view.elementID)
        let t = gesture.translation(in: elementsView)
        view.center = CGPoint(x: view.center.x + t.x, y: view.center.y + t.y)
        gesture.setTranslation(.zero, in: elementsView)
        if gesture.state == .ended || gesture.state == .cancelled { commit(view, scale: 1) }
    }

    @objc private func handlePinch(_ gesture: UIPinchGestureRecognizer) {
        guard let view = gesture.view as? ElementView else { return }
        select(view.elementID)
        switch gesture.state {
        case .began, .changed:
            view.transform = CGAffineTransform(scaleX: gesture.scale, y: gesture.scale)
        case .ended, .cancelled:
            commit(view, scale: gesture.scale)
        default:
            break
        }
    }

    private func commit(_ view: ElementView, scale: CGFloat) {
        guard let i = page.elements.firstIndex(where: { $0.id == view.elementID }) else { return }
        let frame = view.frame
        view.transform = .identity
        view.frame = frame
        page.elements[i].frame = frame
        if scale != 1, case .text(let text, let fontSize) = page.elements[i].content {
            let newSize = max(6, fontSize * scale)
            page.elements[i].content = .text(text, fontSize: newSize)
            view.setFontSize(newSize)
        }
        onElementsChanged?(page.elements)
    }
}

// MARK: - SwiftUI wrapper

struct PageCanvas: UIViewRepresentable {
    @EnvironmentObject private var store: LibraryStore

    let notebookID: UUID
    let page: Page
    let controller: CanvasController
    var shapeSnapping: Bool
    var fingerDrawing: Bool
    var editingElements: Bool
    var selectedElement: UUID?
    var onDrawingChanged: (PKDrawing) -> Void
    var onElementsChanged: ([PageElement]) -> Void
    var onSelectElement: (UUID?) -> Void

    func makeUIView(context: Context) -> PageCanvasView {
        let drawing = store.loadDrawing(notebook: notebookID, page: page.id)
        var pdfImage: UIImage?
        if case .pdf(let index) = page.background,
           let pdfPage = store.pdfDocument(for: notebookID)?.page(at: index) {
            pdfImage = pdfPage.thumbnail(of: CGSize(width: page.width * 2, height: page.height * 2), for: .cropBox)
        }
        let store = self.store
        let id = notebookID
        let view = PageCanvasView(page: page, drawing: drawing, pdfImage: pdfImage) { name in
            store.image(notebook: id, name: name)
        }
        controller.attach(view.canvas)
        apply(to: view)
        return view
    }

    func updateUIView(_ view: PageCanvasView, context: Context) {
        apply(to: view)
    }

    private func apply(to view: PageCanvasView) {
        view.onDrawingChanged = onDrawingChanged
        view.onElementsChanged = onElementsChanged
        view.onSelectElement = onSelectElement
        view.shapeSnapping = shapeSnapping
        view.canvas.drawingPolicy = fingerDrawing ? .anyInput : .pencilOnly
        view.isEditingElements = editingElements
        view.update(with: page, selected: selectedElement)
        controller.setToolPickerVisible(!editingElements)
    }
}
