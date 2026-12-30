import AppKit

/// The way into clemii AI and back: a circle that opens where you clicked and closes there again.
/// The room behind it is already there and only comes to rest. Nothing else moves. Each part is one
/// layer that changes its size, so the Mac's graphics process carries all of it.
@MainActor final class Passage {
    static let opening = 0.65, closing = 0.45

    /// What lies behind the opening. A view of its own, so that the opening never touches the place in it.
    final class Room: NSView {
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    }
    private final class Edge: NSView {
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true; clipsToBounds = false }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func isAccessibilityElement() -> Bool { false }
    }
    private var edge: NSView?, turn = 0

    /// Opens or closes `room` around `point`, in the coordinates of the view that holds it.
    func move(_ room: NSView, isOpening: Bool, around point: NSPoint, then: @escaping @MainActor () -> Void) {
        turn += 1
        let mine = turn
        guard let whole = room.superview, let layer = room.layer, whole.window?.isVisible == true else { return then() }
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self, weak room] in MainActor.assumeIsolated {
            // Whoever turns round halfway has begun a new way; the old one has nothing more to say.
            guard let self, self.turn == mine else { return }
            room?.layer?.mask = nil
            room?.layer?.removeAnimation(forKey: "passage")
            self.edge?.removeFromSuperview()
            self.edge = nil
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
        let pace = CAMediaTimingFunction(controlPoints: 0.45, 0, 0.15, 1)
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

        let rim = edge ?? Edge(frame: whole.bounds)
        if edge == nil {
            rim.autoresizingMask = [.width, .height]
            whole.addSubview(rim, positioned: .above, relativeTo: room)
            rim.layer?.addSublayer(Self.shade(reach))
            edge = rim
        }
        if let shade = rim.layer?.sublayers?.first {
            shade.position = rim.convertToLayer(rim.convert(point, from: whole))
            scale(shade)
        }

        // The room comes to rest as the circle opens.
        guard let place = room.subviews.first, let ground = place.layer else { return }
        let at = place.convertToLayer(place.convert(point, from: whole))
        let x = at.x - ground.bounds.width * ground.anchorPoint.x, y = at.y - ground.bounds.height * ground.anchorPoint.y
        let near = CATransform3DTranslate(CATransform3DScale(CATransform3DMakeTranslation(x, y, 0), 1.06, 1.06, 1), -x, -y, 0)
        let rest = CABasicAnimation(keyPath: "transform")
        (rest.fromValue, rest.toValue) = (isOpening ? near : CATransform3DIdentity, isOpening ? CATransform3DIdentity : near)
        (rest.duration, rest.timingFunction) = (long, pace)
        ground.add(rest, forKey: "rest")
    }

    /// A quiet shadow outside the edge. It parts a light room from a light page; it is not a light of its own.
    private static func shade(_ reach: CGFloat) -> CALayer {
        let shade = CAGradientLayer(), size = reach * 2.2, edge = 1 / 1.1
        shade.type = .radial
        shade.bounds = CGRect(x: 0, y: 0, width: size, height: size)
        (shade.startPoint, shade.endPoint) = (CGPoint(x: 0.5, y: 0.5), CGPoint(x: 1, y: 1))
        let stops: [(Double, Double)] = [(0, 0), (edge * 0.999, 0), (edge, 0.16), (edge * 1.02, 0.07), (edge * 1.07, 0)]
        shade.locations = stops.map { NSNumber(value: $0.0) }
        shade.colors = stops.map { CGColor(gray: 0, alpha: $0.1) }
        return shade
    }
}
