import AppKit

@MainActor
final class PersonaEditorSheetController: NSViewController, NSTextViewDelegate {
    var onSave: ((Profile) -> Void)?
    var onCancel: (() -> Void)?
    var onDuplicate: ((Profile) -> Void)?
    var onDelete: ((UUID) -> Void)?

    private let original: Profile
    private let isNew: Bool
    private let aiReady: Bool
    private let canDelete: Bool
    private var selectedIconName: String?

    private let iconButton = NSButton()
    private let nameField = NSTextField()
    /// What the persona does, chosen when it was created and changeable from the
    /// actions menu, so the model never has to guess it from the instructions.
    private var mode: Profile.Mode
    private let detail = NSTextField(labelWithString: "")
    // AppKit's own scrolling text view: the text view tracks the scroll view's width and
    // grows with its text. A bare NSTextView() as a document view keeps a zero-width text
    // container, so its instructions were invisible and could not be clicked into.
    private let promptScroll = NSTextView.scrollableTextView()
    private var promptTextView: NSTextView { promptScroll.documentView as! NSTextView }
    private let creativitySlider = NSSlider(value: 0.3, minValue: 0, maxValue: 1, target: nil, action: nil)
    private let creativityValue = NSTextField(labelWithString: "Balanced")
    private let tryInput = NSTextField(string: "so um the meeting is at three i think")
    private let tryButton = NSButton(title: "Try Persona", target: nil, action: nil)
    private let tryOutput = NSTextField(wrappingLabelWithString: "")

