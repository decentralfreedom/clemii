import AppKit
import Combine
import SwiftUI

/// What clemii has to learn before it can write down a meeting, in the order it is shown.
enum MeetingSkill: Int, CaseIterable {
    case words, voices, summary

    var title: String { ["Learning to Listen", "Learning Who Is Who", "Learning to Sum Up"][rawValue] }
    var detail: String { ["Every word, in 25 languages.", "So every sentence gets its name.", "The main points, and what to do next."][rawValue] }
}

/// The first look at Meetings, like setting up an iPhone: one thing on each screen and one button.
/// It fetches everything by itself; nothing has to be chosen, and leaving the page does not stop it.
@MainActor
final class MeetingSetupModel: ObservableObject {
    enum Step { case welcome, working, failed, done }
    /// Whoever sums up on this Mac: somebody is there, nobody is, or Qwen is on its way.
    enum Writer: Equatable { case here, missing, coming(Double) }

    @Published private(set) var step: Step?
    /// How much of everything is here. The page is drawn from this alone, so it never runs ahead.
    @Published private(set) var here: [MeetingSkill: Double] = [:]
    @Published private(set) var timeLeft: String?

    private let meetings: Meetings, onDone: () -> Void
    private let writer: () -> Writer, fetchWriter: () -> Void
    /// What had to come when this was opened. Once here, a part still counts, so the bar never goes back.
    private var megabytes: [MeetingSkill: Double] = [:]
    private var hasBegun = false, isLooking = false, looksAgain = false
    private var speed = DownloadSpeed(), subscription: AnyCancellable?
    private static let qwenMegabytes = 3_060.0

    init(meetings: Meetings, writer: @escaping () -> Writer = MeetingSetupModel.writerOnThisMac, fetchWriter: @escaping () -> Void = MeetingSetupModel.fetchQwen, onDone: @escaping () -> Void) {
        (self.meetings, self.writer, self.fetchWriter, self.onDone) = (meetings, writer, fetchWriter, onDone)
        subscription = meetings.changed.merge(with: AIModelLibrary.shared.changes, LLMRuntime.shared.stateChange).receive(on: RunLoop.main).sink { [weak self] in self?.look() }
        look()
    }

    private static let qwen = LocalAIModel.intelligence(.qwen35_4b)
    static func writerOnThisMac() -> Writer {
        if !MeetingNotes.engines.isEmpty { return .here }
        guard AIModelLibrary.shared.busy(qwen) else { return .missing }
        guard case .downloading(let progress) = LLMRuntime.shared.qwenState(for: .qwen35_4b) else { return .coming(0) }
        return .coming(progress.phase == .preparing ? 1 : progress.fraction ?? 0)
    }
    static func fetchQwen() { if !AIModelLibrary.shared.busy(qwen) { AIModelLibrary.shared.download(qwen) } }

    func amount(_ skill: MeetingSkill) -> Double { here[skill] ?? 0 }
    var current: MeetingSkill { MeetingSkill.allCases.first { amount($0) < 1 } ?? .summary }
    var total: Double { megabytes.values.reduce(0, +) }
    private var arrived: Double { megabytes.reduce(0) { $0 + $1.value * amount($1.key) } }
    var fraction: Double { total > 0 ? arrived / total : 0 }

    /// One look at a time. What changes meanwhile is seen by the next one, so an old answer never
    /// replaces a newer one.
    private func look() {
        guard !isLooking else { looksAgain = true; return }
        isLooking = true
        Task {
            repeat {
                looksAgain = false
                take(await meetings.setup(), writer())
            } while looksAgain
            isLooking = false
        }
    }

    private func take(_ models: Meetings.Setup, _ writer: Writer) {
        var isComing = false, isMissing = false, hasFailed = false
        var next: [MeetingSkill: Double] = [.words: 1, .voices: 1, .summary: 1]
        func weigh(_ size: MeetingModels) {
            if size.words > 0 { megabytes[.words] = size.words }
            if size.voices > 0 { megabytes[.voices] = size.voices }
        }
        switch models {
        case .missing(let size, let failed):
            weigh(size)
            (isMissing, hasFailed) = (true, failed)
            if size.words > 0 { next[.words] = 0 }
            if size.voices > 0 { next[.voices] = 0 }
        case .downloading(let size, let here):
            weigh(size)
            isComing = true
            if size.words > 0 { next[.words] = here.words }
            if size.voices > 0 { next[.voices] = here.voices }
        case .ready: break
        }
        switch writer {
        case .here: break
        case .missing: (megabytes[.summary], next[.summary], isMissing) = (Self.qwenMegabytes, 0, true)
        case .coming(let part): (megabytes[.summary], next[.summary], isComing) = (Self.qwenMegabytes, part, true)
        }
        if writer == .missing, models == .ready { hasFailed = true }
        // Reports may arrive out of order, and what is here does not go away again.
        next.merge(here) { max($0, $1) }
        let step: Step = isComing ? .working : !isMissing ? .done : !hasBegun ? .welcome : hasFailed ? .failed : .working
        if next != here { withAnimation(self.step == nil ? nil : .smooth(duration: 0.6)) { here = next } }
        if step == .working { timeLeft = speed.timeLeft(total: total, arrived: arrived, at: ProcessInfo.processInfo.systemUptime) }
        // The finished page is seen for a moment before the brothers wave.
        if step != self.step { withAnimation(self.step == nil ? nil : .smooth(duration: 0.8).delay(step == .done ? 0.9 : 0)) { self.step = step } }
    }

