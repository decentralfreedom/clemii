import AppKit

/// Asks how something should be different, writes, and shows the answer before anything changes.
@MainActor final class ChangeController: NSViewController, NSTextFieldDelegate {
    enum State: Equatable { case asking, working, answered(String), failed(String) }
    private(set) var state = State.asking { didSet { show() } }
    private let hint: String, wishes: [String]
    /// Gives the answer to a wish, or nothing if there is none to show.
    private let write: (String) async throws -> String?, take: () -> Void, close: () -> Void
    let field = NSTextField()
    private let answer = NSTextField(wrappingLabelWithString: ""), note = NSTextField(wrappingLabelWithString: ""), spinner = NSProgressIndicator()
    private let quick = NSStackView(), working = NSStackView(), ends = NSStackView(), stack = NSStackView()
    private var work: Task<Void, Never>?
    private var replaceButton: NSButton?
    static let width: CGFloat = 330

    init(hint: String, wishes: [String], write: @escaping (String) async throws -> String?, take: @escaping () -> Void, close: @escaping () -> Void) {
        (self.hint, self.wishes, self.write, self.take, self.close) = (hint, wishes, write, take, close)
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        field.placeholderString = hint
        field.font = .systemFont(ofSize: 14)
        field.isBezeled = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.delegate = self
        field.setAccessibilityLabel(hint)
        field.setAccessibilityIdentifier("clemii.meeting.wish")
        for (index, wish) in wishes.enumerated() {
            let button = HandButton(title: wish, target: self, action: #selector(quickly(_:)))
            (button.tag, button.bezelStyle, button.controlSize) = (index, .rounded, .small)
            quick.addArrangedSubview(button)
        }
        quick.spacing = 6
        answer.font = .systemFont(ofSize: 14)
        answer.isSelectable = true
        note.font = .systemFont(ofSize: 12)
        note.textColor = .secondaryLabelColor
        for text in [answer, note] { text.preferredMaxLayoutWidth = Self.width }
        spinner.style = .spinning
        spinner.controlSize = .small
        let writing = NSTextField(labelWithString: "Writing on this Mac")
        writing.font = .systemFont(ofSize: 12)
        writing.textColor = .secondaryLabelColor
        working.setViews([spinner, writing], in: .leading)
        working.spacing = 7
        let replace = HandButton(title: "Replace", target: self, action: #selector(replace)), cancel = HandButton(title: "Cancel", target: self, action: #selector(cancel))
        replace.keyEquivalent = "\r"
        cancel.keyEquivalent = "\u{1b}"
        self.replaceButton = replace
        for button in [replace, cancel] { button.bezelStyle = .rounded }
        ends.setViews([cancel, replace], in: .trailing)
        ends.spacing = 8
        stack.setViews([answer, field, quick, working, note, ends], in: .leading)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 14, left: 16, bottom: 14, right: 16)
        for part in [field, ends] { part.widthAnchor.constraint(equalToConstant: Self.width).isActive = true }
        view = stack
        show()
    }

    private func show() {
        guard isViewLoaded else { return }
        answer.isHidden = true
        note.isHidden = true
        working.isHidden = state != .working
        quick.isHidden = state != .asking || wishes.isEmpty
        ends.isHidden = state != .working
        replaceButton?.isHidden = state == .working
        field.isEnabled = state != .working
        if state == .working { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
        switch state {
        case .answered(let text): (answer.stringValue, answer.isHidden, ends.isHidden) = (text.count > 900 ? text.prefix(900) + "…" : text, false, false)
        case .failed(let why): (note.stringValue, note.isHidden) = (why, false)
        default: break
        }
        preferredContentSize = stack.fittingSize
    }

    override func viewDidAppear() { view.window?.makeFirstResponder(field) }
    override func viewWillDisappear() { super.viewWillDisappear(); work?.cancel() }

    func control(_: NSControl, textView _: NSTextView, doCommandBy command: Selector) -> Bool {
        if command == #selector(cancelOperation(_:)) { close(); return true }
        guard command == #selector(insertNewline(_:)) else { return false }
        // Return takes the answer, unless something else was asked for in the meantime.
        if case .answered = state, field.stringValue.isEmpty { replace() } else { ask(field.stringValue) }
        return true
    }
    @objc private func quickly(_ button: NSButton) { ask(wishes[button.tag]) }

    func ask(_ wish: String) {
        let wish = wish.trimmingCharacters(in: .whitespacesAndNewlines)
        guard state != .working, !wish.isEmpty else { return }
        state = .working
        work = Task { [weak self, write] in
            let next: State?
            do { next = try await write(wish).map(State.answered) } catch is CancellationError { return } catch { next = .failed((error as? LocalizedError)?.errorDescription ?? "That did not work out. Try it in other words.") }
            guard !Task.isCancelled, let self else { return }
            guard let next else { return close() }
            field.stringValue = ""
            field.placeholderString = "Still different?"
            state = next
            view.window?.makeFirstResponder(field)
        }
    }
    @objc private func replace() { take(); close() }
    @objc private func cancel() { close() }
}
