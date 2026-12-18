import AppKit
import ClemiiProvenance
import SwiftUI

struct ClemiiSelectionEdit: Sendable {
    let context: ClemiiSelectionContext
    let sourceText: String
    let finalText: String
    let origin: ClemiiSelectionContext.Origin
    let usedLocalAI: Bool
    let containsManualEdits: Bool
    let personaName: String?
    let providerName: String?
    let voiceSegments: [ProofManifest.VoiceSegment]
    let startedAt: Date
    let refinedAt: Date?
    /// False when the user turned the Verified light off for this one message.
    let signatureRequested: Bool
}

struct ClemiiEditorRecordingTarget: Sendable {
    let sessionID: UUID
    let applicationName: String
    let bundleIdentifier: String?
}

enum ClemiiEditorVoiceInputState: Equatable {
    case idle
    case listening
    case transcribing
    case error(String)
}

typealias ClemiiConversationalEditGenerator = @MainActor @Sendable (
    _ text: String,
    _ instruction: String,
    _ persona: Profile?,
    _ provider: LLMProvider
) async throws -> String

typealias ClemiiEditingSessionFactory = @MainActor @Sendable (
    _ provider: LLMProvider
) -> any ClemiiConversationalEditingSession

@MainActor
private final class ClemiiClosureEditingSession: ClemiiConversationalEditingSession {
    private let provider: LLMProvider
    private let generator: ClemiiConversationalEditGenerator

    init(provider: LLMProvider, generator: @escaping ClemiiConversationalEditGenerator) {
        self.provider = provider
        self.generator = generator
    }

    func prewarm() {}

    func edit(
        text: String,
        instruction: String,
        persona: Profile?,
        onPartialResult: @escaping @MainActor (ClemiiEditStreamResult) -> Void
    ) async throws -> ClemiiEditStreamResult {
        let explanation: String
        if instruction.localizedCaseInsensitiveContains("short") {
            explanation = "I made it shorter while keeping the original meaning."
        } else if instruction.localizedCaseInsensitiveContains("friend") {
            explanation = "I made the tone friendlier and more natural."
        } else {
            explanation = "I applied your change while preserving the message."
        }
        onPartialResult(ClemiiEditStreamResult(
            assistantMessage: explanation,
            text: "",
            outputTokenCount: nil
        ))
        let output = try await generator(text, instruction, persona, provider)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if output.localizedCaseInsensitiveContains("<message>")
            || output.localizedCaseInsensitiveContains("<output>") {
            guard LLMRuntime.completedEditResponseIsWellFormed(output) else {
                throw LLMRuntime.Error.incompleteResponse
            }
            let result = LLMRuntime.extractCompletedEdit(
                output,
                outputTokenCount: nil,
                instruction: instruction
            )
            onPartialResult(result)
            return result
        }
        let words = output.split(separator: " ", omittingEmptySubsequences: true)
        for index in words.indices {
            try Task.checkCancellation()
            let partial = words[...index].joined(separator: " ")
            onPartialResult(ClemiiEditStreamResult(
                assistantMessage: explanation,
                text: partial,
                outputTokenCount: nil
            ))
            if index != words.indices.last {
                try await Task.sleep(for: .milliseconds(18))
            }
        }
        return ClemiiEditStreamResult(
            assistantMessage: explanation,
            text: output,
            outputTokenCount: words.count
        )
    }
}

@MainActor
final class ClemiiSelectionEditor {
    private var windowController: NSWindowController?
    private var editorViewController: ClemiiSelectionEditorViewController?
    private var continuation: CheckedContinuation<ClemiiSelectionEdit?, Never>?
    private let editingSessionFactory: ClemiiEditingSessionFactory
    var onToggleVoiceInput: (() -> Void)?
    /// Whether a message to this destination would carry a proof. The Verified light only
    /// shows when this is true, so it never promises a proof that would not be published.
    var signatureAvailability: (ClemiiSelectionContext) -> Bool = { context in
        guard Settings.shared.verifiedMessagesEnabled else { return false }
        return VerifiedMessageDestinationPolicy.decision(
            mode: Settings.shared.verifiedMessagesDestinationMode,
            exceptions: Settings.shared.verifiedMessagesAppExceptions,
            websiteExceptions: Settings.shared.verifiedMessagesWebsiteExceptions,
            bundleIdentifier: context.bundleIdentifier,
            applicationName: context.applicationName,
            isSecureField: context.isSecureField,
            websiteHost: context.websiteHost,
            isBrowserAddressOrSearchField: context.isBrowserAddressOrSearchField
        ).allowsProof
    }
    var isPresented: Bool { windowController?.window?.isVisible == true }

    init(editingSessionFactory: @escaping ClemiiEditingSessionFactory = { provider in
        LLMRuntime.shared.makeConversationalEditingSession(provider: provider)
    }) {
        self.editingSessionFactory = editingSessionFactory
    }

    init(editGenerator: @escaping ClemiiConversationalEditGenerator) {
        self.editingSessionFactory = { provider in
            ClemiiClosureEditingSession(provider: provider, generator: editGenerator)
        }
    }

    var focusedRecordingTarget: ClemiiEditorRecordingTarget? {
        guard windowController?.window?.isKeyWindow == true,
              let controller = editorViewController else { return nil }
        return ClemiiEditorRecordingTarget(
            sessionID: controller.sessionID,
            applicationName: controller.context.applicationName,
            bundleIdentifier: controller.context.bundleIdentifier
        )
    }

    func insertVoiceSegment(
        _ segment: ProofManifest.VoiceSegment,
        intoSession sessionID: UUID
    ) -> Bool {
        guard editorViewController?.sessionID == sessionID,
              windowController?.window != nil else { return false }
        editorViewController?.insertVoiceSegment(segment)
        return true
    }

    func updateVoiceInputState(_ state: ClemiiEditorVoiceInputState) {
        editorViewController?.updateVoiceInputState(state)
    }

    func updateVoiceInputLevel(_ level: Float) {
        editorViewController?.updateVoiceInputLevel(level)
    }

    func present(
        context: ClemiiSelectionContext,
        language: String,
        provider: LLMProvider,
        profiles: [Profile],
        activeProfile: Profile,
        origin: ClemiiSelectionContext.Origin
    ) async -> ClemiiSelectionEdit? {
        if continuation != nil {
            // A sheet put away by clicking elsewhere comes back with its draft intact, but only
            // for the same app and when nothing new is selected, or the same selection is still
            // there. Otherwise the shortcut means this app and this selection, so the hidden
            // draft gives way to a new sheet.
            if let hidden = editorViewController?.context,
               Self.resumesHiddenDraft(hidden: hidden, requested: context) {
                windowController?.window?.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
                return nil
            }
            editorViewController?.discard()
            if continuation != nil { finish(with: nil) }
        }
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            let controller = ClemiiSelectionEditorViewController(
                sessionID: UUID(),
                context: context,
                language: language,
                provider: provider,
                profiles: profiles,
                origin: origin,
                signatureAvailable: signatureAvailability(context),
                editingSessionFactory: editingSessionFactory,
                onToggleVoiceInput: { [weak self] in self?.onToggleVoiceInput?() },
                onComplete: { [weak self] result in self?.finish(with: result) }
            )
            let window = ClemiiSheetPanel(contentViewController: controller)
            window.title = origin == .newDraft ? "Compose" : "Edit"
            window.styleMask = [.titled, .closable, .fullSizeContentView]
            window.titleVisibility = .hidden
            window.titlebarAppearsTransparent = true
            [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].forEach {
                window.standardWindowButton($0)?.isHidden = true
            }
            window.backgroundColor = DesignTokens.composerSheet
            window.isMovableByWindowBackground = true
            window.isFloatingPanel = true
            window.hidesOnDeactivate = false
            window.onCancel = { [weak controller] in controller?.cancelFromKeyboard() }
            window.delegate = controller
            controller.fitWindowToContent(animated: false)
            window.center()
            let windowController = NSWindowController(window: window)
            self.editorViewController = controller
            self.windowController = windowController
            windowController.showWindow(nil)
            window.makeKeyAndOrderFront(nil)
            DockPresence.activate()
        }
    }

    static func resumesHiddenDraft(
        hidden: ClemiiSelectionContext,
        requested: ClemiiSelectionContext
    ) -> Bool {
        guard requested.processIdentifier == hidden.processIdentifier else { return false }
        // The selection the sheet was opened for, still selected, is nothing new.
        if requested.origin == hidden.origin,
           requested.destination == hidden.destination,
           requested.originalText == hidden.originalText { return true }
        guard requested.origin == .newDraft else { return false }
        if case .exactRange = requested.destination { return false }
        return true
    }

    private func finish(with result: ClemiiSelectionEdit?) {
        windowController?.close()
        windowController = nil
        editorViewController = nil
        continuation?.resume(returning: result)
        continuation = nil
    }
}

