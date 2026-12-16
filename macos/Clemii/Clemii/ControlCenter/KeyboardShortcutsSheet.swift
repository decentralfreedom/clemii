// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import Combine

/// KS-001: the shortcut list as a sheet on the control center window, from the sidebar's
/// keyboard button, the Help menu, the menu bar menu or ⌘/. Done or Escape closes it.
@MainActor
final class KeyboardShortcutsSheetController: NSViewController {
    private let list = KeyboardShortcutsPageViewController()

    override func loadView() {
        let root = KeyboardShortcutsSheetView()
        root.frame = NSRect(x: 0, y: 0, width: 620, height: 640)
        root.onCancel = { [weak self] in self?.close() }
        root.setAccessibilityIdentifier("clemii.shortcuts.sheet")
        view = root

        let background = ControlCenterBackgroundView()
        background.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(background)
        NSLayoutConstraint.activate([
            background.topAnchor.constraint(equalTo: root.topAnchor),
            background.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            background.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            background.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        ])

        addChild(list)
        list.view.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(list.view)

        let separator = ControlCenterSeparatorView()
        separator.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(separator)

        let done = NSButton(title: "Done", target: self, action: #selector(close))
        done.bezelStyle = .rounded
        done.controlSize = .large
        ClemiiShortcuts.bind(done, to: .confirmDialog)
        done.setAccessibilityIdentifier("clemii.shortcuts.done")
        done.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(done)

        NSLayoutConstraint.activate([
            root.widthAnchor.constraint(equalToConstant: 620),
            root.heightAnchor.constraint(equalToConstant: 640),
            list.view.topAnchor.constraint(equalTo: root.topAnchor),
            list.view.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            list.view.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            list.view.bottomAnchor.constraint(equalTo: separator.topAnchor),
            separator.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            separator.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            separator.heightAnchor.constraint(equalToConstant: 1),
            separator.bottomAnchor.constraint(equalTo: done.topAnchor, constant: -14),
            done.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -20),
            done.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -14),
            done.widthAnchor.constraint(greaterThanOrEqualToConstant: 88),
        ])
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        // The sheet holds no text field, so its root takes the keys and Escape reaches it.
        view.window?.makeFirstResponder(view)
    }

    @objc private func close() { dismiss(nil) }
}

/// The sheet's root: Escape closes the sheet, as in every macOS sheet.
@MainActor
private final class KeyboardShortcutsSheetView: NSView {
    var onCancel: (() -> Void)?
    override var acceptsFirstResponder: Bool { true }

    override func keyDown(with event: NSEvent) {
        if ClemiiShortcuts.chord(.cancelDialog).matches(event) { onCancel?(); return }
        super.keyDown(with: event)
    }

    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

/// KS-001: every shortcut clemii responds to, generated from `ClemiiShortcuts` so the list
/// cannot drift from the keys the app binds. The user's own keys show as they are set.
@MainActor
final class KeyboardShortcutsPageViewController: ControlCenterPageViewController {
    private var subscriptions = Set<AnyCancellable>()
    private var sectionViews: [NSView] = []

    override func loadView() {
        super.loadView()
        addFullWidth(pageIntroduction(
            title: "Keyboard shortcuts",
            detail: "Everything clemii responds to. Change the global shortcuts in General."
        ))
        rebuild()
        Settings.shared.didChange
            .receive(on: RunLoop.main)
            .sink { [weak self] in self?.rebuild() }
            .store(in: &subscriptions)
    }

    private func rebuild() {
        sectionViews.forEach { $0.removeFromSuperview() }
        sectionViews.removeAll()
        for section in ClemiiShortcuts.sections() {
            let rows = NSStackView()
            rows.orientation = .vertical
            rows.alignment = .leading
            rows.spacing = 0
            for (index, entry) in section.entries.enumerated() {
                let row = ControlCenterKeyValueRow(
                    title: entry.title,
                    subtitle: subtitle(for: entry),
                    trailing: keysLabel(for: entry),
                    showsSeparator: index < section.entries.count - 1
                )
                row.setAccessibilityIdentifier("clemii.shortcuts.row.\(entry.id.rawValue)")
                rows.addArrangedSubview(row)
            }
            for row in rows.arrangedSubviews { row.widthAnchor.constraint(equalTo: rows.widthAnchor).isActive = true }
            let title = sectionTitle(section.title)
            let card = makeCard(content: rows)
            for view in [title, card] as [NSView] {
                addFullWidth(view)
                sectionViews.append(view)
            }
        }
    }

    private func subtitle(for entry: ShortcutEntry) -> String? {
        let detail = entry.detail.isEmpty ? nil : entry.detail
        guard entry.isCustomised else { return detail }
        return [detail, "Your shortcut."].compactMap { $0 }.joined(separator: " ")
    }

    /// The keys as a menu shows them, alternatives joined by "or".
    private func keysLabel(for entry: ShortcutEntry) -> NSView {
        let text = entry.chords.map(\.displayName).joined(separator: "  or  ")
        let label = NSTextField(labelWithString: text)
        label.font = .systemFont(ofSize: 13, weight: .medium)
        label.textColor = .labelColor
        label.alignment = .right
        label.setAccessibilityIdentifier("clemii.shortcuts.keys.\(entry.id.rawValue)")
        label.setAccessibilityLabel("\(entry.title): \(text)")
        return label
    }
}
