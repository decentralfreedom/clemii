import AppKit

/// The way into clemii AI and back: a round opening in the page, with light bending round its edge.
/// It grows out of the line that was clicked and closes into it again. Every part is one layer that
/// only changes its size, so the Mac's graphics process carries all of it.
@MainActor final class Passage {
    static let opening = 0.85, closing = 0.6
    /// When the words come: the opening is wide, the stars are still braking.
    static let words = 0.5

    /// What lies behind the opening. A view of its own, so that the opening never touches the place in it.
    final class Room: NSView {
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    }
    private final class Light: NSView {
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true; clipsToBounds = false }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func isAccessibilityElement() -> Bool { false }
    }
    private var light: NSView?, turn = 0

    /// Opens or closes `room` around `point`, in the coordinates of the view that holds it. `pages` are what was there before.
    func move(_ room: NSView, isOpening: Bool, around point: NSPoint, pages: [NSView], then: @escaping @MainActor () -> Void) {
        turn += 1
        let mine = turn
        guard let whole = room.superview, let layer = room.layer, whole.window?.isVisible == true else { return then() }
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self, weak room] in MainActor.assumeIsolated {
            // Whoever turns round halfway has begun a new way; the old one has nothing more to say.
            guard let self, self.turn == mine else { return }
            room?.layer?.mask = nil
            room?.layer?.removeAnimation(forKey: "passage")
            self.light?.removeFromSuperview()
            self.light = nil
            then()
        } }
        defer { CATransaction.commit() }

        guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {
            let fade = CABasicAnimation(keyPath: "opacity")
            (fade.fromValue, fade.toValue, fade.duration, fade.fillMode, fade.isRemovedOnCompletion) = (isOpening ? 0 : 1, isOpening ? 1 : 0, 0.2, .forwards, false)
            layer.add(fade, forKey: "passage")
            return
        }

        let long = isOpening ? Self.opening : Self.closing
        // Slow for an instant, as if it had to give way, then wide open.
        let pace = isOpening ? CAMediaTimingFunction(controlPoints: 0.6, 0, 0.12, 1) : CAMediaTimingFunction(controlPoints: 0.5, 0, 0.2, 1)
        // Well past the furthest corner, so that the edge is gone before it has quite come to rest.
        let reach = [NSPoint(x: whole.bounds.minX, y: whole.bounds.minY), NSPoint(x: whole.bounds.maxX, y: whole.bounds.minY), NSPoint(x: whole.bounds.minX, y: whole.bounds.maxY), NSPoint(x: whole.bounds.maxX, y: whole.bounds.maxY)]
            .map { hypot($0.x - point.x, $0.y - point.y) }.reduce(1) { max($0, $1 * 1.22) }
        let small = 3 / reach
        func scale(_ layer: CALayer) {
            let now = (layer.presentation()?.value(forKeyPath: "transform.scale.x") as? Double).flatMap { layer.animation(forKey: "scale") == nil ? nil : $0 }
            let change = CABasicAnimation(keyPath: "transform.scale")
            (change.fromValue, change.toValue) = (now ?? (isOpening ? small : 1), isOpening ? 1 : small)
            (change.duration, change.timingFunction, change.fillMode, change.isRemovedOnCompletion) = (long, pace, .forwards, false)
            layer.add(change, forKey: "scale")
        }

        let hole = layer.mask ?? CALayer()
        if layer.mask == nil {
            hole.bounds = CGRect(x: 0, y: 0, width: reach * 2, height: reach * 2)
            hole.cornerRadius = reach
            hole.backgroundColor = .black
            layer.mask = hole
        }
        hole.position = room.convertToLayer(room.convert(point, from: whole))
        scale(hole)

        let shine = light ?? Light(frame: whole.bounds)
        if light == nil {
            shine.autoresizingMask = [.width, .height]
            whole.addSubview(shine, positioned: .above, relativeTo: room)
            shine.layer?.addSublayer(Self.ring(reach))
            light = shine
        }
        if let ring = shine.layer?.sublayers?.first {
            ring.position = shine.convertToLayer(shine.convert(point, from: whole))
            scale(ring)
            // The wider it is, the softer its light.
            let dim = CABasicAnimation(keyPath: "opacity")
            (dim.fromValue, dim.toValue) = (isOpening ? 1 : 0.35, isOpening ? 0.35 : 1)
            (dim.duration, dim.timingFunction, dim.fillMode, dim.isRemovedOnCompletion) = (long, pace, .forwards, false)
            ring.add(dim, forKey: "dim")
        }

        // The page comes past you on the way in, and settles again on the way out.
        for page in pages {
            guard let layer = page.layer else { continue }
            let at = page.convertToLayer(page.convert(point, from: whole))
            let x = at.x - layer.bounds.width * layer.anchorPoint.x, y = at.y - layer.bounds.height * layer.anchorPoint.y
            let near = CATransform3DTranslate(CATransform3DScale(CATransform3DMakeTranslation(x, y, 0), 1.22, 1.22, 1), -x, -y, 0)
            let change = CABasicAnimation(keyPath: "transform")
            (change.fromValue, change.toValue) = (isOpening ? CATransform3DIdentity : near, isOpening ? near : CATransform3DIdentity)
            (change.duration, change.timingFunction) = (long, pace)
            layer.add(change, forKey: "passage")
        }
    }

    /// Light bent round the edge: a hard bright line, a warm glow outside it and a faint one within.
    private static func ring(_ reach: CGFloat) -> CALayer {
        let ring = CAGradientLayer(), size = reach * 2.5, edge = 1 / 1.25
        ring.type = .radial
        ring.bounds = CGRect(x: 0, y: 0, width: size, height: size)
        (ring.startPoint, ring.endPoint) = (CGPoint(x: 0.5, y: 0.5), CGPoint(x: 1, y: 1))
        func warm(_ light: Double) -> CGColor { CGColor(srgbRed: 1, green: 0.54, blue: 0.11, alpha: light) }
        func bright(_ light: Double) -> CGColor { CGColor(srgbRed: 1, green: 0.93, blue: 0.82, alpha: light) }
        let stops: [(Double, CGColor)] = [(0, warm(0)), (edge * 0.9, warm(0)), (edge * 0.982, warm(0.22)), (edge * 0.994, bright(1)), (edge * 1.002, bright(1)), (edge * 1.01, warm(0.6)), (edge * 1.045, warm(0.16)), (edge * 1.14, warm(0))]
        ring.locations = stops.map { NSNumber(value: $0.0) }
        ring.colors = stops.map(\.1)
        return ring
    }
}