/// One sheet, one action. The message is the screen, inserting it is the action, and the only
/// other control is a single line to tell clemii what to change. clemii answers in one line.
@MainActor
final class ClemiiSelectionEditorViewController: NSViewController, NSWindowDelegate, NSTextViewDelegate {
    private enum VoiceTarget { case message, request }

    let sessionID: UUID
    fileprivate let context: ClemiiSelectionContext

    private let language: String
    private var provider: LLMProvider
    private let profiles: [Profile]
    private let origin: ClemiiSelectionContext.Origin
    private let signatureAvailable: Bool
    private var signatureRequested: Bool
    private let editingSessionFactory: ClemiiEditingSessionFactory
    private var editingSession: any ClemiiConversationalEditingSession
    private let onComplete: (ClemiiSelectionEdit?) -> Void
    private let onToggleVoiceInput: () -> Void
    private let startedAt = Date()
    private let state: ClemiiSelectionEditorState

    private let listeningRule = ClemiiSemanticSurfaceView(fillColor: DesignTokens.ember, cornerRadius: 1)
    private let destinationLabel = NSTextField(labelWithString: "")
    private let liveLabel = NSTextField(labelWithString: "")
    private let levelMeter = ClemiiLevelMeter()
    private var levelMeterHeight: NSLayoutConstraint?
    private let messageScroll = NSScrollView()
    private let messageTextView = ClemiiMessageTextView()
    private var messageHeight: NSLayoutConstraint?
    private let originalOverlay = ClemiiSemanticSurfaceView(fillColor: DesignTokens.composerSheet, cornerRadius: 0)
    private let originalText = NSTextField(wrappingLabelWithString: "")
    private let peekButton = ClemiiHoldButton()
    private let noteRow = NSStackView()
    private let noteSurface = ClemiiSemanticSurfaceView(fillColor: .clear, cornerRadius: 14)
    private let moreButton = NSButton(title: "More", target: nil, action: nil)
    private let answerScroll = NSScrollView()
    private let answerTextView = NSTextView()
    private var answerHeight: NSLayoutConstraint?
    private var isAnswerOpen = false
    private let noteDot = ClemiiSemanticSurfaceView(fillColor: DesignTokens.ember, cornerRadius: 3)
    private let noteLabel = NSTextField(wrappingLabelWithString: "")
    private let undoButton = NSButton(title: "Undo", target: nil, action: nil)
    private let requestRow = NSStackView()
    private let requestScroll = NSScrollView()
    private let requestTextView = ClemiiRequestTextView()
    private let requestPlaceholder = NSTextField(labelWithString: "Tell clemii what to change")
    private var requestHeight: NSLayoutConstraint?
    private let modelButton = NSButton(title: "", target: nil, action: nil)
    private let modelMenu = NSMenu()
    private let microphoneButton = ClemiiMicrophoneButton()
    private let hintLabel = NSTextField(labelWithString: "")
    private let insertControl = ClemiiSemanticSurfaceView(fillColor: DesignTokens.composerInk, cornerRadius: 12)
    private let signatureLight = ClemiiStatusLight()
    private let insertButton = NSButton(title: "", target: nil, action: nil)

    private var isApplyingProgrammaticChange = false
    private var isGenerating = false
    private var isCompleting = false
    private var generationTask: Task<Void, Never>?
    private var generationStartedAt: Date?
    private var generationHasAssistantOutput = false
    private var generationProgressTimer: Timer?
    private var liveBlinkTimer: Timer?
    private var voiceInputState: ClemiiEditorVoiceInputState = .idle
    private var requestedVoiceTarget: VoiceTarget?
    private var voiceTarget: VoiceTarget = .message
    private var voiceSegments: [ProofManifest.VoiceSegment] = []

    private static let sheetWidth: CGFloat = 600
    private static let messageMinimumHeight: CGFloat = 112
    private static let messageMaximumHeight: CGFloat = 340
    private static let leadingInset: CGFloat = 32
    private static let trailingInset: CGFloat = 24

