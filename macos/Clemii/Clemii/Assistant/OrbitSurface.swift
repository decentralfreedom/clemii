import AppKit
import SwiftUI

/// How a step ended. Only a result that was looked at closes the ring.
enum OrbitOutcome: Equatable { case worked, failed, unchecked }

/// What Orbit shows while you use it, as one value: the views only draw it.
struct OrbitLook: Equatable {
    enum Ring: Equatable { case waiting, listening(Double), turning, finding, speaking, closed, open, broken }
    var ring = Ring.waiting
    var title = ""
    /// Your own sentence, so a wrong word is seen before anything happens.
    var heard = ""
    var detail = ""

    init(phase: AssistantCompanionController.Phase, status: String, level: Double, heard: String, detail: String, outcome: OrbitOutcome?) {
        title = status
        self.heard = heard
        self.detail = detail
        ring = switch phase {
        case .listening: .listening(min(1, max(0, level)))
        case .transcribing, .thinking, .acting: .turning
        case .speaking: .speaking
        case .stopped: .broken
        case .ready, .review:
            switch outcome { case .worked: .closed; case .failed: .broken; case .unchecked: .open; case nil: .waiting }
        }
    }
}

/// What moves by itself in the ring: the light that goes round, and the bars of the voice. macOS draws it on
/// its own, so it keeps moving however busy clemii is.
struct OrbitMotion: NSViewRepresentable {
    let isSpeaking: Bool, isStill: Bool
    /// Finding out is calmer than doing.
    var isCalm = false
    func makeNSView(context: Context) -> MotionView { MotionView() }
    func updateNSView(_ view: MotionView, context: Context) { view.show(isSpeaking: isSpeaking, isStill: isStill, isCalm: isCalm) }

    final class MotionView: NSView {
        private var shown: [Bool]?
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); redraw() }
        override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); redraw() }
        override func layout() { super.layout(); redraw() }
        func show(isSpeaking: Bool, isStill: Bool, isCalm: Bool) {
            guard shown != [isSpeaking, isStill, isCalm] else { return }
            shown = [isSpeaking, isStill, isCalm]
            redraw()
        }

        private func redraw() {
            guard let shown, window != nil, bounds.width > 0 else { return }
            wantsLayer = true
            layer?.sublayers?.forEach { $0.removeFromSuperlayer() }
            effectiveAppearance.performAsCurrentDrawingAppearance { shown[0] ? speak(isStill: shown[1]) : turn(isStill: shown[1], isCalm: shown[2]) }
        }

        private func turn(isStill: Bool, isCalm: Bool) {
            let round = CALayer(), arc = CAShapeLayer(), light = CALayer(), radius = bounds.width / 2, color = NSColor(ember)
            round.frame = bounds
            arc.frame = bounds
            arc.path = CGPath(ellipseIn: bounds, transform: nil)
            (arc.fillColor, arc.strokeColor, arc.lineWidth, arc.lineCap, arc.strokeEnd) = (nil, color.withAlphaComponent(isCalm ? 0.6 : 0.55).cgColor, 2, .round, isCalm ? 0.36 : 0.16)
            arc.setAffineTransform(.init(rotationAngle: -58 * .pi / 180))
            light.frame = CGRect(x: bounds.midX + radius - 3, y: bounds.midY - 3, width: 6, height: 6)
            (light.cornerRadius, light.backgroundColor) = (3, color.cgColor)
            round.addSublayer(arc)
            if !isCalm { round.addSublayer(light) }
            layer?.addSublayer(round)
            guard !isStill else { return }
            let turn = CABasicAnimation(keyPath: "transform.rotation.z"), seconds = isCalm ? 3.6 : 1.2
            (turn.byValue, turn.duration, turn.repeatCount, turn.isRemovedOnCompletion) = (CGFloat.pi * 2, seconds, .infinity, false)
            // By the clock, so it goes on where it was when it is drawn anew.
            turn.timeOffset = CACurrentMediaTime().truncatingRemainder(dividingBy: seconds)
            round.add(turn, forKey: "turn")
        }

        private func speak(isStill: Bool) {
            for bar in 0..<3 {
                let line = CALayer()
                line.bounds = CGRect(x: 0, y: 0, width: 2.5, height: 11)
                line.position = CGPoint(x: bounds.midX + CGFloat(bar - 1) * 5, y: bounds.midY)
                (line.cornerRadius, line.backgroundColor) = (1.25, NSColor.labelColor.cgColor)
                line.transform = CATransform3DMakeScale(1, 0.6, 1)
                layer?.addSublayer(line)
                guard !isStill else { continue }
                let rise = CABasicAnimation(keyPath: "transform.scale.y")
                (rise.fromValue, rise.toValue, rise.duration, rise.autoreverses, rise.repeatCount, rise.isRemovedOnCompletion) = (0.45, 1, 0.31, true, .infinity, false)
                rise.timingFunction = .init(name: .easeInEaseOut)
                rise.timeOffset = Double(bar) * 0.18
                line.add(rise, forKey: "rise")
            }
        }
    }
}

