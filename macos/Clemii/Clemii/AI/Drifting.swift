import AppKit
import SwiftUI

/// Movement that never ends. Core Animation carries it, so the Mac's own graphics process moves the
/// picture and clemii itself has nothing to do between two changes.
struct Drifting<Content: View>: NSViewRepresentable {
    /// One way of the figure: up and down, and how far it leans to each side.
    struct Way: Equatable { var rise = 0.0, rising = 1.0, lean = 0.0, leaning = 1.0, middle = 0.0 }
    let way: Way
    @ViewBuilder let content: Content

    func makeNSView(context: Context) -> DriftingView<Content> { DriftingView(content) }
    func updateNSView(_ view: DriftingView<Content>, context: Context) {
        view.host.rootView = content
        view.way = way
    }
    func sizeThatFits(_ proposal: ProposedViewSize, nsView: DriftingView<Content>, context: Context) -> CGSize? { proposal.replacingUnspecifiedDimensions() }
}

final class DriftingView<Content: View>: NSView {
    let host: NSHostingView<Content>
    var way = Drifting<Content>.Way() { didSet { if way != oldValue { move() } } }

    init(_ content: Content) {
        host = NSHostingView(rootView: content)
        super.init(frame: .zero)
        wantsLayer = true
        host.sizingOptions = []
        host.wantsLayer = true
        addSubview(host)
        clipsToBounds = false
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        guard host.frame != bounds else { return }
        host.frame = bounds
        move()
    }
    /// Animations are dropped when a view leaves its window.
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { move() } }
    /// Only a picture: clicks go to what lies below.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    private func move() {
        guard let layer = host.layer, bounds.width > 0 else { return }
        // It goes on from where it is just now.
        func run(_ key: String, _ seconds: Double, _ value: (Double) -> CATransform3D) {
            let animation = CAKeyframeAnimation(keyPath: "transform")
            let steps = 32
            animation.values = (0...steps).map { NSValue(caTransform3D: value(sin(Double($0) / Double(steps) * 2 * .pi))) }
            (animation.duration, animation.repeatCount, animation.isAdditive) = (seconds * 2, .infinity, true)
            layer.add(animation, forKey: key)
        }
        layer.removeAnimation(forKey: "rise"); layer.removeAnimation(forKey: "lean")
        if way.rise != 0 { run("rise", way.rising) { [way] in CATransform3DMakeTranslation(0, way.rise * $0, 0) } }
        guard way.lean != 0 || way.middle != 0 else { return }
        // AppKit's layers turn round their corner; the figure turns round its middle.
        let heart = CGPoint(x: bounds.width * (0.5 - layer.anchorPoint.x), y: bounds.height * (0.5 - layer.anchorPoint.y))
        run("lean", way.leaning) { [way] in
            let turn = CATransform3DMakeRotation(-(way.middle + way.lean * $0) * .pi / 180, 0, 0, 1)
            return CATransform3DConcat(CATransform3DConcat(CATransform3DMakeTranslation(-heart.x, -heart.y, 0), turn), CATransform3DMakeTranslation(heart.x, heart.y, 0))
        }
    }
}

/// Small lights on their way round, each on its own orbit.
struct Moons: NSViewRepresentable {
    struct Moon: Equatable { let size: Double, color: NSColor, seconds: Double, way: [CGPoint] }
    let moons: [Moon], moves: Bool

    func makeNSView(context: Context) -> MoonsView { MoonsView() }
    func updateNSView(_ view: MoonsView, context: Context) { view.show(moons, moves: moves) }
}

final class MoonsView: NSView {
    private var shown: [Moons.Moon] = [], moves = false
    override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true; clipsToBounds = false }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func layout() { super.layout(); draw() }
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { draw() } }

    func show(_ moons: [Moons.Moon], moves: Bool) {
        guard moons != shown || moves != self.moves else { return }
        (shown, self.moves) = (moons, moves)
        draw()
    }
    private func draw() {
        layer?.sublayers?.forEach { $0.removeFromSuperlayer() }
        for moon in shown {
            guard let first = moon.way.first else { continue }
            let light = CALayer(), way = moon.way.map { CGPoint(x: bounds.midX + $0.x, y: bounds.midY + $0.y) }
            light.bounds = CGRect(x: 0, y: 0, width: moon.size, height: moon.size)
            light.cornerRadius = moon.size / 2
            light.backgroundColor = moon.color.cgColor
            light.position = CGPoint(x: bounds.midX + first.x, y: bounds.midY + first.y)
            if moves {
                let round = CAKeyframeAnimation(keyPath: "position")
                (round.values, round.duration, round.repeatCount) = (way.map { NSValue(point: $0) }, moon.seconds, .infinity)
                light.add(round, forKey: "round")
            }
            layer?.addSublayer(light)
        }
    }
}