    init(profile: Profile, isNew: Bool, aiReady: Bool, canDelete: Bool) {
        original = profile
        self.isNew = isNew
        self.aiReady = aiReady
        self.canDelete = canDelete
        selectedIconName = profile.iconName
        mode = profile.mode
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let root = ControlCenterBackgroundView()
        root.translatesAutoresizingMaskIntoConstraints = false
        view = root

        let title = NSTextField(labelWithString: isNew ? "Create a persona" : "Make this persona yours")
        title.font = .systemFont(ofSize: 22, weight: .bold)
        title.textColor = .labelColor
        detail.font = .systemFont(ofSize: 11.5)
        detail.setAccessibilityIdentifier("clemii.personaEditor.purpose")
        detail.textColor = .secondaryLabelColor
        let heading = NSStackView(views: [title, detail])
        heading.orientation = .vertical
        heading.alignment = .leading
        heading.spacing = 4

        let actions = NSButton()
        actions.image = NSImage(systemSymbolName: "ellipsis", accessibilityDescription: "Persona actions")
        actions.bezelStyle = .inline
        actions.isBordered = false
        actions.target = self
        actions.action = #selector(showActions(_:))
        actions.isHidden = isNew
        let headingRow = NSStackView(views: [heading, NSView(), actions])
        headingRow.orientation = .horizontal
        headingRow.alignment = .top

        iconButton.bezelStyle = .texturedRounded
        iconButton.imagePosition = .imageOnly
        iconButton.target = self
        iconButton.action = #selector(showIconMenu(_:))
        iconButton.setAccessibilityLabel("Persona icon")
        iconButton.translatesAutoresizingMaskIntoConstraints = false
        iconButton.widthAnchor.constraint(equalToConstant: 42).isActive = true
        iconButton.heightAnchor.constraint(equalToConstant: 32).isActive = true

        nameField.stringValue = original.name
        nameField.placeholderString = "Persona name"
        nameField.font = .systemFont(ofSize: 14, weight: .semibold)
        nameField.setContentHuggingPriority(.defaultLow, for: .horizontal)
        nameField.setAccessibilityIdentifier("clemii.personaEditor.name")
        let identity = NSStackView(views: [iconButton, nameField])
        identity.orientation = .horizontal
        identity.alignment = .centerY
        identity.spacing = 9

        let instructionsLabel = fieldLabel("Instructions")
        let instructionsHint = NSTextField(labelWithString: "What should the final message sound like?")
        instructionsHint.font = .systemFont(ofSize: 10.5)
        instructionsHint.textColor = .tertiaryLabelColor
        let instructionsHeader = NSStackView(views: [instructionsLabel, NSView(), instructionsHint])
        instructionsHeader.orientation = .horizontal
        instructionsHeader.alignment = .firstBaseline

        promptTextView.string = original.systemPrompt
        promptTextView.font = .systemFont(ofSize: 12.5)
        promptTextView.textColor = .labelColor
        promptTextView.backgroundColor = .clear
        promptTextView.isRichText = false
        promptTextView.isAutomaticQuoteSubstitutionEnabled = false
        promptTextView.isAutomaticDashSubstitutionEnabled = false
        promptTextView.textContainerInset = .init(width: 9, height: 9)
        promptTextView.delegate = self
        promptTextView.setAccessibilityIdentifier("clemii.personaEditor.instructions")
        promptTextView.drawsBackground = false
        promptScroll.hasVerticalScroller = true
        promptScroll.autohidesScrollers = true
        promptScroll.drawsBackground = false
        promptScroll.borderType = .noBorder
        promptScroll.translatesAutoresizingMaskIntoConstraints = false
        let promptBox = ControlCenterFieldBackgroundView()
        promptBox.translatesAutoresizingMaskIntoConstraints = false
        promptBox.addSubview(promptScroll)
        NSLayoutConstraint.activate([
            promptScroll.topAnchor.constraint(equalTo: promptBox.topAnchor),
            promptScroll.bottomAnchor.constraint(equalTo: promptBox.bottomAnchor),
            promptScroll.leadingAnchor.constraint(equalTo: promptBox.leadingAnchor),
            promptScroll.trailingAnchor.constraint(equalTo: promptBox.trailingAnchor),
            promptBox.heightAnchor.constraint(equalToConstant: 112),
        ])

        creativitySlider.doubleValue = original.creativity
        creativitySlider.numberOfTickMarks = 3
        creativitySlider.isContinuous = true
        creativitySlider.target = self
        creativitySlider.action = #selector(creativityChanged(_:))
        creativitySlider.setContentHuggingPriority(.defaultLow, for: .horizontal)
        creativityValue.font = .systemFont(ofSize: 11, weight: .semibold)
        creativityValue.textColor = .secondaryLabelColor
        creativityValue.translatesAutoresizingMaskIntoConstraints = false
        creativityValue.widthAnchor.constraint(equalToConstant: 62).isActive = true
        let creativity = NSStackView(views: [fieldLabel("Creativity"), creativitySlider, creativityValue])
        creativity.orientation = .horizontal
        creativity.alignment = .centerY
        creativity.spacing = 10

        let tryTitle = NSTextField(labelWithString: "Try it")
        tryTitle.font = .systemFont(ofSize: 13, weight: .semibold)
        let tryDetail = NSTextField(labelWithString: "Preview the current draft without saving it.")
        tryDetail.font = .systemFont(ofSize: 10.5)
        tryDetail.textColor = .secondaryLabelColor
        let tryLabels = NSStackView(views: [tryTitle, tryDetail])
        tryLabels.orientation = .vertical
        tryLabels.alignment = .leading
        tryLabels.spacing = 2

        tryInput.placeholderString = "Type a sample sentence"
        tryInput.setContentHuggingPriority(.defaultLow, for: .horizontal)
        tryButton.bezelStyle = .rounded
        tryButton.target = self
        tryButton.action = #selector(tryPersona(_:))
        tryButton.isEnabled = aiReady
        let tryRow = NSStackView(views: [tryInput, tryButton])
        tryRow.orientation = .horizontal
        tryRow.spacing = 8
        tryOutput.font = .systemFont(ofSize: 11.5)
        tryOutput.textColor = .secondaryLabelColor
        tryOutput.maximumNumberOfLines = 3
        tryOutput.stringValue = aiReady ? "" : "Choose a ready AI engine to test this persona."

        let tryStack = NSStackView(views: [tryLabels, tryRow, tryOutput])
        tryStack.orientation = .vertical
        tryStack.alignment = .leading
        tryStack.spacing = 9
        tryStack.edgeInsets = .init(top: 14, left: 14, bottom: 14, right: 14)
        let tryCard = ControlCenterCardView()
        tryCard.translatesAutoresizingMaskIntoConstraints = false
        tryStack.translatesAutoresizingMaskIntoConstraints = false
        tryCard.addSubview(tryStack)
        NSLayoutConstraint.activate([
            tryStack.topAnchor.constraint(equalTo: tryCard.topAnchor),
            tryStack.bottomAnchor.constraint(equalTo: tryCard.bottomAnchor),
            tryStack.leadingAnchor.constraint(equalTo: tryCard.leadingAnchor),
            tryStack.trailingAnchor.constraint(equalTo: tryCard.trailingAnchor),
        ])

        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelTapped(_:)))
        cancel.bezelStyle = .rounded
        ClemiiShortcuts.bind(cancel, to: .cancelDialog)
        let save = NSButton(title: isNew ? "Create Persona" : "Save Changes", target: self, action: #selector(saveTapped(_:)))
        save.bezelStyle = .rounded
        ClemiiShortcuts.bind(save, to: .confirmDialog)
        let footer = NSStackView(views: [NSView(), cancel, save])
        footer.orientation = .horizontal
        footer.alignment = .centerY
        footer.spacing = 8

        let stack = NSStackView(views: [headingRow, identity, instructionsHeader, promptBox, creativity, tryCard, footer])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 13
        stack.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(stack)
        for child in [headingRow, identity, instructionsHeader, promptBox, creativity, tryCard, footer] {
            child.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        NSLayoutConstraint.activate([
            root.widthAnchor.constraint(equalToConstant: 540),
            root.heightAnchor.constraint(equalToConstant: 480),
            stack.topAnchor.constraint(equalTo: root.topAnchor, constant: 24),
            stack.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            stack.bottomAnchor.constraint(lessThanOrEqualTo: root.bottomAnchor, constant: -20),
        ])
        updateCreativityLabel()
        updateIcon()
        updatePurpose()
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.nameField.window?.makeFirstResponder(self.nameField)
            if self.isNew { self.nameField.selectText(nil) }
        }
    }

    private func fieldLabel(_ value: String) -> NSTextField {
        let label = NSTextField(labelWithString: value)
        label.font = .systemFont(ofSize: 11, weight: .medium)
        label.textColor = .secondaryLabelColor
        return label
    }

    private var draft: Profile {
        let name = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        return Profile(
            id: original.id,
            name: name.isEmpty ? original.name : name,
            systemPrompt: promptTextView.string.trimmingCharacters(in: .whitespacesAndNewlines),
            creativity: creativitySlider.doubleValue,
            iconName: selectedIconName,
            mode: mode
        )
    }

    @objc private func creativityChanged(_ sender: NSSlider) { updateCreativityLabel() }

    private func updateCreativityLabel() {
        creativityValue.stringValue = switch creativitySlider.doubleValue {
        case ..<0.15: "Faithful"
        case ..<0.55: "Balanced"
        default: "Creative"
        }
    }

    func textDidChange(_ notification: Notification) {
        guard notification.object as? NSTextView === promptTextView,
              selectedIconName == nil else { return }
        updateIcon()
    }

    @objc private func showIconMenu(_ sender: NSButton) {
        let menu = NSMenu()
        let automatic = NSMenuItem(title: "Auto", action: #selector(changeIcon(_:)), keyEquivalent: "")
        automatic.target = self
        automatic.representedObject = ""
        automatic.state = selectedIconName == nil ? .on : .off
        automatic.image = NSImage(systemSymbolName: PersonaIconResolver.symbol(for: draft), accessibilityDescription: nil)
        menu.addItem(automatic)
        menu.addItem(.separator())
        for choice in PersonaIconResolver.choices {
            let item = NSMenuItem(title: choice.title, action: #selector(changeIcon(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = choice.symbol
            item.state = selectedIconName == choice.symbol ? .on : .off
            item.image = NSImage(systemSymbolName: choice.symbol, accessibilityDescription: nil)
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
    }

    @objc private func changeIcon(_ sender: NSMenuItem) {
        guard let value = sender.representedObject as? String else { return }
        selectedIconName = value.isEmpty ? nil : value
        updateIcon()
    }

    private func updateIcon() {
        iconButton.image = NSImage(
            systemSymbolName: PersonaIconResolver.symbol(for: draft),
            accessibilityDescription: "Persona icon"
        )
        iconButton.toolTip = selectedIconName == nil ? "Icon: Auto" : "Change persona icon"
    }

    @objc private func tryPersona(_ sender: Any?) {
        let input = tryInput.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { return }
        tryButton.isEnabled = false
        tryOutput.stringValue = "Generating preview..."
        Task { @MainActor in
            defer { tryButton.isEnabled = aiReady }
            do {
                tryOutput.stringValue = try await LLMRuntime.shared.generate(transcript: input, profile: draft)
                tryOutput.textColor = .labelColor
            } catch {
                tryOutput.stringValue = error.localizedDescription
                tryOutput.textColor = DesignTokens.danger
            }
        }
    }

    /// The subtitle says what this persona does with a dictation.
    private func updatePurpose() {
        detail.stringValue = switch mode {
        case .compose: "Writes the email, message, list or steps you describe."
        case .correct: "Cleans up what you say and keeps it in your words."
        }
    }

    @objc private func showActions(_ sender: NSButton) {
        let menu = NSMenu()
        let duplicate = NSMenuItem(title: "Duplicate Persona", action: #selector(duplicateTapped(_:)), keyEquivalent: "")
        duplicate.target = self
        menu.addItem(duplicate)
        let purpose = NSMenuItem(
            title: mode == .compose ? "Clean Up My Words Instead" : "Write What I Describe Instead",
            action: #selector(switchPurpose(_:)), keyEquivalent: ""
        )
        purpose.target = self
        menu.addItem(purpose)
        menu.addItem(.separator())
        let delete = NSMenuItem(title: "Delete Persona...", action: #selector(deleteTapped(_:)), keyEquivalent: "")
        delete.target = self
        delete.isEnabled = canDelete
        menu.addItem(delete)
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
    }

    @objc private func duplicateTapped(_ sender: Any?) { onDuplicate?(draft) }

    @objc private func switchPurpose(_ sender: Any?) {
        mode = mode == .compose ? .correct : .compose
        updatePurpose()
    }

    @objc private func deleteTapped(_ sender: Any?) {
        guard canDelete, let window = view.window else { return }
        let alert = NSAlert()
        alert.messageText = "Delete \(original.name)?"
        alert.informativeText = "This cannot be undone."
        alert.addButton(withTitle: "Delete")
        alert.addButton(withTitle: "Cancel")
        alert.alertStyle = .warning
        alert.beginSheetModal(for: window) { [weak self] response in
            guard response == .alertFirstButtonReturn else { return }
            self?.onDelete?(self?.original.id ?? UUID())
        }
    }

    @objc private func cancelTapped(_ sender: Any?) { onCancel?() }

    @objc private func saveTapped(_ sender: Any?) {
        let name = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else {
            NSSound.beep()
            nameField.window?.makeFirstResponder(nameField)
            return
        }
        onSave?(draft)
    }
}