    /// One click fetches whatever is missing: words, voices, and somebody to sum up if there is nobody.
    func press() {
        if step == .done { return onDone() }
        (hasBegun, speed, timeLeft) = (true, DownloadSpeed(), nil)
        here = here.filter { $0.value >= 1 }
        meetings.getReady()
        if writer() == .missing { fetchWriter() }
        look()
    }
}

/// How long a download still takes, from what arrived in the last seconds.
struct DownloadSpeed {
    private var seen: [(time: TimeInterval, arrived: Double)] = []

    mutating func timeLeft(total: Double, arrived: Double, at time: TimeInterval) -> String? {
        if seen.last.map({ time - $0.time >= 0.5 }) ?? true { seen.append((time, arrived)) }
        seen.removeAll { time - $0.time > 20 }
        // The first seconds say little about the rest.
        guard let first = seen.first, time - first.time >= 4, arrived > first.arrived else { return nil }
        let seconds = (total - arrived) * (time - first.time) / (arrived - first.arrived)
        let minutes = Int((seconds / 60).rounded(.up))
        return seconds < 50 ? "less than a minute left" : minutes <= 1 ? "about a minute left" : minutes <= 90 ? "about \(minutes) minutes left" : nil
    }
}

@MainActor
final class MeetingSetupViewController: NSViewController {
    let model: MeetingSetupModel

    init(model: MeetingSetupModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        LLMRuntime.shared.refreshAppleAvailability()
        let host = NSHostingView(rootView: MeetingSetupView(model: model))
        // The window decides the size, not this page.
        host.sizingOptions = []
        view = host
    }
}

// MARK: - What it looks like

struct MeetingSetupView: View {
    @ObservedObject var model: MeetingSetupModel
    static let size = CGSize(width: 640, height: 640)

    private var title: String {
        switch model.step {
        case .working: model.current.title
        case .failed: "Not Finished"
        case .done: "You\u{2019}re All Set"
        case .welcome, nil: "Meetings"
        }
    }
    private var detail: String {
        switch model.step {
        case .working: model.current.detail
        case .failed: "Check your internet connection and try again."
        case .done: "Join a call and clemii asks whether to write it down."
        case .welcome, nil: "clemii writes down what is said, knows who said it and sums it up."
        }
    }
    private var button: String? {
        switch model.step { case .welcome: "Set Up"; case .failed: "Try Again"; case .done: "Continue"; case .working, nil: nil }
    }
    private var progress: String { ["\(min(99, Int(model.fraction * 100)))%", model.timeLeft].compactMap { $0 }.joined(separator: " \u{00B7} ") }

    var body: some View {
        GeometryReader { room in
            scene.frame(width: Self.size.width, height: Self.size.height)
                // Smaller windows show all of it, a little smaller.
                .scaleEffect(min(1, room.size.width / Self.size.width, room.size.height / Self.size.height))
                .position(x: room.size.width / 2, y: room.size.height / 2)
        }
        .opacity(model.step == nil ? 0 : 1)
    }

    private var scene: some View {
        ZStack(alignment: .top) {
            Color.clear
            ForEach(Brother.allCases, id: \.self) { SetupBrother(brother: $0, step: model.step) }
            if model.step == .working {
                MeetingBeingLearned(model: model).padding(.top, 36)
                    .transition(.scale(scale: 0.86).combined(with: .opacity))
            }
            VStack(spacing: 12) {
                Text(title).font(.system(size: 40, weight: .bold)).accessibilityAddTraits(.isHeader).id(title).transition(.blurReplace)
                Text(detail).font(.system(size: 17)).foregroundStyle(.secondary).id(detail).transition(.opacity)
            }
            .multilineTextAlignment(.center).padding(.top, 376)
            controls.padding(.top, 502)
        }
    }