/// The ring from the logo. It follows your voice, turns while clemii works, and closes when it is done.
struct OrbitRing: View {
    let ring: OrbitLook.Ring
    @Environment(\.accessibilityReduceMotion) private var isStill
    private var level: Double { if case .listening(let level) = ring { level } else { 0 } }
    private var isListening: Bool { if case .listening = ring { true } else { false } }
    private var part: Double { switch ring { case .closed: 1; case .open: 0.72; default: 0 } }

    var body: some View {
        ZStack {
            Circle().fill(ember.opacity(isListening ? 0.16 + level * 0.2 : 0)).scaleEffect(1 + level * 0.32)
            Circle().stroke(.primary.opacity(ring == .broken ? 0.4 : 0.24), style: .init(lineWidth: 2, dash: ring == .broken ? [3, 4] : []))
            if isListening { Circle().stroke(ember, lineWidth: 2 + level * 2.5).scaleEffect(1 + level * 0.12) }
            Circle().trim(from: 0, to: part).stroke(ember, style: .init(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
            if [.turning, .finding, .speaking].contains(ring) { OrbitMotion(isSpeaking: ring == .speaking, isStill: isStill, isCalm: ring == .finding) }
            if ring == .closed { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).transition(.scale(scale: 0.4).combined(with: .opacity)) }
            if ring == .open { Image(systemName: "eye").font(.system(size: 10, weight: .semibold)).transition(.opacity) }
        }
        .frame(width: 26, height: 26)
        .animation(isStill ? nil : .spring(duration: 0.45, bounce: 0.25), value: ring)
        .accessibilityHidden(true)
    }
}

/// One line about what happens, below it what you said, and always the way to stop.
struct OrbitPill<Stop: View>: View {
    let look: OrbitLook
    let talk: () -> Void
    /// Where something that was found out comes from.
    var sources: [OrbitResearch.Source] = []
    /// Only while something is found out: go on without it.
    var skip: (() -> Void)?
    @ViewBuilder let stop: () -> Stop
    @State private var showsSources = false
    private var below: String { [look.heard.isEmpty ? "" : "\u{201C}\(look.heard)\u{201D}", look.detail].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ") }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: talk) { OrbitRing(ring: look.ring).padding(5).contentShape(.circle) }
                .buttonStyle(.plain).help("Talk to clemii\u{2019}s AI \u{00B7} \(ClemiiShortcuts.chord(.assistant).displayName)")
                .accessibilityLabel("Talk to clemii\u{2019}s AI assistant").accessibilityIdentifier("clemii.companion.microphone")
            if sources.isEmpty { words } else {
                Button { showsSources.toggle() } label: { words.contentShape(.rect) }.buttonStyle(.plain).help("Where this comes from").accessibilityIdentifier("clemii.companion.sources")
                    .popover(isPresented: $showsSources, arrowEdge: .top) { OrbitSources(sources: sources) }
            }
            if let skip { Button("Skip", action: skip).buttonStyle(.plain).font(.system(size: 13)).help("Go on without it").accessibilityIdentifier("clemii.companion.skip") }
            stop()
        }
        .padding(.leading, 9).padding(.trailing, 13).frame(height: 52)
        .modifier(OrbitGlass(shape: .capsule))
        .fixedSize()
        .animation(.smooth(duration: 0.25), value: look.title)
        .accessibilityElement(children: .contain).accessibilityIdentifier("clemii.companion.cursor")
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 6) {
                Text(look.title).font(.system(size: 14, weight: .semibold)).contentTransition(.opacity).accessibilityIdentifier("clemii.companion.status")
                // It always says that it is AI (EU AI Act Art. 50(1)).
                Text("AI").font(.system(size: 9, weight: .bold)).foregroundStyle(.secondary).padding(.horizontal, 4).padding(.vertical, 1)
                    .overlay { RoundedRectangle(cornerRadius: 3).stroke(.secondary.opacity(0.6), lineWidth: 0.75) }
                    .help("clemii is AI and can make mistakes.").accessibilityLabel("AI assistant").accessibilityIdentifier("clemii.companion.ai-label")
            }
            if !below.isEmpty {
                Text(below).font(.system(size: 12)).foregroundStyle(.primary.opacity(0.72)).truncationMode(.middle).contentTransition(.opacity).accessibilityIdentifier("clemii.companion.progress")
            }
        }
        .lineLimit(1).frame(maxWidth: 300, alignment: .leading)
    }
}

