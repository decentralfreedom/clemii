import AppKit
import SwiftUI

// A concrete host avoids a Swift 6.3 optimizer crash in the synthesized deinit
// of a generic NSHostingView subclass, while preserving inactive-app clicks.
final class CompanionHostingView: NSHostingView<AnyView> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class CompanionPanel: NSPanel {
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { onEscape?() }
}

/// AppKit first-click behavior is explicit: Escape must work while Safari/Notes
/// keeps keyboard focus, including when SwiftUI's host application is inactive.
struct CompanionEscapeButton: NSViewRepresentable {
    let action: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(action) }
    func makeNSView(context: Context) -> FirstClickButton {
        let button = FirstClickButton(title: "esc", target: context.coordinator, action: #selector(Coordinator.press))
        button.isBordered = false
        button.font = .monospacedSystemFont(ofSize: 10, weight: .medium)
        button.contentTintColor = .secondaryLabelColor
        button.focusRingType = .none
        button.refusesFirstResponder = true
        button.sendAction(on: .leftMouseDown)
        button.setAccessibilityIdentifier("clemii.companion.stop")
        button.setAccessibilityLabel("Stop clemii")
        return button
    }
    func updateNSView(_ view: FirstClickButton, context: Context) { context.coordinator.action = action }
    final class Coordinator: NSObject {
        var action: () -> Void
        init(_ action: @escaping () -> Void) { self.action = action }
        @objc func press() { action() }
    }
    final class FirstClickButton: NSButton {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
        override var acceptsFirstResponder: Bool { false }
    }
}

struct CompanionPill: View {
    @ObservedObject var controller: AssistantCompanionController
    var body: some View {
        // Only the seconds need a clock.
        TimelineView(.periodic(from: .now, by: 1)) { time in
            OrbitPill(look: controller.look(at: time.date), talk: { controller.onMicrophone?() }, sources: controller.sources, skip: controller.finding == nil ? nil : { controller.skipFinding() }) {
                CompanionEscapeButton { controller.stop() }.frame(width: 30, height: 22).background(.primary.opacity(0.07), in: .rect(cornerRadius: 6, style: .continuous))
                    .help("Stop clemii; press again to dismiss")
            }
        }
        .padding(10).frame(width: 430, height: 72, alignment: .leading)
        .contextMenu {
            if !controller.response.isEmpty { Button("Read last reply") { controller.expanded.toggle() } }
            Button(controller.voiceEnabled ? "Mute spoken replies" : "Enable spoken replies") { controller.toggleVoice() }
            Button("New conversation") { controller.newConversation() }
            Divider()
            Button("Orbit Settings\u{2026}") { controller.onSettings?() }
            Button("Dismiss clemii") { controller.dismiss() }
        }
    }
}

struct CompanionCard: View {
    @ObservedObject var controller: AssistantCompanionController
    private var steps: [String] {
        guard controller.expanded, let pending = controller.pending, pending.action == .diagram else { return [] }
        return pending.content.split(separator: "\n").prefix(6).map(String.init)
    }
    var body: some View {
        OrbitCard(speech: controller.spokenText, answer: controller.waitingForInput || controller.expanded ? controller.response : "", steps: steps, notice: controller.notice,
                  hint: "Hold \(ClemiiShortcuts.chord(.assistant).displayName) to answer. Press Esc to stop.",
                  answers: controller.question == nil ? nil : { controller.answer($0) })
    }
}

enum CoworkerCalendarDraft {
    static func contents(_ reply: CoworkerReply, id: UUID = UUID(), now: Date = Date()) throws -> String {
        guard let start = ISO8601DateFormatter().date(from: reply.start), reply.minutes > 0, reply.minutes <= 480 else {
            throw CoworkerError.invalidResponse
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX"); formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        let title = reply.content.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: ";", with: "\\;").replacingOccurrences(of: ",", with: "\\,")
        return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Clemii//Calendar Draft//EN", "BEGIN:VEVENT",
                "UID:\(id.uuidString)@hush.local", "DTSTAMP:\(formatter.string(from: now))",
                "DTSTART:\(formatter.string(from: start))", "DTEND:\(formatter.string(from: start.addingTimeInterval(Double(reply.minutes * 60))))",
                "SUMMARY:\(title)", "DESCRIPTION:Prepared by clemii. Review before adding. No invitations sent.",
                "END:VEVENT", "END:VCALENDAR", ""].joined(separator: "\r\n")
    }

    @MainActor static func open(_ reply: CoworkerReply) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hush-calendar-drafts", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("Meeting-\(UUID().uuidString).ics")
        try contents(reply).write(to: file, atomically: true, encoding: .utf8)
        guard NSWorkspace.shared.open(file) else { try? FileManager.default.removeItem(at: file); throw CoworkerError.invalidResponse }
        // Calendar needs time to consume the file; only this temporary draft is removed.
        Task { try? await Task.sleep(for: .seconds(300)); try? FileManager.default.removeItem(at: file) }
    }
}