    init(
        sessionID: UUID,
        context: ClemiiSelectionContext,
        language: String,
        provider: LLMProvider,
        profiles: [Profile],
        origin: ClemiiSelectionContext.Origin,
        signatureAvailable: Bool,
        editingSessionFactory: @escaping ClemiiEditingSessionFactory,
        onToggleVoiceInput: @escaping () -> Void,
        onComplete: @escaping (ClemiiSelectionEdit?) -> Void
    ) {
        self.sessionID = sessionID
        self.context = context
        self.language = language
        self.provider = provider
        self.profiles = profiles
        self.origin = origin
        self.signatureAvailable = signatureAvailable
        self.signatureRequested = signatureAvailable
        self.editingSessionFactory = editingSessionFactory
        self.editingSession = editingSessionFactory(provider)
        self.onToggleVoiceInput = onToggleVoiceInput
        self.onComplete = onComplete
        self.state = ClemiiSelectionEditorState(originalText: context.originalText)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: Layout

    override func loadView() {
        let root = ClemiiSemanticSurfaceView(fillColor: DesignTokens.composerSheet, cornerRadius: 0)
        view = root

        let header = makeHeader()
        let message = makeMessage()
        let note = makeNote()
        let rule = ClemiiSemanticSurfaceView(fillColor: DesignTokens.composerRule, cornerRadius: 0)
        let request = makeRequestRow()
        let action = makeActionRow()

        let column = NSStackView(views: [header, levelMeter, message, note, rule, request, action])
        column.orientation = .vertical
        column.alignment = .leading
        column.spacing = 0
        column.setCustomSpacing(10, after: header)
        column.setCustomSpacing(10, after: levelMeter)
        column.setCustomSpacing(8, after: message)
        column.setCustomSpacing(14, after: note)
        column.setCustomSpacing(16, after: request)
        column.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(column)

        listeningRule.alphaValue = 0
        listeningRule.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(listeningRule)

        let meterHeight = levelMeter.heightAnchor.constraint(equalToConstant: 0)
        levelMeterHeight = meterHeight
        let showsRequest = provider != .off
        rule.isHidden = !showsRequest
        request.isHidden = !showsRequest

        NSLayoutConstraint.activate([
            root.widthAnchor.constraint(equalToConstant: Self.sheetWidth),
            column.topAnchor.constraint(equalTo: root.topAnchor, constant: 22),
            column.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: Self.leadingInset),
            column.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -Self.trailingInset),
            column.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -20),
            listeningRule.topAnchor.constraint(equalTo: root.topAnchor),
            listeningRule.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 18),
            listeningRule.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -18),
            listeningRule.heightAnchor.constraint(equalToConstant: 2),
            header.widthAnchor.constraint(equalTo: column.widthAnchor),
            levelMeter.widthAnchor.constraint(equalTo: column.widthAnchor),
            meterHeight,
            message.widthAnchor.constraint(equalTo: column.widthAnchor),
            note.widthAnchor.constraint(equalTo: column.widthAnchor),
            rule.widthAnchor.constraint(equalTo: column.widthAnchor),
            rule.heightAnchor.constraint(equalToConstant: 1),
            request.widthAnchor.constraint(equalTo: column.widthAnchor),
            action.widthAnchor.constraint(equalTo: column.widthAnchor),
        ])
        levelMeter.isHidden = true
        setMessageText(state.currentText)
        setNote(nil)
        updateHint()
        updateInsertControl()
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        view.window?.makeFirstResponder(messageTextView)
        messageTextView.setSelectedRange(NSRange(location: messageTextView.string.utf16.count, length: 0))
        editingSession.prewarm()
    }

    private func makeHeader() -> NSView {
        destinationLabel.attributedStringValue = destinationTitle()
        destinationLabel.setAccessibilityIdentifier("clemii.editor.destination")
        destinationLabel.lineBreakMode = .byTruncatingTail
        destinationLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        liveLabel.font = .systemFont(ofSize: 10.5, weight: .semibold)
        liveLabel.alphaValue = 0
        liveLabel.setAccessibilityIdentifier("clemii.editor.live")

        let row = NSStackView(views: [destinationLabel, NSView(), liveLabel])
        row.orientation = .horizontal
        row.alignment = .firstBaseline
        row.translatesAutoresizingMaskIntoConstraints = false
        return row
    }

    private func destinationTitle() -> NSAttributedString {
        let lead = origin == .newDraft ? "To" : "Editing in"
        let name = context.websiteHost ?? context.applicationName
        let tail = context.websiteHost == nil ? "" : "in \(context.applicationName)"
        let title = NSMutableAttributedString()
        let quiet: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 10.5, weight: .medium),
            .foregroundColor: DesignTokens.composerSoft,
            .kern: 1.3,
        ]
        var strong = quiet
        strong[.font] = NSFont.systemFont(ofSize: 10.5, weight: .semibold)
        strong[.foregroundColor] = DesignTokens.composerMuted
        title.append(NSAttributedString(string: lead.uppercased() + "  ", attributes: quiet))
        title.append(NSAttributedString(string: name.uppercased(), attributes: strong))
        if !tail.isEmpty {
            title.append(NSAttributedString(string: "  " + tail.uppercased(), attributes: quiet))
        }
        return title
    }

    private func makeMessage() -> NSView {
        let container = NSView()
        container.translatesAutoresizingMaskIntoConstraints = false

        messageScroll.borderType = .noBorder
        messageScroll.drawsBackground = false
        messageScroll.hasVerticalScroller = false
        messageScroll.autohidesScrollers = true
        messageScroll.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(messageScroll)

        messageTextView.font = Self.messageFont
        messageTextView.textColor = DesignTokens.composerInk
        messageTextView.insertionPointColor = DesignTokens.ember
        messageTextView.backgroundColor = .clear
        messageTextView.drawsBackground = false
        messageTextView.isRichText = false
        messageTextView.allowsUndo = true
        messageTextView.isAutomaticQuoteSubstitutionEnabled = false
        messageTextView.isAutomaticDashSubstitutionEnabled = false
        messageTextView.isAutomaticTextReplacementEnabled = false
        messageTextView.textContainerInset = NSSize(width: 0, height: 4)
        messageTextView.textContainer?.lineFragmentPadding = 0
        messageTextView.defaultParagraphStyle = Self.messageParagraphStyle
        messageTextView.typingAttributes = messageAttributes(color: DesignTokens.composerInk)
        messageTextView.delegate = self
        messageTextView.onCancel = { [weak self] in self?.cancelFromKeyboard() }
        messageTextView.onPasteRefused = { [weak self] in
            NSSound.beep()
            self?.setNote("Your message takes only what you type or say. Paste into the line below to ask clemii.")
        }
        messageTextView.setAccessibilityIdentifier("clemii.editor.compose.text")
        messageTextView.setAccessibilityLabel("Message")
        messageScroll.documentView = messageTextView

        originalOverlay.isHidden = true
        originalOverlay.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(originalOverlay)
        originalText.maximumNumberOfLines = 0
        originalText.setAccessibilityIdentifier("clemii.editor.original")
        originalText.translatesAutoresizingMaskIntoConstraints = false
        originalOverlay.addSubview(originalText)

        peekButton.toolTip = "Hold to see your text before clemii changed it"
        peekButton.setAccessibilityIdentifier("clemii.editor.peek")
        peekButton.setAccessibilityLabel("Show the text before clemii changed it")
        peekButton.onPress = { [weak self] in self?.setPeeking(true) }
        peekButton.onRelease = { [weak self] in self?.setPeeking(false) }
        peekButton.isHidden = true
        peekButton.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(peekButton)

        let height = messageScroll.heightAnchor.constraint(equalToConstant: Self.messageMinimumHeight)
        messageHeight = height
        NSLayoutConstraint.activate([
            messageScroll.topAnchor.constraint(equalTo: container.topAnchor),
            messageScroll.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            messageScroll.trailingAnchor.constraint(equalTo: peekButton.leadingAnchor, constant: -12),
            messageScroll.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            height,
            originalOverlay.topAnchor.constraint(equalTo: messageScroll.topAnchor),
            originalOverlay.leadingAnchor.constraint(equalTo: messageScroll.leadingAnchor),
            originalOverlay.trailingAnchor.constraint(equalTo: messageScroll.trailingAnchor),
            originalOverlay.bottomAnchor.constraint(equalTo: messageScroll.bottomAnchor),
            originalText.topAnchor.constraint(equalTo: originalOverlay.topAnchor, constant: 4),
            originalText.leadingAnchor.constraint(equalTo: originalOverlay.leadingAnchor),
            originalText.trailingAnchor.constraint(equalTo: originalOverlay.trailingAnchor),
            peekButton.topAnchor.constraint(equalTo: container.topAnchor, constant: 2),
            peekButton.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            peekButton.widthAnchor.constraint(equalToConstant: 28),
            peekButton.heightAnchor.constraint(equalToConstant: 28),
        ])
        return container
    }

    private func makeNote() -> NSView {
        noteLabel.font = .systemFont(ofSize: 13.5)
        noteLabel.textColor = DesignTokens.composerMuted
        noteLabel.maximumNumberOfLines = 2
        noteLabel.lineBreakMode = .byWordWrapping
        noteLabel.cell?.truncatesLastVisibleLine = true
        noteLabel.setAccessibilityIdentifier("clemii.editor.note")
        noteLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        undoButton.isBordered = false
        undoButton.bezelStyle = .inline
        undoButton.attributedTitle = NSAttributedString(string: "Undo", attributes: [
            .font: NSFont.systemFont(ofSize: 13.5),
            .foregroundColor: DesignTokens.composerInk,
            .underlineStyle: NSUnderlineStyle.single.rawValue,
            .underlineColor: DesignTokens.composerSoft,
        ])
        undoButton.target = self
        undoButton.action = #selector(undoLastChange)
        undoButton.setAccessibilityIdentifier("clemii.editor.undo")
        undoButton.isHidden = true

        noteDot.translatesAutoresizingMaskIntoConstraints = false
        let dotHolder = NSView()
        dotHolder.translatesAutoresizingMaskIntoConstraints = false
        dotHolder.addSubview(noteDot)
        NSLayoutConstraint.activate([
            dotHolder.widthAnchor.constraint(equalToConstant: 6),
            dotHolder.heightAnchor.constraint(equalToConstant: 18),
            noteDot.widthAnchor.constraint(equalToConstant: 6),
            noteDot.heightAnchor.constraint(equalToConstant: 6),
            noteDot.centerXAnchor.constraint(equalTo: dotHolder.centerXAnchor),
            noteDot.centerYAnchor.constraint(equalTo: dotHolder.centerYAnchor),
        ])

        moreButton.isBordered = false
        moreButton.bezelStyle = .inline
        moreButton.target = self
        moreButton.action = #selector(toggleAnswer)
        moreButton.setAccessibilityIdentifier("clemii.editor.more")
        moreButton.isHidden = true
        setMoreTitle("More")

        // A long answer opens in place: the whole text, readable and selectable, scrolling past a cap.
        answerTextView.isEditable = false
        answerTextView.isSelectable = true
        answerTextView.drawsBackground = false
        answerTextView.textContainerInset = .zero
        answerTextView.textContainer?.lineFragmentPadding = 0
        answerTextView.setAccessibilityIdentifier("clemii.editor.answer")
        answerScroll.documentView = answerTextView
        answerScroll.drawsBackground = false
        answerScroll.borderType = .noBorder
        answerScroll.hasVerticalScroller = true
        answerScroll.autohidesScrollers = true
        answerScroll.isHidden = true
        answerScroll.translatesAutoresizingMaskIntoConstraints = false
        let answerHeight = answerScroll.heightAnchor.constraint(equalToConstant: 0)
        self.answerHeight = answerHeight
        answerHeight.isActive = true

        let text = NSStackView(views: [noteLabel, answerScroll])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 0
        text.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        answerScroll.widthAnchor.constraint(equalTo: text.widthAnchor).isActive = true

        noteRow.setViews([dotHolder, text, undoButton, moreButton], in: .leading)
        noteRow.orientation = .horizontal
        noteRow.alignment = .top
        noteRow.spacing = 10
        noteRow.translatesAutoresizingMaskIntoConstraints = false
        noteSurface.addSubview(noteRow)
        noteSurface.translatesAutoresizingMaskIntoConstraints = false
        noteSurface.isHidden = true
        NSLayoutConstraint.activate([
            noteRow.topAnchor.constraint(equalTo: noteSurface.topAnchor),
            noteRow.leadingAnchor.constraint(equalTo: noteSurface.leadingAnchor),
            noteRow.trailingAnchor.constraint(equalTo: noteSurface.trailingAnchor),
            noteRow.bottomAnchor.constraint(equalTo: noteSurface.bottomAnchor),
        ])
        return noteSurface
    }

    private func setMoreTitle(_ title: String) {
        moreButton.attributedTitle = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 13.5),
            .foregroundColor: DesignTokens.composerInk,
            .underlineStyle: NSUnderlineStyle.single.rawValue,
            .underlineColor: DesignTokens.composerSoft,
        ])
        moreButton.setAccessibilityLabel(title == "More" ? "Show the whole answer" : "Show less")
    }

    private func makeRequestRow() -> NSView {
        requestTextView.font = .systemFont(ofSize: 15)
        requestTextView.textColor = DesignTokens.composerInk
        requestTextView.insertionPointColor = DesignTokens.ember
        requestTextView.drawsBackground = false
        requestTextView.isRichText = false
        requestTextView.allowsUndo = true
        requestTextView.isAutomaticQuoteSubstitutionEnabled = false
        requestTextView.isAutomaticDashSubstitutionEnabled = false
        requestTextView.textContainerInset = NSSize(width: 0, height: 6)
        requestTextView.textContainer?.lineFragmentPadding = 0
        let requestStyle = NSMutableParagraphStyle()
        requestStyle.lineHeightMultiple = 1.12
        requestTextView.defaultParagraphStyle = requestStyle
        requestTextView.typingAttributes = [
            .font: NSFont.systemFont(ofSize: 15),
            .foregroundColor: DesignTokens.composerInk,
            .paragraphStyle: requestStyle,
        ]
        requestTextView.delegate = self
        requestTextView.onSubmit = { [weak self] in self?.sendInstruction() }
        requestTextView.onCancel = { [weak self] in self?.cancelFromKeyboard() }
        requestTextView.setAccessibilityIdentifier("clemii.editor.ai.prompt")
        requestTextView.setAccessibilityLabel("Tell clemii what to change")
        requestScroll.documentView = requestTextView
        requestScroll.drawsBackground = false
        requestScroll.borderType = .noBorder
        requestScroll.hasVerticalScroller = false
        requestScroll.autohidesScrollers = true
        requestScroll.translatesAutoresizingMaskIntoConstraints = false

        requestPlaceholder.font = .systemFont(ofSize: 15)
        requestPlaceholder.textColor = DesignTokens.composerSoft
        requestPlaceholder.translatesAutoresizingMaskIntoConstraints = false
        let requestBox = NSView()
        requestBox.translatesAutoresizingMaskIntoConstraints = false
        requestBox.addSubview(requestScroll)
        requestBox.addSubview(requestPlaceholder)
        let requestHeight = requestScroll.heightAnchor.constraint(equalToConstant: Self.requestMinimumHeight)
        self.requestHeight = requestHeight
        NSLayoutConstraint.activate([
            requestScroll.topAnchor.constraint(equalTo: requestBox.topAnchor),
            requestScroll.leadingAnchor.constraint(equalTo: requestBox.leadingAnchor),
            requestScroll.trailingAnchor.constraint(equalTo: requestBox.trailingAnchor),
            requestScroll.bottomAnchor.constraint(equalTo: requestBox.bottomAnchor),
            requestHeight,
            requestPlaceholder.leadingAnchor.constraint(equalTo: requestBox.leadingAnchor),
            requestPlaceholder.topAnchor.constraint(equalTo: requestBox.topAnchor, constant: 6),
        ])
        requestBox.setContentHuggingPriority(.defaultLow, for: .horizontal)
        requestBox.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        microphoneButton.target = self
        microphoneButton.action = #selector(speakRequest)
        microphoneButton.toolTip = "Speak what to change"
        microphoneButton.setAccessibilityIdentifier("clemii.editor.ai.microphone")
        microphoneButton.setAccessibilityLabel("Speak what to change")

        configureModelButton()

        requestRow.setViews([requestBox, modelButton, microphoneButton], in: .leading)
        requestRow.orientation = .horizontal
        requestRow.alignment = .top
        requestRow.spacing = 12
        requestRow.edgeInsets = NSEdgeInsets(top: 8, left: 0, bottom: 0, right: 0)
        requestRow.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            microphoneButton.widthAnchor.constraint(equalToConstant: 28),
            microphoneButton.heightAnchor.constraint(equalToConstant: 32),
            modelButton.heightAnchor.constraint(equalToConstant: 32),
        ])
        return requestRow
    }

    private func makeActionRow() -> NSView {
        hintLabel.font = .systemFont(ofSize: 12)
        hintLabel.textColor = DesignTokens.composerSoft
        hintLabel.setAccessibilityIdentifier("clemii.editor.ai.voice.status")
        hintLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        signatureLight.target = self
        signatureLight.action = #selector(toggleSignature)
        signatureLight.setAccessibilityIdentifier("clemii.editor.verified")
        signatureLight.isHidden = !signatureAvailable

        insertButton.isBordered = false
        insertButton.bezelStyle = .inline
        insertButton.target = self
        insertButton.action = #selector(acceptCurrentText)
        insertButton.keyEquivalent = "\r"
        insertButton.keyEquivalentModifierMask = .command
        insertButton.setAccessibilityIdentifier("clemii.editor.accept")

        let content = NSStackView(views: [signatureLight, insertButton])
        content.orientation = .horizontal
        content.alignment = .centerY
        content.spacing = 9
        content.edgeInsets = NSEdgeInsets(top: 0, left: signatureAvailable ? 13 : 18, bottom: 0, right: 18)
        content.translatesAutoresizingMaskIntoConstraints = false
        insertControl.addSubview(content)
        insertControl.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: insertControl.topAnchor),
            content.bottomAnchor.constraint(equalTo: insertControl.bottomAnchor),
            content.leadingAnchor.constraint(equalTo: insertControl.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: insertControl.trailingAnchor),
            insertControl.heightAnchor.constraint(equalToConstant: 42),
            signatureLight.widthAnchor.constraint(equalToConstant: 18),
            signatureLight.heightAnchor.constraint(equalToConstant: 18),
        ])

        let row = NSStackView(views: [hintLabel, NSView(), insertControl])
        row.orientation = .horizontal
        row.alignment = .centerY
        row.translatesAutoresizingMaskIntoConstraints = false
        return row
    }

    /// The active model stays visible but quiet, and can be switched between requests.
    private func configureModelButton() {
        modelMenu.removeAllItems()
        var providers = LLMProvider.engineCatalog.filter {
            $0 == provider || LLMRuntime.shared.isReady(provider: $0)
        }
        if !providers.contains(provider), provider != .off {
            providers.insert(provider, at: 0)
        }
        for candidate in providers {
            let item = NSMenuItem(
                title: Self.modelTitle(candidate),
                action: #selector(selectModel(_:)),
                keyEquivalent: ""
            )
            item.target = self
            item.tag = LLMProvider.engineCatalog.firstIndex(of: candidate).map { $0 + 1 } ?? 0
            item.state = candidate == provider ? .on : .off
            modelMenu.addItem(item)
        }
        let title = Self.modelTitle(provider)
        modelButton.attributedTitle = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 11.5),
            .foregroundColor: DesignTokens.composerSoft,
        ])
        modelButton.isBordered = false
        modelButton.bezelStyle = .inline
        modelButton.target = self
        modelButton.action = #selector(showModelMenu(_:))
        modelButton.toolTip = "The AI that changes your message. Click to switch."
        modelButton.setAccessibilityIdentifier("clemii.editor.ai.model")
        modelButton.setAccessibilityLabel("AI model, \(title)")
        modelButton.setContentHuggingPriority(.required, for: .horizontal)
    }

    static func modelTitle(_ provider: LLMProvider) -> String {
        provider.displayName
    }

    @objc private func showModelMenu(_ sender: NSButton) {
        guard !isGenerating else { NSSound.beep(); return }
        modelMenu.popUp(
            positioning: modelMenu.items.first(where: { $0.state == .on }),
            at: NSPoint(x: sender.bounds.minX, y: sender.bounds.maxY + 6),
            in: sender
        )
    }

    @objc private func selectModel(_ sender: NSMenuItem) {
        let index = sender.tag - 1
        guard !isGenerating, LLMProvider.engineCatalog.indices.contains(index) else { return }
        let selection = LLMProvider.engineCatalog[index]
        guard selection != provider else { return }
        provider = selection
        editingSession = editingSessionFactory(selection)
        editingSession.prewarm()
        configureModelButton()
    }

    private static let messageFont = NSFont.systemFont(ofSize: 21)
    private static let requestMinimumHeight: CGFloat = 32
    private static let requestMaximumHeight: CGFloat = 126
    private static let answerMaximumHeight: CGFloat = 220

    private static let messageParagraphStyle: NSParagraphStyle = {
        let style = NSMutableParagraphStyle()
        style.lineHeightMultiple = 1.18
        return style
    }()

    private func messageAttributes(color: NSColor) -> [NSAttributedString.Key: Any] {
        [
            .font: Self.messageFont,
            .foregroundColor: color,
            .paragraphStyle: Self.messageParagraphStyle,
            .kern: -0.3,
        ]
    }

    /// Grows the sheet with its message, keeping the top edge where it is.
    func fitWindowToContent(animated: Bool) {
        guard let window = view.window else { return }
        view.layoutSubtreeIfNeeded()
        let content = NSRect(origin: .zero, size: view.fittingSize)
        let target = window.frameRect(forContentRect: content)
        var frame = window.frame
        guard abs(frame.height - target.height) > 0.5 || abs(frame.width - target.width) > 0.5 else { return }
        frame.origin.y += frame.height - target.height
        frame.size = target.size
        window.setFrame(frame, display: true, animate: animated && !Self.reduceMotion)
    }

    private func updateMessageHeight() {
        guard let messageHeight,
              let layoutManager = messageTextView.layoutManager,
              let container = messageTextView.textContainer else { return }
        layoutManager.ensureLayout(for: container)
        let used = ceil(layoutManager.usedRect(for: container).height) + messageTextView.textContainerInset.height * 2
        let target = min(Self.messageMaximumHeight, max(Self.messageMinimumHeight, used))
        messageScroll.hasVerticalScroller = used > Self.messageMaximumHeight
        guard abs(messageHeight.constant - target) > 0.5 else { return }
        messageHeight.constant = target
        fitWindowToContent(animated: false)
    }

    // MARK: Message

    private func setMessageText(_ text: String) {
        isApplyingProgrammaticChange = true
        messageTextView.string = text
        messageTextView.textStorage?.setAttributes(
            messageAttributes(color: DesignTokens.composerInk),
            range: NSRange(location: 0, length: (text as NSString).length)
        )
        // A programmatic change is a version, not a keystroke: the text view's own undo stack
        // must never step an AI revision back behind the editor state's back.
        messageTextView.undoManager?.removeAllActions(withTarget: messageTextView.textStorage as Any)
        messageTextView.undoManager?.removeAllActions()
        isApplyingProgrammaticChange = false
        updateMessageHeight()
        updatePeekButton()
        updateInsertControl()
    }

    func textDidChange(_ notification: Notification) {
        if notification.object as AnyObject? === requestTextView {
            setAnswerOpen(false, animated: true)
            updateRequestHeight()
            return
        }
        guard notification.object as AnyObject? === messageTextView, !isApplyingProgrammaticChange else { return }
        if !originalOverlay.isHidden { setPeeking(false) }
        state.setManualText(messageTextView.string)
        if !isGenerating { setNote(nil) }
        updateMessageHeight()
        updatePeekButton()
        updateInsertControl()
    }

    private func updatePeekButton() {
        let before = state.textBeforeAI
        peekButton.isHidden = before == nil || before == state.currentText
        if peekButton.isHidden, !originalOverlay.isHidden { setPeeking(false) }
    }

    /// Shows the text as it was before clemii's AI changed it, read-only, while the control is held.
    private func setPeeking(_ peeking: Bool) {
        if peeking {
            guard let before = state.textBeforeAI else { return }
            originalText.attributedStringValue = NSAttributedString(
                string: before,
                attributes: messageAttributes(color: DesignTokens.composerMuted)
            )
            originalText.setAccessibilityLabel(before)
        }
        originalOverlay.isHidden = !peeking
        peekButton.isActive = peeking
        updateHint()
    }

    // MARK: clemii's one line

    /// Two lines are the note. A longer answer offers More, which opens it in place.
    private func setNote(_ text: String?, undoable: Bool = false, isError: Bool = false) {
        let value = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        setAnswerOpen(false, animated: false)
        noteLabel.stringValue = value
        noteLabel.textColor = isError ? DesignTokens.danger : DesignTokens.composerMuted
        noteDot.fillColor = isError ? DesignTokens.danger : DesignTokens.ember
        noteLabel.setAccessibilityLabel(value)
        undoButton.isHidden = !undoable
        moreButton.isHidden = isGenerating || !Self.needsMoreThanTwoLines(value, width: noteTextWidth)
        let hidden = value.isEmpty
        if noteSurface.isHidden != hidden {
            noteSurface.isHidden = hidden
            fitWindowToContent(animated: true)
        } else {
            DispatchQueue.main.async { [weak self] in self?.fitWindowToContent(animated: false) }
        }
    }

    private var noteTextWidth: CGFloat {
        // The column width less the dot, the spacing and room for More.
        Self.sheetWidth - Self.leadingInset - Self.trailingInset - 6 - 10 - 56
    }

    static func needsMoreThanTwoLines(_ text: String, width: CGFloat) -> Bool {
        guard !text.isEmpty, width > 0 else { return false }
        let font = NSFont.systemFont(ofSize: 13.5)
        let bounds = (text as NSString).boundingRect(
            with: NSSize(width: width, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: [.font: font]
        )
        let lineHeight = NSLayoutManager().defaultLineHeight(for: font)
        return ceil(bounds.height) > lineHeight * 2 + 1
    }

    @objc private func toggleAnswer() {
        setAnswerOpen(!isAnswerOpen, animated: true)
    }

    private func setAnswerOpen(_ open: Bool, animated: Bool) {
        guard open != isAnswerOpen else { return }
        isAnswerOpen = open
        if open {
            let style = NSMutableParagraphStyle()
            style.lineHeightMultiple = 1.22
            answerTextView.textStorage?.setAttributedString(NSAttributedString(
                string: noteLabel.stringValue,
                attributes: [
                    .font: NSFont.systemFont(ofSize: 14.5),
                    .foregroundColor: DesignTokens.composerInk,
                    .paragraphStyle: style,
                ]
            ))
            let width = noteTextWidth - 24
            answerTextView.frame.size.width = width
            answerTextView.textContainer?.containerSize = NSSize(width: width, height: .greatestFiniteMagnitude)
            if let layoutManager = answerTextView.layoutManager, let container = answerTextView.textContainer {
                layoutManager.ensureLayout(for: container)
                let used = ceil(layoutManager.usedRect(for: container).height)
                answerHeight?.constant = min(Self.answerMaximumHeight, used)
                answerScroll.hasVerticalScroller = used > Self.answerMaximumHeight
            }
            answerScroll.contentView.scroll(to: .zero)
        }
        noteLabel.isHidden = open
        answerScroll.isHidden = !open
        noteSurface.fillColor = open ? DesignTokens.composerChip : .clear
        noteRow.edgeInsets = open
            ? NSEdgeInsets(top: 14, left: 16, bottom: 14, right: 16)
            : NSEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
        setMoreTitle(open ? "Less" : "More")
        fitWindowToContent(animated: animated)
    }

    private func updateHint() {
        let text: String
        switch voiceInputState {
        case .listening: text = "Listening…"
        case .transcribing: text = "Transcribing on this Mac…"
        case .error, .idle:
            if !originalOverlay.isHidden {
                text = "Before clemii changed it. Click ◐ to go back."
            } else if !peekButton.isHidden {
                text = "Hold ◐ to see it before clemii"
            } else {
                text = "Hold fn to talk"
            }
        }
        hintLabel.stringValue = text
        hintLabel.setAccessibilityLabel(text)
    }

    // MARK: The one action

    private func updateInsertControl() {
        let title = origin == .newDraft ? "Insert" : "Replace"
        let color = DesignTokens.composerSheet
        let label = NSMutableAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 14, weight: .medium),
            .foregroundColor: color,
        ])
        label.append(NSAttributedString(string: "   ⌘↩", attributes: [
            .font: NSFont.systemFont(ofSize: 12),
            .foregroundColor: color.withAlphaComponent(0.5),
        ]))
        insertButton.attributedTitle = label
        insertButton.setAccessibilityLabel(title)
        let hasText = !state.currentText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        // A disabled button draws its own faded title over ours, so the label vanished on the
        // dimmed pill. The button stays enabled; acceptCurrentText refuses an empty message.
        let canInsert = hasText && !isGenerating
        insertButton.setAccessibilityEnabled(canInsert)
        insertControl.alphaValue = canInsert ? 1 : 0.45
        signatureLight.isOn = signatureRequested
        signatureLight.toolTip = signatureRequested
            ? "Verified: adds a link that shows how this message was made. Click to leave it off this message."
            : "This message goes out without a Verified link. Click to add it again."
        signatureLight.setAccessibilityLabel("Verified link")
        signatureLight.setAccessibilityValue(signatureRequested ? "On" : "Off")
    }

    @objc private func toggleSignature() {
        guard signatureAvailable else { return }
        signatureRequested.toggle()
        updateInsertControl()
        setNote(signatureRequested
            ? "Verified again. The link shows how this message was made."
            : "This message goes out without a Verified link.")
    }

    @objc private func acceptCurrentText() {
        guard !isGenerating else { NSSound.beep(); return }
        let output = state.currentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !output.isEmpty else { NSSound.beep(); return }
        let revision = state.activeRevision
        complete(ClemiiSelectionEdit(
            context: context,
            sourceText: revision?.inputText ?? (origin == .newDraft ? output : context.originalText),
            finalText: output,
            origin: origin,
            usedLocalAI: state.usedLocalAI,
            containsManualEdits: state.containsManualEdits,
            personaName: revision?.persona?.name,
            providerName: revision?.providerName,
            voiceSegments: voiceSegments,
            startedAt: startedAt,
            refinedAt: revision?.createdAt,
            signatureRequested: signatureAvailable && signatureRequested
        ))
    }

    // MARK: Telling clemii what to change

    /// The request grows with what is typed or said, up to about five lines, then scrolls.
    private func updateRequestHeight() {
        requestPlaceholder.isHidden = !requestTextView.string.isEmpty
        guard let requestHeight,
              let layoutManager = requestTextView.layoutManager,
              let container = requestTextView.textContainer else { return }
        layoutManager.ensureLayout(for: container)
        let used = ceil(layoutManager.usedRect(for: container).height) + requestTextView.textContainerInset.height * 2
        let target = min(Self.requestMaximumHeight, max(Self.requestMinimumHeight, used))
        requestScroll.hasVerticalScroller = used > Self.requestMaximumHeight
        guard abs(requestHeight.constant - target) > 0.5 else { return }
        requestHeight.constant = target
        fitWindowToContent(animated: false)
        requestTextView.scrollRangeToVisible(requestTextView.selectedRange())
    }

    private func setRequestText(_ text: String) {
        requestTextView.string = text
        requestTextView.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
        updateRequestHeight()
    }

    private func sendInstruction() {
        let instruction = requestTextView.string.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = state.currentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard provider != .off, !instruction.isEmpty, !input.isEmpty, !isGenerating else {
            NSSound.beep()
            return
        }
        let persona = Self.persona(namedIn: instruction, profiles: profiles)
        isGenerating = true
        generationHasAssistantOutput = false
        generationStartedAt = Date()
        setRequestText("")
        messageTextView.isEditable = false
        setBreathing(true)
        updateInsertControl()
        setNote(ClemiiThinkingPresentation.LiveStage.reviewingContext.rawValue + "…")
        generationProgressTimer?.invalidate()
        generationProgressTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.updateGenerationProgress() }
        }
        generationTask = Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await editingSession.edit(
                    text: input,
                    instruction: instruction,
                    persona: persona,
                    onPartialResult: { [weak self] partial in
                        guard let self, self.isGenerating else { return }
                        let message = partial.assistantMessage.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !message.isEmpty {
                            self.generationHasAssistantOutput = true
                            self.setNote(message)
                        }
                    }
                )
                let output = result.text.trimmingCharacters(in: .whitespacesAndNewlines)
                let assistantMessage = result.assistantMessage.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !output.isEmpty || !assistantMessage.isEmpty else {
                    throw ClemiiEditorError.emptyResult
                }
                let duration = finishGeneration()
                if output.isEmpty {
                    state.appendConversationResponse(
                        instruction: instruction,
                        assistantMessage: assistantMessage,
                        outputTokenCount: result.outputTokenCount,
                        generationDuration: duration
                    )
                    setNote(assistantMessage)
                } else {
                    state.appendRevision(
                        text: output,
                        instruction: instruction,
                        assistantMessage: assistantMessage.isEmpty ? "Done." : assistantMessage,
                        inputText: input,
                        persona: persona,
                        providerName: provider.displayName,
                        outputTokenCount: result.outputTokenCount,
                        generationDuration: duration
                    )
                    setMessageText(output)
                    setNote(assistantMessage.isEmpty ? "Done." : assistantMessage, undoable: true)
                }
                updateHint()
                view.window?.makeFirstResponder(requestTextView)
            } catch {
                guard !Task.isCancelled else { return }
                _ = finishGeneration()
                setNote(error.localizedDescription, isError: true)
                view.window?.makeFirstResponder(requestTextView)
            }
        }
    }

    private func updateGenerationProgress() {
        guard isGenerating, !generationHasAssistantOutput, let generationStartedAt else { return }
        let stage = ClemiiThinkingPresentation.liveStage(
            elapsed: Date().timeIntervalSince(generationStartedAt),
            hasAssistantOutput: false,
            hasArtifactOutput: false
        )
        let text = stage.rawValue + "…"
        if noteLabel.stringValue != text { setNote(text) }
    }

    @discardableResult
    private func finishGeneration() -> TimeInterval? {
        generationProgressTimer?.invalidate()
        generationProgressTimer = nil
        isGenerating = false
        messageTextView.isEditable = true
        setBreathing(false)
        updateInsertControl()
        defer { generationStartedAt = nil }
        return generationStartedAt.map { Date().timeIntervalSince($0) }
    }

    private func setBreathing(_ breathing: Bool) {
        let layer = messageScroll.layer ?? { messageScroll.wantsLayer = true; return messageScroll.layer }()
        layer?.removeAnimation(forKey: "breathe")
        guard breathing else { messageScroll.alphaValue = 1; return }
        guard !Self.reduceMotion else { messageScroll.alphaValue = 0.45; return }
        let animation = CABasicAnimation(keyPath: "opacity")
        animation.fromValue = 1
        animation.toValue = 0.35
        animation.duration = 0.6
        animation.autoreverses = true
        animation.repeatCount = .infinity
        animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        layer?.add(animation, forKey: "breathe")
    }

    @objc private func undoLastChange() {
        guard !isGenerating, state.activeRevision != nil else { return }
        state.revertActiveRevision()
        setMessageText(state.currentText)
        setNote(
            state.activeRevision == nil ? "Back to your text." : "Back to the previous version.",
            undoable: state.activeRevision != nil
        )
        updateHint()
    }

    /// A persona is used when the request names it, so "write it as Clemens" needs no picker.
    static func persona(namedIn instruction: String, profiles: [Profile]) -> Profile? {
        let request = instruction.lowercased()
        return profiles
            .sorted { $0.name.count > $1.name.count }
            .first { profile in
                let name = profile.name.trimmingCharacters(in: .whitespaces).lowercased()
                guard name.count >= 3 else { return false }
                return request.range(of: "\\b\(NSRegularExpression.escapedPattern(for: name))\\b", options: .regularExpression) != nil
            }
    }

    // MARK: Voice

    @objc private func speakRequest() {
        guard voiceInputState != .transcribing else { return }
        if voiceInputState != .listening { requestedVoiceTarget = .request }
        onToggleVoiceInput()
    }

    func updateVoiceInputState(_ newState: ClemiiEditorVoiceInputState) {
        if newState == .listening, voiceInputState != .listening {
            // The target is fixed when listening starts, so a transcript never changes field mid-flight.
            voiceTarget = requestedVoiceTarget ?? (view.window?.firstResponder === requestTextView ? .request : .message)
            requestedVoiceTarget = nil
        }
        voiceInputState = newState
        let listening = newState == .listening
        let transcribing = newState == .transcribing
        NSAnimationContext.runAnimationGroup { context in
            context.duration = Self.reduceMotion ? 0 : DesignTokens.durBase
            listeningRule.animator().alphaValue = listening ? 1 : 0
        }
        levelMeter.isHidden = !(listening || transcribing)
        levelMeterHeight?.constant = (listening || transcribing) ? 38 : 0
        levelMeter.setState(transcribing ? .processing : .listening, resetLevels: !listening)
        microphoneButton.isLive = listening && voiceTarget == .request
        microphoneButton.isEnabled = !transcribing
        switch newState {
        case .listening:
            setLiveLabel("Listening", color: DesignTokens.ember, blinking: true)
        case .transcribing:
            setLiveLabel("Transcribing", color: DesignTokens.composerMuted, blinking: false)
        case .idle:
            setLiveLabel(nil, color: DesignTokens.composerMuted, blinking: false)
        case .error(let message):
            setLiveLabel(nil, color: DesignTokens.composerMuted, blinking: false)
            setNote(message, isError: true)
        }
        updateHint()
        fitWindowToContent(animated: true)
    }

    private func setLiveLabel(_ text: String?, color: NSColor, blinking: Bool) {
        liveBlinkTimer?.invalidate()
        liveBlinkTimer = nil
        guard let text else { liveLabel.alphaValue = 0; return }
        liveLabel.attributedStringValue = NSAttributedString(string: "●  " + text.uppercased(), attributes: [
            .font: NSFont.systemFont(ofSize: 10.5, weight: .semibold),
            .foregroundColor: color,
            .kern: 1.3,
        ])
        liveLabel.setAccessibilityLabel(text)
        liveLabel.alphaValue = 1
        guard blinking, !Self.reduceMotion else { return }
        liveBlinkTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let label = self?.liveLabel else { return }
                label.alphaValue = label.alphaValue > 0.5 ? 0.35 : 1
            }
        }
    }

    func updateVoiceInputLevel(_ level: Float) {
        guard voiceInputState == .listening else { return }
        levelMeter.push(CGFloat(level))
    }

    func insertVoiceSegment(_ segment: ProofManifest.VoiceSegment) {
        let transcript = segment.transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !transcript.isEmpty else { return }

        if voiceTarget == .request {
            // A spoken request is an instruction, never signed message content.
            setRequestText(Self.joined(requestTextView.string, transcript))
            view.window?.makeFirstResponder(requestTextView)
            return
        }

        let current = state.currentText as NSString
        let selection = Self.wordBoundary(
            in: current,
            from: messageTextView.selectedRange()
        )
        var insertion = transcript
        if selection.location > 0 {
            let previous = current.substring(with: NSRange(location: selection.location - 1, length: 1))
            if previous.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
               !Self.leadingPunctuation.contains(insertion.first!) {
                insertion = " " + insertion
            }
        }
        if NSMaxRange(selection) < current.length {
            let next = current.substring(with: NSRange(location: NSMaxRange(selection), length: 1))
            if next.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
               insertion.last?.isWhitespace == false {
                insertion += " "
            }
        }
        let changed = current.replacingCharacters(in: selection, with: insertion)
        state.replaceWithVoiceEditedText(changed)
        voiceSegments.append(segment)
        setMessageText(changed)
        setNote(nil)
        messageTextView.setSelectedRange(NSRange(
            location: selection.location + (insertion as NSString).length,
            length: 0
        ))
        updateHint()
    }

    /// Moves a caret that sits inside a word to that word's end, so dictation never splits a word.
    static func wordBoundary(in text: NSString, from selection: NSRange) -> NSRange {
        guard selection.length == 0, selection.location > 0, selection.location < text.length else { return selection }
        let letters = CharacterSet.alphanumerics
        func isLetter(_ index: Int) -> Bool {
            text.substring(with: NSRange(location: index, length: 1)).rangeOfCharacter(from: letters) != nil
        }
        guard isLetter(selection.location - 1), isLetter(selection.location) else { return selection }
        var end = selection.location
        while end < text.length, isLetter(end) { end += 1 }
        return NSRange(location: end, length: 0)
    }

    private static func joined(_ existing: String, _ addition: String) -> String {
        let trimmed = existing.trimmingCharacters(in: .whitespaces)
        return trimmed.isEmpty ? addition : trimmed + " " + addition
    }

    // MARK: Closing

    func cancelFromKeyboard() {
        if isGenerating {
            generationTask?.cancel()
            generationTask = nil
            finishGeneration()
            setNote("Stopped. Your text is unchanged.")
            return
        }
        if !originalOverlay.isHidden { setPeeking(false); return }
        if isAnswerOpen { setAnswerOpen(false, animated: true); return }
        complete(nil)
    }

    /// Clicking elsewhere puts the sheet away like Spotlight, but keeps the draft: the next
    /// Compose shortcut brings it back exactly as it was. Only Escape discards it.
    func windowDidResignKey(_ notification: Notification) {
        guard !isCompleting, let window = view.window, window.isVisible else { return }
        if !originalOverlay.isHidden { setPeeking(false) }
        window.orderOut(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        complete(nil)
        return false
    }

    /// Ends this sheet without a message, as Escape does, when the Compose shortcut starts another.
    func discard() {
        complete(nil)
    }

    private func complete(_ result: ClemiiSelectionEdit?) {
        guard !isCompleting else { return }
        isCompleting = true
        generationTask?.cancel()
        generationTask = nil
        generationProgressTimer?.invalidate()
        liveBlinkTimer?.invalidate()
        levelMeter.setState(.listening, resetLevels: true)
        onComplete(result)
    }

    private static var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    private static let leadingPunctuation: Set<Character> = [".", ",", "!", "?", ";", ":", ")", "]", "}"]
}