/// Where a fact comes from, in the words of a person.
private struct OrbitSources: View {
    let sources: [OrbitResearch.Source]
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Where this comes from").font(.system(size: 13, weight: .semibold))
            ForEach(sources, id: \.name) { source in
                VStack(alignment: .leading, spacing: 1) {
                    Text(source.name).font(.system(size: 13))
                    Text(source.detail).font(.system(size: 12)).foregroundStyle(.secondary)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true).frame(width: 260, alignment: .leading).padding(16)
    }
}

/// What clemii says or shows, on its own small sheet of the same glass.
struct OrbitCard: View {
    let speech: String, answer: String, steps: [String], notice: String?, hint: String
    /// Only where something waits for a yes.
    var answers: ((Bool) -> Void)? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !speech.isEmpty {
                Text(speech).font(.system(size: 15)).lineSpacing(3).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("clemii.companion.speech")
            } else if !answer.isEmpty {
                Text(answer).font(.system(size: 15)).lineSpacing(3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("clemii.companion.response")
            }
            ForEach(Array(steps.enumerated()), id: \.offset) { number, step in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("\(number + 1)").font(.system(size: 13, weight: .semibold)).monospacedDigit().foregroundStyle(.secondary)
                    Text(step).font(.system(size: 14)).fixedSize(horizontal: false, vertical: true)
                }
            }
            if let notice { Text(notice).font(.system(size: 12)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("clemii.companion.notice") }
            if let answers {
                HStack(spacing: 8) {
                    Button { answers(false) } label: { Text("Not Now").frame(maxWidth: .infinity) }.accessibilityIdentifier("clemii.companion.no")
                    Button { answers(true) } label: { Text("Yes").frame(maxWidth: .infinity) }.buttonStyle(.borderedProminent).accessibilityIdentifier("clemii.companion.yes")
                }
                .controlSize(.large)
            }
            if speech.isEmpty { Text(hint).font(.system(size: 12)).foregroundStyle(.secondary) }
        }
        .padding(18).frame(width: 340, alignment: .leading)
        .modifier(OrbitGlass(shape: .rect(cornerRadius: 22, style: .continuous)))
        .padding(10)
        .accessibilityElement(children: .contain).accessibilityIdentifier("clemii.companion.surface")
    }
}

/// clemii's pointer is blue and carries its name, so nobody takes it for their own.
struct OrbitPointer: View {
    var body: some View {
        ZStack(alignment: .topLeading) {
            Image(systemName: "cursorarrow").font(.system(size: 30, weight: .semibold)).foregroundStyle(.blue)
            Text("clemii").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white).fixedSize().padding(.horizontal, 10).frame(height: 24).background(.blue, in: .capsule).offset(x: 20, y: 28)
        }
        .shadow(color: .black.opacity(0.22), radius: 3, y: 2)
    }
}

/// Apple's glass where the Mac has it, the material of its own small windows where not.
struct OrbitGlass<S: Shape>: ViewModifier {
    let shape: S
    func body(content: Content) -> some View {
        if #available(macOS 26.0, *) { content.glassEffect(.regular, in: shape) }
        else { content.background(.regularMaterial, in: shape).overlay { shape.stroke(.primary.opacity(0.1), lineWidth: 0.5) }.shadow(color: .black.opacity(0.14), radius: 8, y: 3) }
    }
}

