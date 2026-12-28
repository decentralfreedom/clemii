import AppKit
import ClemiiMeetings
import Combine
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Who writes the notes of a meeting. A choice of its own: Live Write sends single sentences, a
/// meeting is everything that everybody said.
@MainActor
enum MeetingNotes {
    enum Engine: Equatable {
        case qwen(LLMRuntime.QwenModel), apple, chatGPT

        var provider: LLMProvider {
            switch self { case .qwen(.qwen35_2b): .qwen35_2b; case .qwen(.qwen35_4b): .qwen35_4b; case .apple: .appleIntelligence; case .chatGPT: .chatGPT }
        }
        /// How many letters of a meeting go into one question.
        @MainActor var room: Int {
            switch self {
            case .qwen: MeetingSummary.partLength
            // Instructions, form and answer need about 2,100 tokens; German has about three letters to one.
            case .apple: min(MeetingSummary.partLength, (LLMRuntime.shared.appleContext - 2_100) * 3)
            case .chatGPT: 20_000
            }
        }
    }

    private static let engineKey = "meetings.notes.engine", lengthKey = "meetings.notes.length", offKey = "meetings.notes.off"
    /// Swapped by tests.
    static var defaults: UserDefaults = .standard
    static var account: ChatGPTAccount = .shared
    static let changes = PassthroughSubject<Void, Never>()

    /// What somebody chose. Nobody has to.
    static var chosen: LLMProvider? {
        get { defaults.string(forKey: engineKey).flatMap(LLMProvider.init).flatMap { $0 == .chatGPT && !account.hasConsent(.meetings) ? nil : $0 } }
        set { defaults.set(newValue?.rawValue, forKey: engineKey); changes.send() }
    }
    /// Whether every new meeting gets its summary by itself. Asked for, it is always written.
    static var isOn: Bool {
        get { !defaults.bool(forKey: offKey) }
        set { defaults.set(!newValue, forKey: offKey); changes.send() }
    }
    static var length: MeetingSummary.Length {
        get { defaults.string(forKey: lengthKey).flatMap(MeetingSummary.Length.init) ?? .standard }
        set { defaults.set(newValue.rawValue, forKey: lengthKey); changes.send() }
    }

    /// Who writes, and who steps in if that does not work out. ChatGPT only if it was chosen and
    /// agreed to; stepping in is always something on this Mac.
    static var engines: [Engine] {
        let runtime = LLMRuntime.shared
        return order(chosen: chosen, isChatGPTReady: account.isUsable, qwen: runtime.summaryModel, isReady: { runtime.isReady(provider: $0) })
    }
    static func order(chosen: LLMProvider?, isChatGPTReady: Bool, qwen: LLMRuntime.QwenModel?, isReady: (LLMProvider) -> Bool) -> [Engine] {
        var out: [Engine] = []
        switch chosen {
        case .chatGPT: if isChatGPTReady { out.append(.chatGPT) }
        case .appleIntelligence: if isReady(.appleIntelligence) { out.append(.apple) }
        case .qwen35_2b, .qwen35_4b: if let chosen, isReady(chosen), let model = LLMRuntime.QwenModel(provider: chosen) { out.append(.qwen(model)) }
        case .off, nil: break
        }
        if out.isEmpty || out == [.chatGPT] {
            if let qwen { out.append(.qwen(qwen)) } else if isReady(.appleIntelligence) { out.append(.apple) }
        }
        return out
    }

    /// Back to this Mac; the account forgets the consent.
    static func withdrawChatGPT() { if defaults.string(forKey: engineKey) == LLMProvider.chatGPT.rawValue { chosen = nil } }

    /// Nobody can write right now, and why.
    @MainActor struct Undecided: LocalizedError {
        let errorDescription: String?
        init() {
            errorDescription = chosen != .chatGPT ? "Choose who writes your meeting notes."
                : ChatGPTAccount.message(for: account.isLimitPaused ? ChatGPTError.usageLimitReached : account.isConnected ? .temporarilyUnavailable : .signInRequired)
        }
    }

