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
        let pill = MeetingPill.frame(NSSize(width: 40, height: 74), in: area, place: nil)
        #expect(question.maxX == pill.maxX && question.maxY == pill.maxY && pill.maxX == 1_432)
        // Remembered on a large screen, shown on a small one; a damaged value counts as none.
        #expect(area.contains(MeetingPill.frame(NSSize(width: 264, height: 120), in: area, place: [3_000, 2_000])))
        #expect(area.contains(MeetingPill.frame(NSSize(width: 264, height: 120), in: area, place: [-50, -50])))
        #expect(MeetingPill.frame(NSSize(width: 40, height: 74), in: area, place: [1]) == pill)
    }

    @Test("The time")
    func time() {
        #expect([0, 59, 754, 3_600, 36_061].map(MeetingPill.clock) == ["00:00", "00:59", "12:34", "1:00:00", "10:01:01"])
    }

    @Test("Every state says only what others may see")
    func words() throws {
        for (state, isOpen) in [(MeetingPill.State.recording(seconds: 5), false), (.recording(seconds: 36_061), false), (.recording(seconds: 36_061), true), (.paused(seconds: 5), false), (.ended(seconds: 5), false), (.noSound(seconds: 5), false), (.saved(note: nil), false), (.saved(note: "The call was silent."), false), (.question(app: "Zoom"), false)] {
            let size = NSHostingView(rootView: PillView(state: state, isOpen: isOpen) { _ in }).fittingSize, given = PillView.size(state, isOpen: isOpen)
            #expect(abs(size.width - given.width - 40) < 1 && abs(size.height - given.height - 40) < 1, "\(state) \(size)")
        }
    }

    @Test("The wave glides evenly although the sound comes in uneven steps")
    func glides() {
        let glide = PillView.Glide()
        var last = glide.move(to: 100, 0), steps: [Double] = []
        for frame in 1...600 {
            let time = Double(frame) / 60, late = [0.0, 0.07, 0.02][Int(time * 10) % 3]
            let next = glide.move(to: 100 + Int((time - late) * 10), time)
            if frame > 120 { steps.append(next - last) }
            last = next
        }
        // A sixth of a level each frame, never back and never a jump.
        #expect(steps.allSatisfy { $0 > 0.11 && $0 < 0.22 }, "\(steps.min()!) \(steps.max()!)")
        #expect(abs(last - 197.5) < 1.5)
    }

    @Test("The line round the edge runs on by itself although the seconds come late")
    func turns() {
        var turn = PillView.Turn()
        func hear(_ seconds: Int, _ isPaused: Bool, _ now: Double) -> Bool { turn.hear(seconds, isPaused: isPaused, at: now) }
        #expect(hear(0, false, 100))
        // Looked at every 0.5 to 0.9 seconds: nothing sets the motion again.
        for now in stride(from: 100.5, to: 400, by: 0.7) { #expect(!hear(Int(now - 100), false, now)) }
        #expect(turn.seconds(at: 400.25) == 300.25)
        // A pause holds it where it is, and it goes on from there.
        #expect(hear(300, true, 400.25))
        #expect(turn.seconds(at: 900) == 300.25)
        #expect(hear(300, false, 900))
        #expect(turn.seconds(at: 901) == 301.25)
        #expect(hear(400, false, 901))
        #expect(turn.seconds(at: 901) == 400)
    }

    @Test("The line never jumps, not at a full minute either")
    func noJump() {
        var last = PillView.Turn.part(0)
        for step in 1...3_000 {
            let part = PillView.Turn.part(Double(step) / 10)
            if part.upperBound > 0.01 || last.lowerBound < 0.99 {
                #expect(abs(part.lowerBound - last.lowerBound) < 0.002 && abs(part.upperBound - last.upperBound) < 0.002)
            }
            last = part
        }
    }

    @Test("It opens away from the edge it stands at", arguments: [1_392.0, 0, 200, 1_100])
    func opens(x: Double) {
        let pill = NSRect(x: x, y: 500, width: 40, height: 74), place = MeetingPill.place(of: pill, in: area)
        #expect(MeetingPill.frame(pill.size, in: area, place: place) == pill)
        let open = MeetingPill.frame(NSSize(width: 232, height: 130), in: area, place: place)
        #expect(area.contains(open) && open.maxY == pill.maxY)
        #expect(x < 700 ? open.minX == pill.minX : open.maxX == pill.maxX)
        #expect(MeetingPill.frame(pill.size, in: area, place: MeetingPill.place(of: open, in: area)) == pill)
    }

    @Test("Only a click opens it, the end closes it")
    func opensByClick() {
        let pill = MeetingPill(defaults: UserDefaults(suiteName: "pill-\(UUID().uuidString)")!) { _ in }
        pill.open(true)
        #expect(!pill.isOpen)
        for state in [MeetingPill.State.recording(seconds: 1), .noSound(seconds: 2), .ended(seconds: 3)] { pill.state = state; #expect(!pill.isOpen) }
        let closed = pill.panel?.frame
        pill.open(true)
        pill.state = .paused(seconds: 4)
        #expect(pill.isOpen)
        if let closed, let open = pill.panel?.frame {
            #expect(open.maxX == closed.maxX && open.maxY == closed.maxY && open.width > 200, "\(closed) \(open)")
        }
        pill.state = .saved(note: nil)
        #expect(!pill.isOpen)
        pill.state = nil
    }

    @Test("Who speaks: the call before the microphone, and a steady noise is nobody")
    func speaking() {
        func levels(_ mine: Float, _ theirs: Float) -> [SIMD2<Float>] { Array(repeating: SIMD2(0.002, 0), count: 40) + Array(repeating: SIMD2(mine, theirs), count: 5) }
        #expect(MeetingPill.speaking([]) == .nobody)
        #expect(MeetingPill.speaking(levels(0.002, 0)) == .nobody)
        #expect(MeetingPill.speaking(levels(0.05, 0)) == .me)
        #expect(MeetingPill.speaking(levels(0.05, 0.1)) == .others)
        #expect(MeetingPill.speaking(levels(0.05, 0.1) + Array(repeating: SIMD2(0.002, 0), count: 9)) == .nobody)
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
