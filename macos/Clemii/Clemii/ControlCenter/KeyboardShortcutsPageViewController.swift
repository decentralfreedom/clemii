// SPDX-License-Identifier: AGPL-3.0-only

import AppKit
import Combine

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