    /// ChatGPT holds to a form it is told, and what it answers is checked like every answer.
    static func askChatGPT(_ instructions: String, _ text: String, _ schema: String) async throws -> String {
        // Taken back while a long meeting is read: then nothing more is sent.
        guard account.hasConsent(.meetings) else { throw ChatGPTError.cancelled }
        return try await account.write(instructions: instructions + "\nAnswer with one JSON object and nothing else. It fits this JSON schema:\n" + schema, input: [.init(role: "user", content: text)])
    }
}

extension LLMRuntime {
    /// How many tokens Apple's model takes in at once, question and answer together.
    var appleContext: Int {
        #if canImport(FoundationModels)
        if #available(macOS 26, *) { return SystemLanguageModel.default.contextSize }
        #endif
        return 4_096
    }

    /// Like `fillInForm`, with Apple's model on this Mac.
    func fillInFormApple(instructions: String, text: String, schema: String, freedom: Double = 0) async throws -> String {
        #if canImport(FoundationModels)
        if #available(macOS 26, *) {
            refreshAppleAvailability()
            guard appleAvailability == .available else { throw Error.appleUnavailable("Apple Intelligence is not turned on.") }
            let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: instructions)
            let options = freedom > 0 ? GenerationOptions(temperature: freedom) : GenerationOptions(sampling: .greedy)
            return try await session.respond(to: text, schema: try AppleForm.schema(schema), options: options).content.jsonString
        }
        #endif
        throw Error.appleUnsupportedOS
    }
}

#if canImport(FoundationModels)
/// clemii's forms are JSON schemas; Apple's model wants its own kind.
@available(macOS 26, *)
nonisolated enum AppleForm {
    struct Unknown: Error {}

    static func schema(_ json: String) throws -> GenerationSchema {
        guard let root = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] else { throw Unknown() }
        return try GenerationSchema(root: part(root, "Form"), dependencies: [])
    }

    private static func part(_ form: [String: Any], _ name: String) throws -> DynamicGenerationSchema {
        switch form["type"] as? String {
        case "object":
            // All fields are required, and that list, unlike a dictionary, has an order: what is copied comes before what is made of it.
            guard let fields = form["properties"] as? [String: [String: Any]], let order = form["required"] as? [String], order.count == fields.count else { throw Unknown() }
            return DynamicGenerationSchema(name: name, properties: try order.map { field in
                guard let inner = fields[field] else { throw Unknown() }
                return .init(name: field, schema: try part(inner, name + "_" + field))
            })
        case "array":
            guard let items = form["items"] as? [String: Any] else { throw Unknown() }
            return DynamicGenerationSchema(arrayOf: try part(items, name + "_item"), minimumElements: form["minItems"] as? Int, maximumElements: form["maxItems"] as? Int)
        case "string": return (form["enum"] as? [String]).map { DynamicGenerationSchema(name: name, anyOf: $0) } ?? DynamicGenerationSchema(type: String.self)
        case "integer": return DynamicGenerationSchema(type: Int.self)
        default: throw Unknown()
        }
    }
}
#endif

/// The few things to choose about meeting notes: who writes them, and how much.
@MainActor
final class MeetingNotesOptions: NSStackView {
    private let lengths = NSSegmentedControl(labels: ["Short", "Standard", "Detailed"], trackingMode: .selectOne, target: nil, action: nil)
    private let told = NSTextField(wrappingLabelWithString: ""), byItself = NSSwitch()