/// Threads of rising air. The middle, where the words are, stays clear.
struct RisingAir: NSViewRepresentable {
    let moves: Bool
    func makeNSView(context: Context) -> RisingAirView { RisingAirView() }
    func updateNSView(_ view: RisingAirView, context: Context) { view.moves = moves }
}

final class RisingAirView: NSView {
    var moves = false { didSet { if moves != oldValue { draw() } } }
    private var drawn = NSSize.zero
    override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func layout() { super.layout(); if bounds.size != drawn { draw() } }
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { draw() } }
    override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); draw() }

    private func draw() {
        drawn = bounds.size
        layer?.sublayers?.forEach { $0.removeFromSuperlayer() }
        guard drawn.width > 0 else { return }
        var color = NSColor.controlAccentColor.cgColor
        effectiveAppearance.performAsCurrentDrawingAppearance { color = NSColor.controlAccentColor.cgColor }
        for number in 0..<84 {
            func some(_ step: Double) -> Double { (Double(number) * step).truncatingRemainder(dividingBy: 1) }
            let across = some(0.6180339), light = 0.24 * min(1, max(0, abs(across - 0.5) * 3.4 - 0.75))
            guard light > 0.004 else { continue }
            let long = 50 + some(0.73) * 120, seconds = 1 / (0.05 + some(0.37) * 0.09), begun = some(0.29)
            let path = CGMutablePath()
            for part in 0...12 {
                let up = Double(part) / 12 * long, point = CGPoint(x: sin(up / 45 + Double(number)) * 5, y: up)
                part == 0 ? path.move(to: point) : path.addLine(to: point)
            }
            let thread = CAShapeLayer()
            (thread.path, thread.fillColor, thread.strokeColor, thread.lineWidth, thread.lineCap) = (path, nil, color, 1.3, .round)
            func height(_ part: Double) -> Double { part * (drawn.height + 2 * long) - long }
            thread.position = CGPoint(x: across * drawn.width, y: height(begun))
            thread.opacity = Float(light * sin(begun * .pi))
            if moves {
                let rise = CABasicAnimation(keyPath: "position.y"), glow = CAKeyframeAnimation(keyPath: "opacity"), both = CAAnimationGroup()
                (rise.fromValue, rise.toValue) = (height(0), height(1))
                glow.values = (0...10).map { light * sin(Double($0) / 10 * .pi) }
                (both.animations, both.duration, both.repeatCount, both.timeOffset) = ([rise, glow], seconds, .infinity, begun * seconds)
                thread.add(both, forKey: "rise")
            }
            layer?.addSublayer(thread)
        }
    }
}

/// The night sky: painted once, then moved. Near stars go a little faster than far ones.
struct Stars: NSViewRepresentable {
    struct Star: Equatable { let x, y, size, light: Double }
    let far: [Star], near: [Star], moves: Bool
    func makeNSView(context: Context) -> StarsView { StarsView() }
    func updateNSView(_ view: StarsView, context: Context) { view.show(far, near, moves: moves) }
}

final class StarsView: NSView {
    private var fields: [[Stars.Star]] = [], moves = false, drawn = NSSize.zero
    override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true; layer?.masksToBounds = true }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func layout() { super.layout(); if bounds.size != drawn { draw() } }
    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window != nil { draw() } }

    func show(_ far: [Stars.Star], _ near: [Stars.Star], moves: Bool) {
        guard fields != [far, near] || moves != self.moves else { return }
        (fields, self.moves) = ([far, near], moves)
        draw()
    }
    private func draw() {
        drawn = bounds.size
        layer?.sublayers?.forEach { $0.removeFromSuperlayer() }
        guard drawn.width > 0 else { return }
        for (stars, seconds) in zip(fields, [600.0, 220]) {
            let picture = NSImage(size: drawn, flipped: true) { [drawn] _ in
                for star in stars {
                    NSColor.white.withAlphaComponent(star.light).setFill()
                    NSBezierPath(ovalIn: NSRect(x: star.x * drawn.width, y: star.y * drawn.height, width: star.size, height: star.size)).fill()
                }
                return true
            }
            let scale = window?.backingScaleFactor ?? 2, contents = picture.layerContents(forContentsScale: scale), field = CALayer()
            // Twice beside each other, so the sky has no end.
            for part in [0.0, -1] {
                let half = CALayer()
                (half.frame, half.contents, half.contentsScale) = (CGRect(x: part * drawn.width, y: 0, width: drawn.width, height: drawn.height), contents, scale)
                field.addSublayer(half)
            }
            if moves {
                let drift = CABasicAnimation(keyPath: "transform.translation.x")
                (drift.fromValue, drift.toValue, drift.duration, drift.repeatCount) = (0, drawn.width, seconds, .infinity)
                field.add(drift, forKey: "drift")
            }
            layer?.addSublayer(field)
        }
    }
}
