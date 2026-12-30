import AppKit
import SwiftUI

/// How a step ended. Only a result that was looked at closes the ring.
enum OrbitOutcome: Equatable { case worked, failed, unchecked }

/// What Orbit shows while you use it, as one value: the views only draw it.
struct OrbitLook: Equatable {
    enum Ring: Equatable { case waiting, listening(Double), turning, speaking, closed, open, broken }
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

/// The ring from the logo. It follows your voice, turns while clemii works, and closes when it is done.
struct OrbitRing: View {
    let ring: OrbitLook.Ring
    @Environment(\.accessibilityReduceMotion) private var isStill
    private var isMoving: Bool { ring == .turning || ring == .speaking }
    private var level: Double { if case .listening(let level) = ring { level } else { 0 } }
    private var isListening: Bool { if case .listening = ring { true } else { false } }
    private var part: Double { switch ring { case .closed: 1; case .open: 0.72; default: 0 } }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: !isMoving || isStill)) { time in
            let now = time.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10_000)
            ZStack {
                Circle().fill(ember.opacity(isListening ? 0.16 + level * 0.2 : 0)).scaleEffect(1 + level * 0.32)
                Circle().stroke(.primary.opacity(ring == .broken ? 0.4 : 0.24), style: .init(lineWidth: 2, dash: ring == .broken ? [3, 4] : []))
                if isListening { Circle().stroke(ember, lineWidth: 2 + level * 2.5).scaleEffect(1 + level * 0.12) }
                Circle().trim(from: 0, to: part).stroke(ember, style: .init(lineWidth: 2.5, lineCap: .round)).rotationEffect(.degrees(-90))
                if ring == .turning {
                    Circle().trim(from: 0, to: 0.16).stroke(ember.opacity(0.55), style: .init(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(now * 300 - 58))
                    Circle().fill(ember).frame(width: 6, height: 6).offset(x: 13).rotationEffect(.degrees(now * 300))
                }
                if ring == .speaking {
                    HStack(spacing: 2.5) {
                        ForEach(0..<3) { bar in Capsule().fill(.primary).frame(width: 2.5, height: isStill ? 7 : 5 + 6 * abs(sin(now * 5 + Double(bar) * 0.9))) }
                    }
                }
                if ring == .closed { Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).transition(.scale(scale: 0.4).combined(with: .opacity)) }
                if ring == .open { Image(systemName: "eye").font(.system(size: 10, weight: .semibold)).transition(.opacity) }
            }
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
    @ViewBuilder let stop: () -> Stop
    private var below: String { [look.heard.isEmpty ? "" : "\u{201C}\(look.heard)\u{201D}", look.detail].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ") }

    var body: some View {
        HStack(spacing: 12) {
            Button(action: talk) { OrbitRing(ring: look.ring).padding(5).contentShape(.circle) }
                .buttonStyle(.plain).help("Talk to clemii\u{2019}s AI \u{00B7} \(ClemiiShortcuts.chord(.assistant).displayName)")
                .accessibilityLabel("Talk to clemii\u{2019}s AI assistant").accessibilityIdentifier("clemii.companion.microphone")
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
            stop()
        }
        .padding(.leading, 9).padding(.trailing, 13).frame(height: 52)
        .modifier(OrbitGlass(shape: .capsule))
        .fixedSize()
        .animation(.smooth(duration: 0.25), value: look.title)
        .accessibilityElement(children: .contain).accessibilityIdentifier("clemii.companion.cursor")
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
