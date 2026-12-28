import AppKit
import SwiftUI
import Testing
@testable import ClemiiMeetings

@MainActor
@Suite("The pill")
struct PillTests {
    private let area = NSRect(x: 0, y: 40, width: 1_440, height: 860)

    @Test("Question and pill share their upper right corner, and stay on the screen")
    func places() {
        let question = MeetingPill.frame(NSSize(width: 264, height: 120), in: area, place: nil)
        let pill = MeetingPill.frame(NSSize(width: 46, height: 116), in: area, place: nil)
        #expect(question.maxX == pill.maxX && question.maxY == pill.maxY && pill.maxX == 1_432)
        // Remembered on a large screen, shown on a small one; a damaged value counts as none.
        #expect(area.contains(MeetingPill.frame(NSSize(width: 264, height: 120), in: area, place: [3_000, 2_000])))
        #expect(area.contains(MeetingPill.frame(NSSize(width: 264, height: 120), in: area, place: [-50, -50])))
        #expect(MeetingPill.frame(NSSize(width: 46, height: 116), in: area, place: [1]) == pill)
    }

    @Test("The time")
    func time() {
        #expect([0, 59, 754, 3_600, 36_061].map(MeetingPill.time) == ["00:00", "00:59", "12:34", "1:00:00", "10:01:01"])
    }

    @Test("Every state says only what others may see")
    func words() throws {
        for (state, wide) in [(MeetingPill.State.recording(seconds: 5), 46.0), (.recording(seconds: 36_061), 46), (.ended(seconds: 5), 46), (.noSound(seconds: 5), 46), (.question(app: "Zoom"), 264)] {
            let size = NSHostingView(rootView: PillView(state: state) { _ in }).fittingSize
            #expect(size.width <= wide && size.height > 30, "\(state) \(size)")
        }
    }

    @Test("The view stays the same while the time runs, or a click on Stop would get lost")
    func inPlace() throws {
        let pill = MeetingPill(defaults: UserDefaults(suiteName: "pill-\(UUID().uuidString)")!) { _ in }
        pill.state = .recording(seconds: 1)
        defer { pill.state = nil }
        guard let panel = pill.panel else { return }
        let view = panel.contentView
        pill.state = .recording(seconds: 2)
        #expect(pill.panel === panel && panel.contentView === view)
        #expect(!panel.canBecomeKey && !panel.isKeyWindow)
        pill.state = nil
        #expect(pill.panel == nil && !panel.isVisible)
    }
}