// MARK: - Sheet parts

/// The composer window. Escape belongs to the sheet: it stops a running request, ends a peek,
/// or cancels, wherever the focus is. clemii has no Edit menu, so the sheet routes the standard
/// editing shortcuts to whichever field has focus.
@MainActor
private final class ClemiiSheetPanel: NSPanel {
    var onCancel: (() -> Void)?
    override func cancelOperation(_ sender: Any?) { onCancel?() }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if super.performKeyEquivalent(with: event) { return true }
        let flags = event.modifierFlags.intersection([.command, .shift, .option, .control])
        guard flags == .command || flags == [.command, .shift],
              let key = event.charactersIgnoringModifiers?.lowercased() else { return false }
        let action: Selector? = switch (key, flags.contains(.shift)) {
        case ("x", false): #selector(NSText.cut(_:))
        case ("c", false): #selector(NSText.copy(_:))
        case ("v", false): #selector(NSText.paste(_:))
        case ("a", false): #selector(NSText.selectAll(_:))
        case ("z", false): Selector(("undo:"))
        case ("z", true): Selector(("redo:"))
        default: nil
        }
        guard let action else { return false }
        return NSApp.sendAction(action, to: nil, from: self)
    }
}

/// The request line: Return asks clemii, Shift-Return or Option-Return adds a line.
@MainActor
private final class ClemiiRequestTextView: NSTextView {
    var onSubmit: (() -> Void)?
    var onCancel: (() -> Void)?

