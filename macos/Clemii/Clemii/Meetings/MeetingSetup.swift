import AppKit
import ClemiiMeetings
import Combine

/// The first look at Meetings, like setting up an iPhone: one thing on each screen and one button.
/// It says what Meetings does, fetches everything by itself, and is done.
@MainActor
final class MeetingSetupViewController: NSViewController {
    /// The last steps are remembered by whoever shows this; nothing here has to be chosen.
    enum Step: Equatable { case welcome, working(Double), failed, done }

    private let meetings: Meetings, onDone: () -> Void
    private let stage = SetupStage(), heading = NSTextField(labelWithString: ""), detail = NSTextField(wrappingLabelWithString: ""), small = NSTextField(labelWithString: "")
    private let bar = NSProgressIndicator(), go = HandButton()
    private(set) var step: Step?
    private var hasBegun = false, megabytes = 0
    private var subscription: AnyCancellable?
    private let library = AIModelLibrary.shared, qwen = LocalAIModel.intelligence(.qwen35_4b)
    private static let qwenMegabytes = 3_060

    init(meetings: Meetings, onDone: @escaping () -> Void) {
        self.meetings = meetings
        self.onDone = onDone
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        (heading.font, heading.alignment) = (.systemFont(ofSize: 40, weight: .bold), .center)
        (detail.font, detail.textColor, detail.alignment, detail.isSelectable) = (.systemFont(ofSize: 17), .secondaryLabelColor, .center, false)
        (small.font, small.textColor, small.alignment) = (.systemFont(ofSize: 12), .tertiaryLabelColor, .center)
        (bar.style, bar.isIndeterminate, bar.minValue, bar.maxValue) = (.bar, false, 0, 1)
        bar.setAccessibilityLabel("Setting up Meetings")
        (go.bezelStyle, go.controlSize, go.target, go.action) = (.rounded, .large, self, #selector(press))
        if #available(macOS 26, *) { go.controlSize = .extraLarge }
        go.setAccessibilityIdentifier("clemii.meetings.setup")
        ClemiiShortcuts.bind(go, to: .confirmDialog)
        let words = NSStackView(views: [stage, heading, detail])
        (words.orientation, words.spacing) = (.vertical, 12)
        words.setCustomSpacing(18, after: stage)
        // The button and the bar take turns in one place, so nothing jumps.
        view = NSView()
        for part in [words, bar, go, small] as [NSView] {
            part.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(part)
        }
        NSLayoutConstraint.activate([
            words.centerXAnchor.constraint(equalTo: view.centerXAnchor), words.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -60),
            stage.heightAnchor.constraint(equalToConstant: 270), stage.widthAnchor.constraint(equalToConstant: 420), detail.widthAnchor.constraint(equalToConstant: 420),
            go.centerXAnchor.constraint(equalTo: view.centerXAnchor), go.topAnchor.constraint(equalTo: words.bottomAnchor, constant: 36), go.widthAnchor.constraint(equalToConstant: 220),
            bar.centerXAnchor.constraint(equalTo: view.centerXAnchor), bar.centerYAnchor.constraint(equalTo: go.centerYAnchor), bar.widthAnchor.constraint(equalToConstant: 260),
            small.centerXAnchor.constraint(equalTo: view.centerXAnchor), small.topAnchor.constraint(equalTo: go.bottomAnchor, constant: 16),
        ])
        LLMRuntime.shared.refreshAppleAvailability()
        subscription = meetings.changed.merge(with: library.changes, LLMRuntime.shared.stateChange).receive(on: RunLoop.main).sink { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        Task {
            let words = await meetings.setup()
            let needsWriter = MeetingNotes.engines.isEmpty, isWriterComing = library.busy(qwen)
            var total = 0.0, arrived = 0.0, isMissing = false, isComing = false
            switch words {
            case .missing(let size, _): (isMissing, megabytes, total) = (true, size, Double(size))
            case .downloading(let part): (isComing, total, arrived) = (true, Double(max(megabytes, 1)), Double(max(megabytes, 1)) * part)
            case .ready: (total, arrived) = (Double(megabytes), Double(megabytes))
            }
            if needsWriter {
                total += Double(Self.qwenMegabytes)
                if isWriterComing { isComing = true } else { isMissing = true }
                if case .downloading(let progress) = LLMRuntime.shared.qwenState(for: .qwen35_4b) { arrived += Double(Self.qwenMegabytes) * (progress.fraction ?? 0) }
            }
            let next: Step = isComing ? .working(total > 0 ? arrived / total : 0) : !isMissing ? .done : hasBegun ? .failed : .welcome
            show(next, megabytes: Int(total))
        }
    }

    private func show(_ next: Step, megabytes: Int) {
        guard next != step else { return }
        if case .working(let part) = next, case .working = step { step = next; bar.doubleValue = part; return }
        if step != nil, view.window != nil {
            let fade = CATransition()
            (fade.type, fade.duration, fade.timingFunction) = (.fade, 0.35, .init(name: .easeOut))
            view.wantsLayer = true
            view.layer?.add(fade, forKey: "step")
        }
        step = next
        let (title, text, button): (String, String, String?) = switch next {
        case .welcome: ("Meetings", "clemii writes down what is said, knows who said it and sums it up.", "Set Up")
        case .working: ("Setting Up", "You can go on using your Mac.", nil)
        case .failed: ("Not Finished", "Check your internet connection and try again.", "Try Again")
        case .done: ("You\u{2019}re All Set", "Join a call and clemii asks whether to write it down.", "Continue")
        }
        switch next {
        case .welcome: stage.show(["setup-listen-big", "setup-listen-little"])
        case .working: stage.fly()
        case .failed: stage.show(["setup-sad"])
        case .done: stage.show(["setup-wave-big", "setup-wave-little"])
        }
        (heading.stringValue, detail.stringValue) = (title, text)
        go.isHidden = button == nil
        go.title = button ?? ""
        bar.isHidden = button != nil
        if case .working(let part) = next { bar.doubleValue = part }
        small.stringValue = next == .welcome ? "25 European languages · \(ByteCountFormatter.string(fromByteCount: Int64(megabytes) * 1_000_000, countStyle: .file)) download" : ""
    }

    /// One click fetches whatever is missing: words, voices, and somebody to sum up if there is nobody.
    @objc private func press() {
        if step == .done { return onDone() }
        hasBegun = true
        meetings.getReady()
        if MeetingNotes.engines.isEmpty, !library.busy(qwen) { library.download(qwen) }
        refresh()
    }
}

/// Where the two brothers are: they float, each at its own pace, or fly round the globe.
private final class SetupStage: NSView {
    private var film: HeroFilmView?
    private var isStill: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    override init(frame: NSRect) { super.init(frame: frame); setAccessibilityElement(false) }
    required init?(coder: NSCoder) { fatalError() }

