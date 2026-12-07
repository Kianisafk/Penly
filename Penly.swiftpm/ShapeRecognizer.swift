import PencilKit

/// Turns a hand-drawn stroke into a clean line, rectangle or ellipse.
enum ShapeRecognizer {
    static func snap(_ stroke: PKStroke) -> PKStroke? {
        let points = stroke.path.map { $0.location.applying(stroke.transform) }
        guard points.count >= 6, let template = stroke.path.first,
              let first = points.first, let last = points.last else { return nil }

        let xs = points.map(\.x), ys = points.map(\.y)
        let box = CGRect(x: xs.min()!, y: ys.min()!,
                         width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
        let diagonal = hypot(box.width, box.height)
        guard diagonal > 30 else { return nil }

        let gap = hypot(first.x - last.x, first.y - last.y)
        var shape: [CGPoint]?

        if gap > diagonal * 0.25 {
            // Open stroke → straight line?
            let length = hypot(last.x - first.x, last.y - first.y)
            guard length > 0 else { return nil }
            let dx = last.x - first.x
            let dy = last.y - first.y
            let c = last.x * first.y - last.y * first.x
            var maxDeviation: CGFloat = 0
            for p in points {
                let cross: CGFloat = dy * p.x - dx * p.y + c
                maxDeviation = max(maxDeviation, abs(cross) / length)
            }
            if maxDeviation < max(6, length * 0.06) {
                shape = interpolate([first, last], perSegment: 24)
            }
        } else {
            // Closed stroke → rectangle or ellipse?
            guard box.width > 15, box.height > 15 else { return nil }
            let cx = box.midX, cy = box.midY, rx = box.width / 2, ry = box.height / 2
            let n = CGFloat(points.count)

            var ellipseSum: CGFloat = 0
            var rectSum: CGFloat = 0
            for p in points {
                let ex: CGFloat = (p.x - cx) / rx
                let ey: CGFloat = (p.y - cy) / ry
                ellipseSum += abs(sqrt(ex * ex + ey * ey) - 1)
                let toVertical = min(abs(p.x - box.minX), abs(p.x - box.maxX))
                let toHorizontal = min(abs(p.y - box.minY), abs(p.y - box.maxY))
                rectSum += min(toVertical, toHorizontal) / min(rx, ry)
            }
            let ellipseError = ellipseSum / n
            let rectError = rectSum / n

            if rectError < ellipseError, rectError < 0.12 {
                let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                               CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY),
                               CGPoint(x: box.minX, y: box.minY)]
                shape = interpolate(corners, perSegment: 16)
            } else if ellipseError < 0.15 {
                shape = (0...72).map { i in
                    let a = CGFloat(i) / 72 * 2 * .pi
                    return CGPoint(x: cx + rx * cos(a), y: cy + ry * sin(a))
                }
            }
        }

        guard let shape else { return nil }
        let strokePoints = shape.enumerated().map { i, location in
            PKStrokePoint(location: location, timeOffset: TimeInterval(i) * 0.01,
                          size: template.size, opacity: template.opacity, force: template.force,
                          azimuth: template.azimuth, altitude: template.altitude)
        }
        let path = PKStrokePath(controlPoints: strokePoints, creationDate: stroke.path.creationDate)
        return PKStroke(ink: stroke.ink, path: path, transform: .identity, mask: nil)
    }

    /// Dense points along each segment so corners stay sharp.
    private static func interpolate(_ vertices: [CGPoint], perSegment steps: Int) -> [CGPoint] {
        var result: [CGPoint] = []
        for (a, b) in zip(vertices, vertices.dropFirst()) {
            result.append(a)
            for s in 1...steps {
                let t = CGFloat(s) / CGFloat(steps)
                result.append(CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
            }
            result.append(b)
        }
        return result
    }
}
