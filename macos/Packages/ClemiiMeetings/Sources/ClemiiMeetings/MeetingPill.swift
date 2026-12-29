import AppKit
import Observation
import SwiftUI

/// The small glass pill at the edge of the screen. It asks once whether to record, then only shows
/// that a recording runs: nothing in it moves but the time and the red line, which goes round once a minute. A click opens it. It never takes the
/// keyboard away from the call, and since others may see it in a shared screen it shows no names, no
/// title and nothing that was said.
@MainActor
public final class MeetingPill: NSObject, NSWindowDelegate {
    public enum State: Equatable, Sendable {
        /// `app` is only named in the menu that switches the question off for it.
        case question(app: String)
        case recording(seconds: Int)
        case paused(seconds: Int)
        /// The call is over; the recording goes on until somebody stops it.
        case ended(seconds: Int)
        /// No sound arrives at the moment. Said, because it cannot be repaired afterwards.
        case noSound(seconds: Int)
        /// Done. It goes away by itself.
        case saved(note: String?)

        var seconds: Int? {
            switch self {
            case .recording(let seconds), .paused(let seconds), .ended(let seconds), .noSound(let seconds): seconds
            case .question, .saved: nil
            }
        }
    }
    public enum Answer: Equatable, Sendable { case record, notNow, never, pause, resume, mark, stop, show }

    /// What only the open pill shows. Apart from `state`, so the sound never moves the window.
    @Observable @MainActor final class Live {
        var levels: [SIMD2<Float>] = []
        /// All there have been, for the wave; nothing is redrawn for it alone.
        @ObservationIgnored var count = 0
        var isCall = false
        var marked = false
    }

    public var state: State? {
        didSet {
            guard state != oldValue else { return }
            if state?.seconds == nil { isOpen = false }
            update()
        }
    }
    /// Opened by a click, never by itself.
    public private(set) var isOpen = false
    let live = Live()
    private let answer: @MainActor (Answer) -> Void, defaults: UserDefaults
    private(set) var panel: NSPanel?
    private var host: Host?, moving = false, marking: Task<Void, Never>?, shrinking: Task<Void, Never>?
    static let place = "meetingPillPlace"

    public init(defaults: UserDefaults = .standard, answer: @escaping @MainActor (Answer) -> Void) {
        self.defaults = defaults
        self.answer = answer
    }

    /// The last seconds of sound; `isCall` says whether there are others to tell apart from.
    public func hear(_ levels: [SIMD2<Float>], count: Int, isCall: Bool) {
        live.count = count
        if live.levels != levels { live.levels = levels }
        if live.isCall != isCall { live.isCall = isCall }
    }

    /// Says for a moment that the mark is kept.
    public func confirmMark() {
        live.marked = true
        marking?.cancel()
        marking = Task { [live] in
            try? await Task.sleep(for: .seconds(1.5))
            if !Task.isCancelled { live.marked = false }
        }
    }

    func open(_ open: Bool) {
        guard isOpen != open, state?.seconds != nil else { return }
        isOpen = open
        update()
    }

    private final class Panel: NSPanel {
        override var canBecomeKey: Bool { false }
        override var canBecomeMain: Bool { false }
    }
    /// A click works at once, although the panel is never in front.
    private final class Host: NSHostingView<PillView> {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }

    private func update() {
        guard let state else {
            panel?.orderOut(nil)
            shrinking?.cancel()
            (panel, host, shrinking) = (nil, nil, nil)
            return
        }
        let shown = panel != nil, panel = panel ?? make()
        self.panel = panel
        // A panel that is up stays on its screen; a new one comes where the person is working.
        guard let area = ((shown ? panel.screen : nil) ?? NSScreen.main)?.visibleFrame else { return }
        let place = defaults.array(forKey: Self.place) as? [Double], size = PillView.size(state, isOpen: isOpen)
        let view = PillView(state: state, isOpen: isOpen, isLeft: (place?.first ?? 0) < 0, live: live, open: { [weak self] in self?.open($0) }, answer: answer)
        let frame = Self.frame(size, in: area, place: place).insetBy(dx: -PillView.margin, dy: -PillView.margin)
        let before = panel.frame.size
        moving = true
        defer { moving = false }
        // The glass changes its shape inside the window, so the window has room for both shapes until
        // that is done. The corner they share stays where it is.
        if shown, frame.size != panel.frame.size {
            let room = NSSize(width: max(frame.width, panel.frame.width), height: max(frame.height, panel.frame.height))
            if room != frame.size {
                shrink()
                let inner = NSSize(width: room.width - 2 * PillView.margin, height: room.height - 2 * PillView.margin)
                panel.setFrame(Self.frame(inner, in: area, place: place).insetBy(dx: -PillView.margin, dy: -PillView.margin), display: true)
            } else { shrinking?.cancel(); shrinking = nil; panel.setFrame(frame, display: true) }
        } else if !shown { panel.setFrame(frame, display: false) }
        // The view changes in place: a new one each second would swallow a click on Stop.
        if let host {
            // First the new window at rest, or the glass would glide in from its other side.
            // Only then: in the middle of a change it would stop the glass where it is.
            if panel.frame.size != before { host.layoutSubtreeIfNeeded() }
            host.rootView = view
        } else {
            let host = Host(rootView: view)
            // Otherwise it sizes the window itself, from the lower left: over the edge of the screen.
            host.sizingOptions = []
            panel.contentView = host
            self.host = host
        }
        // In front of the call, but the call stays the active app.
        if !shown { panel.orderFrontRegardless() }
    }

    /// The window takes the size of the glass once that has come to rest.
    private func shrink() {
        guard shrinking == nil else { return }
        shrinking = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(600))
            guard let self, !Task.isCancelled else { return }
            shrinking = nil
            guard let state, let panel, let area = panel.screen?.visibleFrame else { return }
            moving = true
            panel.setFrame(Self.frame(PillView.size(state, isOpen: isOpen), in: area, place: defaults.array(forKey: Self.place) as? [Double]).insetBy(dx: -PillView.margin, dy: -PillView.margin), display: true)
            moving = false
        }
    }

    private func make() -> Panel {
        let panel = Panel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        // The view draws it: one of the window would lag behind the changing shape.
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.isReleasedWhenClosed = false
        panel.animationBehavior = .utilityWindow
        panel.title = "clemii"
        panel.delegate = self
        return panel
    }

    public func windowDidMove(_: Notification) {
        guard !moving, let panel, let area = panel.screen?.visibleFrame else { return }
        defaults.set(Self.place(of: panel.frame.insetBy(dx: PillView.margin, dy: PillView.margin), in: area), forKey: Self.place)
    }

    /// The distance from the nearer side and from the top: the pill opens away from its edge. A
    /// negative first number, starting at -1, counts from the left.
    static func place(of frame: NSRect, in area: NSRect) -> [Double] {
        let left = frame.minX - area.minX, right = area.maxX - frame.maxX
        return [left < right ? -1 - max(0, left) : max(0, right), area.maxY - frame.maxY].map(Double.init)
    }

    /// Without a place: at the right, a third of the way down. Always wholly on the screen.
    static func frame(_ size: NSSize, in area: NSRect, place: [Double]?) -> NSRect {
        let place = place?.count == 2 ? place! : [8, area.height / 3]
        // Whole points, or the upper edge moves by one when it opens.
        let size = NSSize(width: size.width.rounded(.up), height: size.height.rounded(.up))
        let wish = place[0] < 0 ? area.minX - place[0] - 1 : area.maxX - place[0] - size.width
        let x = min(max(wish, area.minX), area.maxX - size.width)
        let y = min(max(area.maxY - place[1] - size.height, area.minY), area.maxY - size.height)
        return NSRect(x: x.rounded(), y: y.rounded(), width: size.width, height: size.height)
    }

    nonisolated static func clock(_ seconds: Int) -> String {
        let rest = String(format: "%02d:%02d", seconds / 60 % 60, seconds % 60)
        return seconds < 3_600 ? rest : "\(seconds / 3_600):\(rest)"
    }

    /// Who speaks, from the last 0.8 seconds against the quietest of the last six. The call wins:
    /// with loudspeakers the microphone hears it too.
    enum Speaking: Equatable { case nobody, me, others }
    static func speaking(_ levels: [SIMD2<Float>]) -> Speaking {
        func speaks(_ side: Int) -> Bool {
            let loudness = levels.map { 20 * log10(max($0[side], 1e-5)) }
            guard let quiet = loudness.min(), let now = loudness.suffix(8).max() else { return false }
            // Digital silence is quieter than any room.
            return now > max(quiet, -65) + 10
        }
        return speaks(1) ? .others : speaks(0) ? .me : .nobody
    }
}