    /// The button and the bar take turns in one place, so nothing jumps.
    private var controls: some View {
        VStack(spacing: 0) {
            ZStack {
                if let button {
                    Button(action: model.press) { Text(button).frame(width: 220) }
                        .buttonStyle(.borderedProminent).controlSize(.extraLarge).keyboardShortcut(.defaultAction)
                        .accessibilityIdentifier("clemii.meetings.setup")
                        .transition(.opacity)
                } else if model.step == .working {
                    ProgressView(value: model.fraction).frame(width: 300).accessibilityLabel("Setting up Meetings").transition(.opacity)
                }
            }
            .frame(height: 44)
            ZStack {
                if model.step == .welcome {
                    Text("\(ByteCountFormatter.string(fromByteCount: Int64(model.total) * 1_000_000, countStyle: .file)) download").foregroundStyle(.tertiary)
                } else if model.step == .working {
                    VStack(spacing: 6) {
                        Text(progress).monospacedDigit().foregroundStyle(.secondary).transaction { $0.animation = nil }
                        Text("You can go on using your Mac.").foregroundStyle(.tertiary)
                    }
                }
            }
            .font(.system(size: 13)).frame(height: 52)
        }
    }
}

/// A small meeting. It gets its words, then its names, then its summary, each as clemii learns it.
private struct MeetingBeingLearned: View {
    @ObservedObject var model: MeetingSetupModel
    private static let lines: [(name: String, color: Color, text: String, width: CGFloat)] = [
        ("Anna", .orange, "Can we show it on Friday?", 170),
        ("You", .blue, "Yes. I\u{2019}ll send the slides.", 190),
        ("Ben", .green, "Then I\u{2019}ll book the room.", 160),
    ]
    /// Three things for each skill, spread over its download.
    private func has(_ skill: MeetingSkill, _ number: Int) -> Bool { model.amount(skill) >= Double(number + 1) / 4 }
    private var hasSummary: Bool { model.amount(.words) >= 1 && model.amount(.voices) >= 1 && has(.summary, 0) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Team call").font(.system(size: 19, weight: .bold))
            if hasSummary {
                VStack(alignment: .leading, spacing: 8) {
                    Text("The demo is on Friday.").font(.system(size: 14, weight: .medium))
                    if has(.summary, 1) { task("Send the slides", "You") }
                    if has(.summary, 2) { task("Book the room", "Ben") }
                }
                .transition(.blurReplace)
                Divider().transition(.opacity)
            }
            ForEach(Array(Self.lines.enumerated()), id: \.offset) { number, line in
                VStack(alignment: .leading, spacing: 3) {
                    if has(.words, number) {
                        if has(.voices, number) { Text(line.name).font(.system(size: 11, weight: .semibold)).foregroundStyle(line.color).transition(.blurReplace) }
                        Text(line.text).font(.system(size: 14)).foregroundStyle(hasSummary ? .secondary : .primary).transition(.blurReplace)
                    } else {
                        Capsule().fill(.quaternary).frame(width: line.width, height: 9).frame(height: 17).transition(.opacity)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(22)
        .frame(width: 300, height: 316, alignment: .topLeading)
        .background(Color(nsColor: .textBackgroundColor), in: .rect(cornerRadius: 22, style: .continuous))
        .clipShape(.rect(cornerRadius: 22, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(.separator.opacity(0.6)) }
        .shadow(color: .black.opacity(0.12), radius: 24, y: 10)
        .accessibilityHidden(true)
    }

    private func task(_ text: String, _ name: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "circle").foregroundStyle(.tertiary)
            Text(text)
            Text(name).foregroundStyle(.secondary)
        }
        .font(.system(size: 13)).transition(.blurReplace)
    }
}

/// One of the brothers. He floats, steps aside for the meeting and waves when it is done.
private struct SetupBrother: View {
    let brother: Brother, step: MeetingSetupModel.Step?
    @Environment(\.accessibilityReduceMotion) private var isStill
    private static let tallest: CGFloat = 316

    private var place: (x: CGFloat, y: CGFloat, height: CGFloat) {
        switch (step == .working, brother) {
        case (true, .big): (98, 250, 196)
        case (true, .little): (540, 262, 166)
        case (false, .big): (221, 196, 316)
        case (false, .little): (453, 212, 274)
        }
    }

    var body: some View {
        ZStack {
            ForEach([Brother.Pose.listening, .waving], id: \.self) { pose in
                if let picture = brother.picture(pose) {
                    Image(nsImage: picture).resizable().scaledToFit().opacity((pose == .waving) == (step == .done) ? 1 : 0)
                }
            }
        }
        .frame(height: Self.tallest)
        .saturation(step == .failed ? 0.35 : 1)
        .phaseAnimator(isStill ? [0] : [-5, 5]) { $0.offset(y: $1) } animation: { _ in .easeInOut(duration: brother == .big ? 2.4 : 1.9) }
        // Drawn smaller, not laid out again: size and place stay together in flight.
        .scaleEffect(place.height / Self.tallest)
        .offset(x: place.x - MeetingSetupView.size.width / 2, y: place.y - Self.tallest / 2)
        .accessibilityHidden(true)
    }
}