/// The light on the one thing that counts now: a ring around it, and in Show Me the rest of the screen a little darker.
@MainActor
final class OrbitSpot {
    private lazy var window: NSPanel = {
        let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.setUpAsOrbit()
        panel.level = NSWindow.Level(NSWindow.Level.floating.rawValue - 1) // The pill stays bright above it.
        panel.ignoresMouseEvents = true
        let view = NSView()
        view.wantsLayer = true
        view.setAccessibilityElement(false)
        for layer in [shade, ring] { view.layer?.addSublayer(layer) }
        panel.contentView = view
        return panel
    }()
    private let shade = CAShapeLayer(), ring = CAShapeLayer()
    private(set) var isOn = false

    func light(_ target: NSRect, dims: Bool) {
        guard let screen = NSScreen.screens.first(where: { $0.frame.intersects(target) }) else { return hide() }
        let area = NSRect(origin: .zero, size: screen.frame.size)
        let hole = target.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY).insetBy(dx: -7, dy: -7).intersection(area.insetBy(dx: 2, dy: 2))
        guard !hole.isEmpty else { return hide() }
        window.setFrame(screen.frame, display: false)
        let shape = CGPath(roundedRect: hole, cornerWidth: min(12, hole.width / 2, hole.height / 2), cornerHeight: min(12, hole.width / 2, hole.height / 2), transform: nil)
        let rest = CGMutablePath()
        rest.addRect(area); rest.addPath(shape)
        CATransaction.begin(); CATransaction.setDisableActions(true)
        (shade.path, shade.fillRule, shade.fillColor, shade.isHidden) = (rest, .evenOdd, NSColor.black.withAlphaComponent(0.34).cgColor, !dims)
        (ring.path, ring.fillColor, ring.strokeColor, ring.lineWidth) = (shape, nil, NSColor.systemBlue.cgColor, 3)
        CATransaction.commit()
        if !isOn { window.alphaValue = 0 }
        isOn = true
        window.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { $0.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.25; window.animator().alphaValue = 1 }
    }
    func hide() {
        guard isOn else { return }
        isOn = false
        NSAnimationContext.runAnimationGroup { $0.duration = 0.18; window.animator().alphaValue = 0 } completionHandler: { [weak self] in
            MainActor.assumeIsolated { if let self, !self.isOn { self.window.orderOut(nil) } }
        }
    }
}

/// The pointer on its way over the screen. It can never catch a click that is meant for what lies below.
@MainActor
final class OrbitFlight {
    /// The tip of the arrow inside the small window.
    private static let size = NSSize(width: 110, height: 70), tip = NSPoint(x: 5, y: 65)
    private lazy var window: NSPanel = {
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.setUpAsOrbit()
        panel.ignoresMouseEvents = true
        panel.contentView = NSHostingView(rootView: OrbitPointer().frame(width: Self.size.width, height: Self.size.height, alignment: .topLeading).accessibilityHidden(true))
        return panel
    }()
    private(set) var isOut = false

    func fly(from start: NSPoint, to target: NSRect) {
        // A wide field is pointed at near its beginning, a button in its middle.
        let goal = NSPoint(x: target.minX + min(target.width / 2, 60), y: target.midY)
        func frame(_ point: NSPoint) -> NSRect { NSRect(origin: NSPoint(x: point.x - Self.tip.x, y: point.y - Self.tip.y), size: Self.size) }
        let isStill = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if !isOut { window.setFrame(frame(isStill ? goal : start), display: true); window.alphaValue = 0 }
        isOut = true
        window.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { context in
            // It arrives within the moment every step waits for a possible Esc.
            context.duration = isStill ? 0.1 : 0.32
            context.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 0.7, 0.2, 1)
            window.animator().alphaValue = 1
            window.animator().setFrame(frame(goal), display: true)
        }
    }
    func goHome() {
        guard isOut else { return }
        isOut = false
        NSAnimationContext.runAnimationGroup { $0.duration = 0.2; window.animator().alphaValue = 0 } completionHandler: { [weak self] in
            MainActor.assumeIsolated { if let self, !self.isOut { self.window.orderOut(nil) } }
        }
    }
}

extension NSPanel {
    /// Above every app and in every space, without taking the keyboard from any of them.
    func setUpAsOrbit() {
        (isOpaque, backgroundColor, hasShadow, level) = (false, .clear, false, .floating)
        (hidesOnDeactivate, isReleasedWhenClosed) = (false, false)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    }
}