struct PillView: View {
    let state: MeetingPill.State
    var isOpen = false, isLeft = false
    var live = MeetingPill.Live()
    var open: @MainActor (Bool) -> Void = { _ in }
    let answer: @MainActor (MeetingPill.Answer) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var isStill

    /// Room around the glass for its shadow.
    static let margin: CGFloat = 20

    static func size(_ state: MeetingPill.State, isOpen: Bool) -> NSSize {
        switch state {
        case .question: NSSize(width: 264, height: 112)
        case .saved(let note): NSSize(width: note == nil ? 150 : 232, height: 52)
        case _ where isOpen: NSSize(width: 272, height: 178)
        case .recording: NSSize(width: 48, height: 122)
        case .paused: NSSize(width: 48, height: 136)
        case .ended, .noSound: NSSize(width: 48, height: 148)
        }
    }

    /// Which of the four faces the glass shows.
    private enum Face { case question, saved, open, closed }
    private var face: Face {
        switch state {
        case .question: .question
        case .saved: .saved
        default: isOpen ? .open : .closed
        }
    }

    var body: some View {
        let size = Self.size(state, isOpen: isOpen), side: Alignment = isLeft ? .topLeading : .topTrailing
        let shape = RoundedRectangle(cornerRadius: min(28, size.width / 2, size.height / 2), style: .continuous)
        ZStack(alignment: side) {
            switch face {
            case .question: if case .question(let app) = state { question(app).transition(change) }
            case .saved: if case .saved(let note) = state { saved(note).transition(change) }
            case .open: opened.transition(change)
            case .closed: closed.transition(change)
            }
        }
        .frame(width: size.width, height: size.height, alignment: side)
        .clipShape(shape)
        .modifier(LiquidGlass(shape: shape, veil: (scheme == .dark ? Color.black : .white).opacity(face == .closed ? 0.12 : 0.3), isDark: scheme == .dark))
        .overlay { if let seconds = state.seconds { Lap(seconds: seconds, isPaused: isPaused).allowsHitTesting(false).accessibilityHidden(true) } }
        .contentShape(shape)
        // Dragged by everything but its buttons, without a first click to wake it.
        .gesture(WindowDragGesture()).allowsWindowActivationEvents(true)
        .padding(Self.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: side)
        .animation(isStill ? nil : .spring(duration: 0.42, bounce: 0.12), value: size)
    }

    private var change: AnyTransition { isStill ? .identity : .opacity }

    // MARK: Closed