    init() {
        super.init(frame: .zero)
        LLMRuntime.shared.refreshAppleAvailability()
        (orientation, alignment, spacing) = (.vertical, .leading, 8)
        func heading(_ text: String) -> NSTextField {
            let label = NSTextField(labelWithString: text)
            (label.font, label.textColor) = (.systemFont(ofSize: 13, weight: .semibold), .secondaryLabelColor)
            return label
        }
        func card(_ view: NSView) -> NSView {
            let card = ControlCenterCardView()
            for view in [card, view] { view.translatesAutoresizingMaskIntoConstraints = false }
            card.addSubview(view)
            NSLayoutConstraint.activate([view.topAnchor.constraint(equalTo: card.topAnchor), view.bottomAnchor.constraint(equalTo: card.bottomAnchor), view.leadingAnchor.constraint(equalTo: card.leadingAnchor), view.trailingAnchor.constraint(equalTo: card.trailingAnchor)])
            return card
        }
        (lengths.target, lengths.action, lengths.selectedSegment) = (self, #selector(choose), MeetingSummary.Length.allCases.firstIndex(of: MeetingNotes.length) ?? 1)
        lengths.setAccessibilityLabel("Length of the notes")
        lengths.setAccessibilityIdentifier("clemii.meetings.notes.length")
        (told.font, told.textColor) = (.systemFont(ofSize: 12), .secondaryLabelColor)
        let engines = card(AIModelControlsView(scope: .meetings)), length = card(ControlCenterKeyValueRow(title: "Length", trailing: lengths, showsSeparator: false))
        (byItself.controlSize, byItself.state, byItself.target, byItself.action) = (.small, MeetingNotes.isOn ? .on : .off, self, #selector(turn))
        byItself.setAccessibilityLabel("Sum up every new meeting")
        byItself.setAccessibilityIdentifier("clemii.meetings.notes.automatic")
        let automatic = card(ControlCenterKeyValueRow(title: "Sum up every new meeting", trailing: byItself, showsSeparator: false))
        setViews([automatic, heading("Who writes"), engines, length, told], in: .top)
        setCustomSpacing(22, after: automatic)
        setCustomSpacing(22, after: engines)
        for view in [automatic, engines, length, told] as [NSView] { view.widthAnchor.constraint(equalTo: widthAnchor).isActive = true }
        tell()
    }
    required init?(coder: NSCoder) { fatalError() }

    private func tell() {
        told.stringValue = switch MeetingNotes.length {
        case .short: "The summary, tasks and decisions."
        case .standard: "The summary, tasks, decisions and what else mattered."
        case .detailed: "Like Standard, with more of what was talked about."
        }
    }
    @objc private func turn() { MeetingNotes.isOn = byItself.state == .on }
    @objc private func choose() { MeetingNotes.length = MeetingSummary.Length.allCases[lengths.selectedSegment]; tell() }
}

/// Who sums meetings up, and how: a small window over the meeting.
@MainActor
final class MeetingNotesSheetController: NSViewController {
    static func show(over controller: NSViewController) {
        guard !(controller.presentedViewControllers ?? []).contains(where: { $0 is MeetingNotesSheetController }) else { return }
        controller.presentAsSheet(MeetingNotesSheetController())
    }

    override func loadView() {
        let done = NSButton(title: "Done", target: self, action: #selector(finish))
        done.bezelStyle = .rounded
        ClemiiShortcuts.bind(done, to: .confirmDialog)
        let header = aiPageHeader(title: "Summaries", detail: "clemii sums up your meetings and changes your notes the way you ask. Recordings always stay on this Mac."), options = MeetingNotesOptions(), buttons = NSStackView(views: [NSView(), done])
        let content = NSStackView(views: [header, options, buttons])
        (content.orientation, content.alignment, content.spacing) = (.vertical, .leading, 20)
        content.translatesAutoresizingMaskIntoConstraints = false
        view = NSView()
        view.addSubview(content)
        NSLayoutConstraint.activate([
            view.widthAnchor.constraint(equalToConstant: 560),
            content.topAnchor.constraint(equalTo: view.topAnchor, constant: 24), content.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -20),
            content.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24), content.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
        ] + [header, options, buttons].map { $0.widthAnchor.constraint(equalTo: content.widthAnchor) })
    }
    @objc private func finish() { dismiss(nil) }
    override func cancelOperation(_: Any?) { finish() }
}