    override func keyDown(with event: NSEvent) {
        let modifiers = event.modifierFlags.intersection([.shift, .option, .control, .command])
        if event.keyCode == 36 || event.keyCode == 76, modifiers.isEmpty {
            onSubmit?()
            return
        }
        super.keyDown(with: event)
    }

    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

/// The message takes only what the user types or says. Pasted or dropped text did not come
/// from the user, and the proof would otherwise call it typed in clemii.
@MainActor
private final class ClemiiMessageTextView: NSTextView {
    var onCancel: (() -> Void)?
    var onPasteRefused: (() -> Void)?

    override func cancelOperation(_ sender: Any?) { onCancel?() }
    override func paste(_ sender: Any?) { onPasteRefused?() }
    override func pasteAsPlainText(_ sender: Any?) { onPasteRefused?() }
    override func pasteAsRichText(_ sender: Any?) { onPasteRefused?() }
    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] { [] }
    override var acceptableDragTypes: [NSPasteboard.PasteboardType] { [] }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        unregisterDraggedTypes()
    }

    override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        switch item.action {
        case #selector(paste(_:)), #selector(pasteAsPlainText(_:)), #selector(pasteAsRichText(_:)):
            return false
        default:
            return super.validateUserInterfaceItem(item)
        }
    }
}

