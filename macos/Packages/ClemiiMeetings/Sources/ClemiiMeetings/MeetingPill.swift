import AppKit
import Observation
import SwiftUI

/// The small glass pill at the edge of the screen. It asks once whether to record, then only shows
/// that a recording runs: nothing in it moves except the time. A click opens it. It never takes the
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
    private var host: Host?, moving = false, marking: Task<Void, Never>?
    static let place = "meetingPillPlace"

    public init(defaults: UserDefaults = .standard, answer: @escaping @MainActor (Answer) -> Void) {
        self.defaults = defaults
        self.answer = answer
    }

    /// The last seconds of sound; `isCall` says whether there are others to tell apart from.
    public func hear(_ levels: [SIMD2<Float>], isCall: Bool) {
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
            (panel, host) = (nil, nil)
            return
        }
        let view = PillView(state: state, isOpen: isOpen, live: live, open: { [weak self] in self?.open($0) }, answer: answer)
        let shown = panel != nil, panel = panel ?? make()
        moving = true
        defer { moving = false }
        // The view changes in place: a new one each second would swallow a click on Stop.
        if let host { host.rootView = view } else {
            host = Host(rootView: view)
            // Otherwise it sizes the window itself, from the lower left: over the edge of the screen.
            host?.sizingOptions = .intrinsicContentSize
        }
        if !shown { panel.contentView = host }
        self.panel = panel
        // A panel that is up stays on its screen; a new one comes where the person is working.
        guard let host, let area = ((shown ? panel.screen : nil) ?? NSScreen.main)?.visibleFrame else { return }
        let frame = Self.frame(host.fittingSize, in: area, place: defaults.array(forKey: Self.place) as? [Double])
        if frame.size != panel.frame.size || !shown {
            panel.setFrame(frame, display: true)
            panel.invalidateShadow()
        }
        // In front of the call, but the call stays the active app.
        if !shown { panel.orderFrontRegardless() }
    }

    private func make() -> Panel {
        let panel = Panel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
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
        defaults.set(Self.place(of: panel.frame, in: area), forKey: Self.place)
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
    var isOpen = false
    var live = MeetingPill.Live()
    var open: @MainActor (Bool) -> Void = { _ in }
    let answer: @MainActor (MeetingPill.Answer) -> Void

    private static let card = RoundedRectangle(cornerRadius: 20, style: .continuous)

    var body: some View {
        switch state {
        case .question(let app): question(app).modifier(Glass(shape: Self.card))
        case .saved(let note): saved(note).modifier(Glass(shape: Self.card))
        default:
            if isOpen { opened.modifier(Glass(shape: Self.card)) } else { closed.modifier(Glass(shape: Capsule())) }
        }
    }

    // MARK: Closed

    /// As little as possible: what it is, that it runs and for how long.
    private var closed: some View {
        VStack(spacing: 5) {
            Image(systemName: "person.2.wave.2").font(.system(size: 12, weight: .medium)).foregroundStyle(Self.soft)
            HStack(spacing: 0) { dot }.frame(height: 7)
            Text(MeetingPill.clock(state.seconds ?? 0)).font(.system(size: (state.seconds ?? 0) < 3_600 ? 11 : 9, weight: .medium).monospacedDigit())
            if let word { Text(word.replacingOccurrences(of: " ", with: "\n")).font(.system(size: 9.5)).foregroundStyle(Self.soft).multilineTextAlignment(.center) }
        }
        .padding(.vertical, 12).frame(width: 40).fixedSize().contentShape(Capsule())
        .onTapGesture { open(true) }.help("Show the recording")
        .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
        .accessibilityLabel("\(word ?? "Recording"), \(MeetingPill.clock(state.seconds ?? 0))")
        .accessibilityAction { open(true) }
    }

    private var isPaused: Bool { if case .paused = state { true } else { false } }
    private var dot: some View { Circle().fill(isPaused ? Color.orange : Self.red).frame(width: 6, height: 6) }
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
            HStack(spacing: 7) {
                dot
                Text(MeetingPill.clock(state.seconds ?? 0)).font(.system(size: 20, weight: .light).monospacedDigit())
                Spacer(minLength: 0)
                round("Make it small") { open(false) } label: { Image(systemName: "arrow.down.right.and.arrow.up.left").font(.system(size: 10, weight: .semibold)) }
            }
            HStack(spacing: 10) {
                Who(word: word, live: live).frame(width: 84, alignment: .leading)
                Wave(live: live)
            }.frame(height: 24).padding(.top, 8)
            HStack(spacing: 6) {
                Button { answer(.mark) } label: { Mark(live: live) }.buttonStyle(.plain).disabled(isPaused).opacity(isPaused ? 0.4 : 1)
                round(isPaused ? "Go on" : "Pause") { answer(isPaused ? .resume : .pause) } label: { Image(systemName: isPaused ? "play.fill" : "pause.fill").font(.system(size: 11)) }
                round("Stop") { answer(.stop) } label: { RoundedRectangle(cornerRadius: 2.5, style: .continuous).fill(Self.red).frame(width: 10, height: 10) }
            }.padding(.top, 12)
        }.padding(14).frame(width: 232)
    }

    private func round(_ name: String, action: @escaping @MainActor () -> Void, @ViewBuilder label: () -> some View) -> some View {
        Button(action: action) { label().frame(width: 30, height: 30).background(.primary.opacity(0.08), in: Circle()).contentShape(Circle()) }
            .buttonStyle(.plain).help(name).accessibilityLabel(name)
    }

    private struct Who: View {
        let word: String?, live: MeetingPill.Live
        var body: some View {
            Text(word ?? text).font(.system(size: 12)).foregroundStyle(PillView.soft).lineLimit(1)
        }
        private var text: String {
            switch MeetingPill.speaking(live.levels) {
            case .nobody: "Quiet"
            case .me: live.isCall ? "You" : "Speaking"
            case .others: live.isCall ? "Others" : "Speaking"
            }
        }
    }

    private struct Mark: View {
        let live: MeetingPill.Live
        var body: some View {
            Label(live.marked ? "Marked" : "Mark moment", systemImage: live.marked ? "checkmark" : "flag").font(.system(size: 12, weight: .medium))
                .frame(maxWidth: .infinity).frame(height: 30).background(.primary.opacity(0.08), in: Capsule()).contentShape(Capsule())
        }
    }

    /// The last seconds of sound, grey and small.
    private struct Wave: View {
        let live: MeetingPill.Live
        var body: some View {
            Canvas { context, size in
                let step = 4.0
                for (back, level) in live.levels.reversed().enumerated() {
                    let x = size.width - 2 - Double(back) * step
                    guard x >= 0 else { break }
                    let height = max(2, size.height * Double(min(1, max(0, (20 * log10(max(level.max(), 1e-5)) + 55) / 45))))
                    context.fill(Path(roundedRect: CGRect(x: x, y: (size.height - height) / 2, width: 2, height: height), cornerRadius: 1), with: .color(PillView.soft))
                }
            }.mask(LinearGradient(colors: [.clear, .black], startPoint: .leading, endPoint: UnitPoint(x: 0.3, y: 0.5))).accessibilityHidden(true)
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

    /// Apple's own glass, nothing drawn on top. Before macOS 26 its older material.
    private struct Glass<S: InsettableShape>: ViewModifier {
        let shape: S
        func body(content: Content) -> some View {
            // Dragged by everything but its buttons, without a first click to wake it.
            Group {
                if #available(macOS 26.0, *) { content.glassEffect(.regular, in: shape) } else {
                    content.background(.regularMaterial, in: shape).overlay(shape.inset(by: 0.5).stroke(.primary.opacity(0.1), lineWidth: 1))
                }
            }.contentShape(shape).gesture(WindowDragGesture()).allowsWindowActivationEvents(true)
        }
    }
}