    private func clear() {
        film?.stop()
        film = nil
        subviews.forEach { $0.removeFromSuperview() }
    }

    private func fill(_ view: NSView) {
        view.translatesAutoresizingMaskIntoConstraints = false
        addSubview(view)
        NSLayoutConstraint.activate([view.topAnchor.constraint(equalTo: topAnchor), view.bottomAnchor.constraint(equalTo: bottomAnchor), view.leadingAnchor.constraint(equalTo: leadingAnchor), view.trailingAnchor.constraint(equalTo: trailingAnchor)])
    }

    /// Each picture is as large as the whole scene, so they stand together as they were made.
    func show(_ names: [String]) {
        clear()
        for (number, name) in names.enumerated() {
            guard let url = Bundle.main.url(forResource: name, withExtension: "webp"), let image = NSImage(contentsOf: url) else { continue }
            let picture = NSImageView(image: image)
            picture.imageScaling = .scaleProportionallyUpOrDown
            for axis in [NSLayoutConstraint.Orientation.horizontal, .vertical] {
                picture.setContentCompressionResistancePriority(.defaultLow, for: axis)
                picture.setContentHuggingPriority(.defaultLow, for: axis)
            }
            picture.wantsLayer = true
            fill(picture)
            guard !isStill else { continue }
            let float = CABasicAnimation(keyPath: "transform.translation.y")
            (float.fromValue, float.toValue, float.duration) = (-5, 5, number == 0 ? 2.4 : 1.9)
            (float.autoreverses, float.repeatCount, float.timingFunction) = (true, .infinity, .init(name: .easeInEaseOut))
            float.timeOffset = Double(number) * 0.8
            // It goes on when the window was hidden for a while.
            float.isRemovedOnCompletion = false
            picture.layer?.add(float, forKey: "float")
        }
    }

    func fly() {
        guard !isStill else { return show(["setup-listen-big", "setup-listen-little"]) }
        clear()
        let film = HeroFilmView()
        self.film = film
        fill(film)
    }

    override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if window == nil { film?.stop() } }
}