@MainActor
final class ClemiiSemanticSurfaceView: NSView {
    var fillColor: NSColor {
        didSet { updateColors() }
    }

    var strokeColor: NSColor? {
        didSet { updateColors() }
    }

    init(
        fillColor: NSColor,
        strokeColor: NSColor? = nil,
        cornerRadius: CGFloat
    ) {
        self.fillColor = fillColor
        self.strokeColor = strokeColor
        super.init(frame: .zero)
        wantsLayer = true
        layer?.cornerRadius = cornerRadius
        layer?.cornerCurve = .continuous
        layer?.borderWidth = strokeColor == nil ? 0 : 1
        updateColors()
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateColors()
    }

    private func updateColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.backgroundColor = fillColor.cgColor
            layer?.borderColor = strokeColor?.cgColor
            layer?.borderWidth = strokeColor == nil ? 0 : 1
        }
    }
}

/// The HUD's own waveform, so listening in the sheet has the same height, timing and level
/// shaping as everywhere else in clemii, in the sheet's colours: ink bars, loud bars in ember.
@MainActor
private final class ClemiiLevelMeter: NSView {
    private let model = HUDModel()
    private lazy var hostingView = NSHostingView(rootView: ClemiiSheetWaveform(model: model))

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        hostingView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(hostingView)
        NSLayoutConstraint.activate([
            hostingView.topAnchor.constraint(equalTo: topAnchor),
            hostingView.leadingAnchor.constraint(equalTo: leadingAnchor),
            hostingView.trailingAnchor.constraint(equalTo: trailingAnchor),
            hostingView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError() }

    func push(_ level: CGFloat) { model.pushLevel(level) }

    func setState(_ state: ClemiiState, resetLevels: Bool) {
        if resetLevels { model.resetLevels() }
        model.state = state
    }
}

private struct ClemiiSheetWaveform: View {
    @ObservedObject var model: HUDModel

