import AppKit
import SwiftUI

/// The small panel at the edge of the screen: asks once whether to record, then shows that a
/// recording runs. It never takes the keyboard away from the call, and since others may see it in a
/// shared screen it shows no names, no title and nothing that was said.
@MainActor
public final class MeetingPill: NSObject, NSWindowDelegate {
    public enum State: Equatable, Sendable {
        /// `app` is only named in the menu that switches the question off for it.
        case question(app: String)
        case recording(seconds: Int)
        /// The call is over; the recording goes on until somebody stops it.
        case ended(seconds: Int)
        /// No sound arrives at the moment. Said, because it cannot be repaired afterwards.
        case noSound(seconds: Int)
    }
    public enum Answer: Equatable, Sendable { case record, notNow, never, stop }

    public var state: State? { didSet { if state != oldValue { update() } } }
    private let answer: @MainActor (Answer) -> Void, defaults: UserDefaults
    private(set) var panel: NSPanel?
    private var host: Host?, moving = false
    static let place = "meetingPillPlace"

    public init(defaults: UserDefaults = .standard, answer: @escaping @MainActor (Answer) -> Void) {
        self.defaults = defaults
        self.answer = answer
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
        let view = PillView(state: state, answer: answer)
        let shown = panel != nil, panel = panel ?? make()
        // The view changes in place: a new one each second would swallow a click on Stop.
        if let host { host.rootView = view } else { host = Host(rootView: view) }
        if !shown { panel.contentView = host }
        self.panel = panel
        // A panel that is up stays on its screen; a new one comes where the person is working.
        guard let host, let area = ((shown ? panel.screen : nil) ?? NSScreen.main)?.visibleFrame else { return }
        let frame = Self.frame(host.fittingSize, in: area, place: defaults.array(forKey: Self.place) as? [Double])
        if frame.size != panel.frame.size || !shown {
            moving = true
            panel.setFrame(frame, display: true)
            moving = false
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
        defaults.set([area.maxX - panel.frame.maxX, area.maxY - panel.frame.maxY].map(Double.init), forKey: Self.place)
    }

    /// `place` is the distance from the right and the upper edge, so question and pill share a corner.
    /// Without one: at the right, a third of the way down. Always wholly on the screen.
    static func frame(_ size: NSSize, in area: NSRect, place: [Double]?) -> NSRect {
        let place = place?.count == 2 ? place! : [8, area.height / 3]
        let x = min(max(area.maxX - place[0] - size.width, area.minX), area.maxX - size.width)
        let y = min(max(area.maxY - place[1] - size.height, area.minY), area.maxY - size.height)
        return NSRect(x: x.rounded(), y: y.rounded(), width: size.width, height: size.height)
    }

    static func time(_ seconds: Int) -> String {
        let rest = String(format: "%02d:%02d", seconds / 60 % 60, seconds % 60)
        return seconds < 3_600 ? rest : "\(seconds / 3_600):\(rest)"
    }
}

struct PillView: View {
    let state: MeetingPill.State, answer: @MainActor (MeetingPill.Answer) -> Void

    var body: some View {
        switch state {
        case .question(let app): question(app).modifier(Ground(shape: RoundedRectangle(cornerRadius: 18, style: .continuous)))
        case .recording(let seconds): running(seconds, nil).modifier(Ground(shape: Capsule()))
        case .ended(let seconds): running(seconds, "Call\nended").modifier(Ground(shape: Capsule()))
        case .noSound(let seconds): running(seconds, "No\nsound").modifier(Ground(shape: Capsule()))
        }
    }

    private func question(_ app: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text("Record this meeting?").font(.system(size: 14, weight: .semibold))
                Spacer(minLength: 16)
                Menu {
                    Button("Never for \(app)") { answer(.never) }
                } label: { Image(systemName: "ellipsis").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary) }
                    .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().accessibilityLabel("More")
            }
            Text("Tell the others you are recording.").font(.system(size: 12)).foregroundStyle(.secondary).padding(.top, 3)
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

    /// Upright and narrow, so it covers as little as possible of what is behind it.
    private func running(_ seconds: Int, _ message: String?) -> some View {
        VStack(spacing: 0) {
            Image(systemName: "person.2.wave.2").font(.system(size: 13, weight: .medium)).foregroundStyle(.secondary).accessibilityHidden(true)
            Circle().fill(Self.red).frame(width: 7, height: 7).padding(.top, 10).accessibilityHidden(true)
            Text(MeetingPill.time(seconds)).font(.system(size: seconds < 3_600 ? 12 : 10, weight: .medium).monospacedDigit()).padding(.top, 5)
                .accessibilityLabel("Recording, \(MeetingPill.time(seconds))")
            if let message {
                Text(message).font(.system(size: 10.5)).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(.top, 4)
                    .accessibilityLabel(message.replacingOccurrences(of: "\n", with: " "))
            }
            Button { answer(.stop) } label: {
                RoundedRectangle(cornerRadius: 2.5, style: .continuous).fill(.primary).frame(width: 10, height: 10)
                    .frame(width: 30, height: 30).background(.primary.opacity(0.08), in: Circle()).contentShape(Circle())
            }.buttonStyle(.plain).padding(.top, 9).help("Stop").accessibilityLabel("Stop recording")
        }.padding(.top, 13).padding(.bottom, 8).frame(width: 46).fixedSize()
    }

    /// The orange-red of the played word, a little deeper so white text on it is easy to read.
    static let red = Color(red: 0.84, green: 0.22, blue: 0.13)

    private struct Ground<S: InsettableShape>: ViewModifier {
        let shape: S
        func body(content: Content) -> some View {
            // Dragged by everything but its buttons, without a first click to wake it.
            content.background { shape.fill(Color(nsColor: .windowBackgroundColor)) }
                .contentShape(shape).gesture(WindowDragGesture()).allowsWindowActivationEvents(true)
                .overlay(shape.inset(by: 0.5).stroke(.primary.opacity(0.1), lineWidth: 1))
        }
    }
}