    /// What it is, that it runs, for how long, and the way to end it.
    private var closed: some View {
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                Image(systemName: "person.2.wave.2").font(.system(size: 13))
                dot
                Text(clock).font(.system(size: isLong ? 10 : 12.5, weight: .medium).monospacedDigit())
                if let word { Text(word.replacingOccurrences(of: " ", with: "\n")).font(.system(size: 9.5)).foregroundStyle(Self.soft).multilineTextAlignment(.center) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.top, 8).contentShape(Rectangle())
            .onTapGesture { open(true) }.help("Show the recording")
            .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
            .accessibilityLabel("\(word ?? "Recording"), \(clock)")
            .accessibilityAction { open(true) }
            stop.padding(.bottom, 8)
        }.frame(width: 48, height: Self.size(state, isOpen: false).height)
    }

    private var clock: String { MeetingPill.clock(state.seconds ?? 0) }
    private var isLong: Bool { (state.seconds ?? 0) >= 3_600 }
    private var isPaused: Bool { if case .paused = state { true } else { false } }
    private var dot: some View { Circle().fill(isPaused ? Color.orange : Self.red).frame(width: 7, height: 7) }
    private var stop: some View {
        round("Stop") { answer(.stop) } label: { Image(systemName: "stop.fill").font(.system(size: 12)) }
    }
    private var word: String? {
        switch state {
        case .paused: "Paused"
        case .ended: "Call ended"
        case .noSound: "No sound"
        default: nil
        }
    }

    // MARK: Open

    private var opened: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 7) {
                Text(clock).font(.system(size: isLong ? 32 : 38, weight: .thin).monospacedDigit()).kerning(-0.5)
                dot
                Who(word: word, live: live)
                Spacer(minLength: 0)
            }
            .overlay(alignment: .topTrailing) {
                round("Make it small") { open(false) } label: { Image(systemName: isLeft ? "chevron.left" : "chevron.right").font(.system(size: 11, weight: .medium)) }
            }
            Wave(live: live, isRunning: !isPaused).frame(height: 38).padding(.top, 6)
            HStack(spacing: 8) {
                Button { answer(.mark) } label: { Mark(live: live) }.buttonStyle(.plain).disabled(isPaused).opacity(isPaused ? 0.4 : 1)
                round(isPaused ? "Go on" : "Pause") { answer(isPaused ? .resume : .pause) } label: { Image(systemName: isPaused ? "play.fill" : "pause.fill").font(.system(size: 12)) }
                stop
            }.padding(.top, 12)
        }.padding(18).frame(width: 272, height: 178)
    }

    private func round(_ name: String, action: @escaping @MainActor () -> Void, @ViewBuilder label: () -> some View) -> some View {
        Button(action: action) { label().frame(width: 32, height: 32).background(.primary.opacity(0.08), in: Circle()).contentShape(Circle()) }
            .buttonStyle(.plain).help(name).accessibilityLabel(name)
    }

    private struct Who: View {
        let word: String?, live: MeetingPill.Live
        var body: some View {
            Text(word ?? text).font(.system(size: 12)).foregroundStyle(PillView.soft).lineLimit(1)
        }
        private var text: String {
            switch MeetingPill.speaking(live.levels) {
            case .nobody: "Recording"
            case .me: live.isCall ? "You" : "Speaking"
            case .others: live.isCall ? "Others" : "Speaking"
            }
        }
    }

    private struct Mark: View {
        let live: MeetingPill.Live
        var body: some View {
            Label(live.marked ? "Marked" : "Mark moment", systemImage: live.marked ? "checkmark" : "flag").font(.system(size: 13, weight: .medium))
                .frame(maxWidth: .infinity).frame(height: 32).background(.primary.opacity(0.08), in: Capsule()).contentShape(Capsule())
        }
    }

    /// The last seconds of sound. The sound comes in steps of a tenth of a second; the picture glides
    /// a quarter of a second behind it, drawn anew with every frame.
    private struct Wave: View {
        let live: MeetingPill.Live, isRunning: Bool
        @State private var glide = Glide()
        var body: some View {
            TimelineView(.animation(minimumInterval: 1 / 60, paused: !isRunning)) { time in
                Canvas { context, size in
                    let levels = live.levels, at = glide.move(to: live.count, time.date.timeIntervalSinceReferenceDate)
                    for (index, level) in levels.enumerated() {
                        let x = size.width - (at - Double(live.count - levels.count + index)) * 5
                        guard x > -2, x < size.width else { continue }
                        let height = max(2, size.height * Double(min(1, max(0, (20 * log10(max(level.max(), 1e-5)) + 55) / 45))))
                        context.fill(Path(roundedRect: CGRect(x: x, y: (size.height - height) / 2, width: 2, height: height), cornerRadius: 1), with: .color(.primary.opacity(0.8)))
                    }
                }
            }.mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.2), .init(color: .black, location: 0.97), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing))
                .accessibilityHidden(true)
        }
    }

    /// Turns steps that come unevenly into an even motion.
    final class Glide {
        private var at = 0.0, last: Double?
        /// The place of the right edge, counted in levels.
        func move(to count: Int, _ time: Double) -> Double {
            let count = Double(count), passed = last.map { time - $0 } ?? 1
            last = time
            // Just opened, or long not looked at.
            if passed > 0.5 || count - at > 10 || at > count { at = max(0, count - 2.5); return at }
            // Ten a second, a little faster or slower to stay a quarter of a second behind.
            at = min(count, at + max(0, passed) * 10 * (1 + 0.2 * (count - at - 2.5)))
            return at
        }
    }

    // MARK: Before and after

    private func question(_ app: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text("Record this meeting?").font(.system(size: 14, weight: .semibold))
                Spacer(minLength: 16)
                Menu {
                    Button("Never for \(app)") { answer(.never) }
                } label: { Image(systemName: "ellipsis").font(.system(size: 12, weight: .semibold)).foregroundStyle(Self.soft) }
                    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More")
            }
            Text("Tell the others you are recording.").font(.system(size: 12)).foregroundStyle(Self.soft).padding(.top, 3)
            HStack(spacing: 8) {
                Button { answer(.record) } label: { label("Record", .white, Self.red) }
                Button { answer(.notNow) } label: { label("Not now", .primary, .primary.opacity(0.08)) }
            }.buttonStyle(.plain).padding(.top, 14)
        }.padding(16).frame(width: 264)
    }

    private func label(_ text: String, _ colour: Color, _ ground: Color) -> some View {
        Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(colour)
            .frame(maxWidth: .infinity).frame(height: 30).background(ground, in: Capsule()).contentShape(Capsule())
    }

    private func saved(_ note: String?) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Saved").font(.system(size: 13, weight: .medium))
                if let note { Text(note).font(.system(size: 11)).foregroundStyle(Self.soft).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 0)
            Button { answer(.show) } label: { label("Open", .primary, .primary.opacity(0.08)).frame(width: 62) }.buttonStyle(.plain)
        }.padding(.vertical, 10).padding(.leading, 16).padding(.trailing, 10).frame(width: note == nil ? 150 : 232)
    }

    /// Softer than the time, but still easy to read when the glass takes on a colour.
    static let soft = Color.primary.opacity(0.68)

    /// The orange-red of the played word, a little deeper so white text on it is easy to read.
    static let red = Color(red: 0.84, green: 0.22, blue: 0.13)

    /// The line round the edge: it grows for a minute, then runs out for a minute, so it never jumps.
    /// The system moves it, not the app: smooth, and without work for clemii in a long call.
    private struct Lap: NSViewRepresentable {
        let seconds: Int, isPaused: Bool
        func makeNSView(context: Context) -> Line { Line() }
        func updateNSView(_ line: Line, context: Context) {
            line.show(seconds, isPaused: isPaused, colour: isPaused ? .systemOrange : NSColor(PillView.red))
        }
        func sizeThatFits(_ proposal: ProposedViewSize, nsView: Line, context: Context) -> CGSize? { proposal.replacingUnspecifiedDimensions() }

        final class Line: NSView {
            private let line = CAShapeLayer()
            private var turn = Turn()

            init() {
                super.init(frame: .zero)
                wantsLayer = true
                line.fillColor = nil
                line.lineWidth = 1.5
                line.lineCap = .round
                layer?.addSublayer(line)
            }
            @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
            override func hitTest(_: NSPoint) -> NSView? { nil }

            func show(_ seconds: Int, isPaused: Bool, colour: NSColor) {
                still { line.strokeColor = colour.cgColor }
                if turn.hear(seconds, isPaused: isPaused, at: CACurrentMediaTime()) { run() }
            }

            /// The time goes on in the system from here; only a pause or a real gap sets it again.
            private func run() {
                let now = CACurrentMediaTime(), at = turn.seconds(at: now), part = Turn.part(at)
                still { (line.strokeStart, line.strokeEnd) = (part.lowerBound, part.upperBound) }
                line.removeAllAnimations()
                guard !turn.isPaused else { return }
                for (key, values) in [("strokeStart", [0, 0, 1]), ("strokeEnd", [0, 1, 1])] {
                    let motion = CAKeyframeAnimation(keyPath: key)
                    motion.values = values
                    motion.keyTimes = [0, 0.5, 1]
                    motion.duration = 120
                    motion.repeatCount = .infinity
                    motion.isRemovedOnCompletion = false
                    motion.beginTime = line.convertTime(now, from: nil) - at.truncatingRemainder(dividingBy: 120)
                    // It moves less than a pixel in a picture; more pictures would only cost power.
                    motion.preferredFrameRateRange = CAFrameRateRange(minimum: 24, maximum: 60, preferred: 30)
                    line.add(motion, forKey: key)
                }
            }

            override func viewDidMoveToWindow() {
                super.viewDidMoveToWindow()
                if window != nil { run() }
            }
            override func viewDidChangeBackingProperties() {
                super.viewDidChangeBackingProperties()
                still { line.contentsScale = window?.backingScaleFactor ?? 2 }
            }
            override func layout() {
                super.layout()
                still { line.frame = bounds; line.path = Self.path(in: bounds) }
            }
            private func still(_ change: () -> Void) {
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                change()
                CATransaction.commit()
            }

            /// From the middle of the upper edge, to the right.
            private static func path(in rect: CGRect) -> CGPath {
                let out = CGMutablePath(), box = rect.insetBy(dx: 0.75, dy: 0.75)
                guard box.width > 0, box.height > 0 else { return out }
                let radius = min(28, rect.width / 2, rect.height / 2) - 0.75
                out.move(to: CGPoint(x: box.midX, y: box.maxY))
                for (corner, next) in [((box.maxX, box.maxY), (box.maxX, box.midY)), ((box.maxX, box.minY), (box.midX, box.minY)), ((box.minX, box.minY), (box.minX, box.midY)), ((box.minX, box.maxY), (box.midX, box.maxY))] {
                    out.addArc(tangent1End: CGPoint(x: corner.0, y: corner.1), tangent2End: CGPoint(x: next.0, y: next.1), radius: radius)
                    out.addLine(to: CGPoint(x: next.0, y: next.1))
                }
                return out
            }
        }
    }

    /// The recorded time between the whole seconds the recorder tells, which come late and unevenly.
    struct Turn {
        private(set) var isPaused = false
        private var base = 0.0, since: Double?

        func seconds(at now: Double) -> Double { base + (isPaused ? 0 : now - (since ?? now)) }

        /// True if the motion has to be set again: at the start, for a pause, or after a real gap.
        mutating func hear(_ seconds: Int, isPaused: Bool, at now: Double) -> Bool {
            let own = self.seconds(at: now), isOff = since == nil || abs(Double(seconds) - own) > 2
            guard isOff || isPaused != self.isPaused else { return false }
            (base, since, self.isPaused) = (isOff ? Double(seconds) : own, now, isPaused)
            return true
        }

        /// The part of the edge that is drawn: growing in one minute, running out in the next.
        static func part(_ seconds: Double) -> ClosedRange<Double> {
            let at = seconds.truncatingRemainder(dividingBy: 120) / 60
            return at < 1 ? 0...at : (at - 1)...1
        }
    }

    /// Apple's clear glass, which bends what is behind it, with a light veil so the text stays easy to
    /// read and the bright edge of a lens. Before macOS 26 its older material.
    private struct LiquidGlass: ViewModifier {
        let shape: RoundedRectangle, veil: Color, isDark: Bool
        func body(content: Content) -> some View {
            Group {
                if #available(macOS 26.0, *) { content.glassEffect(.clear.tint(veil), in: shape) } else { content.background(.regularMaterial, in: shape) }
            }
            .overlay {
                shape.strokeBorder(AngularGradient(colors: [.white.opacity(0.15), .white.opacity(isDark ? 0.45 : 0.9), .white.opacity(0.15), .white.opacity(0.1), .white.opacity(isDark ? 0.5 : 0.95), .white.opacity(0.15)], center: .center, angle: .degrees(20)), lineWidth: 1).allowsHitTesting(false)
            }
            .background {
                // Only around the glass: under it, the glass would show it as dirt.
                shape.fill(.black).shadow(color: .black, radius: 8, y: 3)
                    .overlay { shape.fill(.black).blendMode(.destinationOut) }
                    .compositingGroup().opacity(isDark ? 0.5 : 0.22).allowsHitTesting(false)
            }
        }
    }
}