    var body: some View {
        ClemiiWaveform(
            state: model.state,
            levels: model.levels,
            loudTint: Color(nsColor: DesignTokens.ember),
            processingTint: Color(nsColor: DesignTokens.composerMuted)
        )
        .accessibilityHidden(true)
    }
}

/// The microphone: just the symbol, quiet until it listens, then ember.
@MainActor
private final class ClemiiMicrophoneButton: NSButton {
    var isLive = false { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        title = ""
        isBordered = false
        setButtonType(.momentaryChange)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        let ink: NSColor = if isLive {
            DesignTokens.ember
        } else if isHighlighted {
            DesignTokens.composerInk
        } else {
            DesignTokens.composerMuted
        }
        let configuration = NSImage.SymbolConfiguration(pointSize: 17, weight: .regular)
            .applying(.init(paletteColors: [ink.withAlphaComponent(isEnabled ? 1 : 0.4)]))
        guard let symbol = NSImage(systemSymbolName: isLive ? "mic.fill" : "mic", accessibilityDescription: nil)?
            .withSymbolConfiguration(configuration) else { return }
        let size = symbol.size
        symbol.draw(in: NSRect(
            x: bounds.midX - size.width / 2,
            y: bounds.midY - size.height / 2,
            width: size.width,
            height: size.height
        ))
    }
}

/// Hold to see the text before clemii changed it, like Photos, and release to come back.
/// A short click keeps it shown until the next click.
@MainActor
private final class ClemiiHoldButton: NSButton {
    var onPress: (() -> Void)?
    var onRelease: (() -> Void)?
    var isActive = false {
        didSet {
            if !isActive { isLatched = false }
            needsDisplay = true
        }
    }
    private var isLatched = false
    private var pressStartedAt: Date?
    private static let holdThreshold: TimeInterval = 0.35

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        title = ""
        isBordered = false
    }

    required init?(coder: NSCoder) { fatalError() }

    // Not calling super keeps NSButton's own tracking loop out, so the view sees the release.
    override func mouseDown(with event: NSEvent) {
        if isLatched {
            onRelease?()
            return
        }
        pressStartedAt = Date()
        onPress?()
    }

    override func mouseUp(with event: NSEvent) {
        guard let pressStartedAt else { return }
        self.pressStartedAt = nil
        if Date().timeIntervalSince(pressStartedAt) < Self.holdThreshold, isActive {
            isLatched = true
        } else {
            onRelease?()
        }
    }

    /// VoiceOver and keyboard users toggle the original instead of holding.
    override func accessibilityPerformPress() -> Bool {
        isActive ? onRelease?() : onPress?()
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        let circle = bounds.insetBy(dx: 1, dy: 1)
        (isActive ? DesignTokens.composerInk : DesignTokens.composerRule).setFill()
        NSBezierPath(ovalIn: circle).fill()
        let glyph = NSRect(x: bounds.midX - 6, y: bounds.midY - 6, width: 12, height: 12)
        let ink = isActive ? DesignTokens.composerSheet : DesignTokens.composerMuted
        ink.setStroke()
        let ring = NSBezierPath(ovalIn: glyph.insetBy(dx: 0.7, dy: 0.7))
        ring.lineWidth = 1.4
        ring.stroke()
        ink.setFill()
        let half = NSBezierPath()
        half.move(to: NSPoint(x: glyph.midX, y: glyph.minY + 0.7))
        half.appendArc(
            withCenter: NSPoint(x: glyph.midX, y: glyph.midY),
            radius: glyph.width / 2 - 0.7,
            startAngle: 270,
            endAngle: 90,
            clockwise: false
        )
        half.close()
        half.fill()
    }
}

/// The Verified status light inside the insert control: green when the message will carry its proof.
@MainActor
private final class ClemiiStatusLight: NSButton {
    var isOn = true { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        title = ""
        isBordered = false
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        NSColor(white: 0.5, alpha: 0.25).setFill()
        NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1)).fill()
        let lamp = NSRect(x: bounds.midX - 3.5, y: bounds.midY - 3.5, width: 7, height: 7)
        if isOn {
            NSGraphicsContext.saveGraphicsState()
            let glow = NSShadow()
            glow.shadowColor = DesignTokens.good
            glow.shadowBlurRadius = 5
            glow.set()
            DesignTokens.good.setFill()
            NSBezierPath(ovalIn: lamp).fill()
            NSGraphicsContext.restoreGraphicsState()
        } else {
            NSColor(white: 0.5, alpha: 0.6).setFill()
            NSBezierPath(ovalIn: lamp).fill()
        }
    }
}

private enum ClemiiEditorError: LocalizedError {
    case emptyResult

    var errorDescription: String? {
        "The local AI returned an empty edit. Your current text has not changed."
    }
}
