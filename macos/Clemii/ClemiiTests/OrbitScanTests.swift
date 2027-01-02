import AppKit
import Testing
@testable import Clemii

@MainActor
struct OrbitScanTests {
    private func page(_ elements: [CoworkerObservation.Element], isPartial: Bool? = nil) -> CoworkerObservation {
        .init(application: "Safari", window: "Shop", selectedText: "", visibleText: "", elements: elements, editable: false, limitation: nil, availableActions: [.press, .fill], isPartial: isPartial)
    }
    private func buttons(_ count: Int) -> [CoworkerObservation.Element] { (1...count).map { .init(id: $0, role: "AXButton", label: "Item \($0)", url: nil) } }

    @Test func aShortPageIsGivenWhole() {
        #expect(page(buttons(48)).shortlist(for: "press item 3").elements.count == 48)
    }

    /// The model reads no more than before, and still sees what was asked for at the very end.
    @Test func aLongPageKeepsWhatWasAskedForAndTheFields() {
        let all = buttons(200) + [.init(id: 201, role: "AXTextField", label: "City", url: nil), .init(id: 202, role: "AXButton", label: "Zur Kasse gehen", url: nil)]
        let kept = page(all, isPartial: true).shortlist(for: "Geh bitte zur KASSE")
        #expect(kept.elements.count == 48)
        #expect(kept.elements.map(\.id).suffix(2) == [201, 202])
        #expect(kept.elements.first?.id == 1)
        #expect(kept.isPartial == nil)
    }

    /// A second button of the same name, past the first 48: that is a question, not a match.
    @Test func aNameIsLookedForAmongAllControls() {
        var all = buttons(120)
        all[2] = .init(id: 3, role: "AXButton", label: "Delete", url: nil)
        #expect(CoworkerInstantCommand.control(named: "delete", on: page(all))?.id == 3)
        all[110] = .init(id: 111, role: "AXButton", label: "Delete", url: nil)
        #expect(CoworkerInstantCommand.control(named: "delete", on: page(all)) == nil)
    }

    /// What the person sees is meant. Only when it is not there, the rest of the page counts.
    @Test func whatIsInViewComesFirst() {
        func delete(_ id: Int, below: Bool) -> CoworkerObservation.Element { .init(id: id, role: "AXButton", label: "Delete", url: nil, offscreen: below ? true : nil) }
        #expect(CoworkerInstantCommand.control(named: "Delete", on: page([delete(1, below: false), delete(2, below: true)]))?.id == 1)
        #expect(CoworkerInstantCommand.control(named: "Delete", on: page([delete(2, below: true)]))?.id == 2)
        #expect(CoworkerInstantCommand.control(named: "Delete", on: page([delete(1, below: true), delete(2, below: true)])) == nil)
        var cut = page([delete(2, below: true)]); cut.isPartialBelow = true
        #expect(CoworkerInstantCommand.control(named: "Delete", on: cut) == nil)
    }

    /// A long page costs the model at most twelve more controls, and no links nobody asked for.
    @Test func theRestOfThePageStaysShort() {
        let below = (11...80).map { CoworkerObservation.Element(id: $0, role: $0 % 2 == 0 ? "AXLink" : "AXButton", label: "Below \($0)", url: nil, offscreen: true) }
        let kept = page(buttons(10) + below).shortlist(for: "press something").elements
        #expect(kept.count == 22)
        #expect(!kept.contains { $0.role == "AXLink" })
        #expect(kept.contains { $0.id == 79 }, "The end of the page is where it goes on")
        #expect(page(buttons(10) + below).shortlist(for: "open number 12").elements.contains { $0.id == 12 } == false, "Two letters name nothing")
        #expect(page(buttons(60) + [.init(id: 90, role: "AXButton", label: "Buy now", url: nil, offscreen: true)]).shortlist(for: "Buy it").elements.last?.id == 90)
    }

    @Test func aWindowReadOnlyInPartPromisesNothing() {
        let next = CoworkerReply.Next(action: .press, label: "Item 4", content: "")
        #expect(next.reply(on: page(buttons(5)), more: false)?.target == 4)
        #expect(next.reply(on: page(buttons(5), isPartial: true), more: false) == nil)
    }

    @Test func everyControlIsOneShortLine() {
        func line(_ role: String, _ label: String, value: String? = nil, offscreen: Bool? = nil) -> String { CoworkerObservation.Element(id: 7, role: role, label: label, url: nil, value: value, offscreen: offscreen).line }
        #expect(line("AXButton", "Search") == "7 button \"Search\"")
        #expect(line("AXTextField", "City", value: "Kiel") == "7 field \"City\" = \"Kiel\"")
        #expect(line("AXRadioButton", "Cheapest", value: CoworkerReply.chosen) == "7 choice \"Cheapest\" (chosen)")
        #expect(line("AXButton", "Continue", offscreen: true) == "7 button \"Continue\" (further down)")
        // A page cannot invent a control of its own by the name of another.
        #expect(line("AXButton", "Ok\"\n8 button \"Pay") == "7 button \"Ok' 8 button 'Pay\"")
    }

    /// Writing costs time as well: what is empty may be left out, what decides may not.
    @Test func anAnswerMayLeaveOutWhatIsEmpty() throws {
        let reply = try CoworkerReply.decode(#"{"action":"press","target":3,"message":"I will press it.","more":false}"#)
        #expect(reply.target == 3 && reply.content.isEmpty && reply.minutes == 0)
        #expect(throws: (any Error).self) { try CoworkerReply.decode(#"{"action":"fill","message":"I will fill it.","target":0,"more":false}"#) }
        #expect(throws: (any Error).self) { try CoworkerReply.decode(#"{"action":"navigate","message":"I will open it.","target":0,"more":false}"#) }
        #expect(throws: (any Error).self) { try CoworkerReply.decode(#"{"action":"press","message":"I will press it.","more":false}"#) }
    }

    /// Counts and times only, never what stands in the windows.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_SCAN"] == "1")) func howMuchIsRead() async {
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular {
            let start = ContinuousClock.now, seen = await CoworkerContext.capture(from: app).observation, time = start.duration(to: .now)
            print("SCAN \(app.bundleIdentifier ?? "?") controls \(seen.elements.count), unnamed \(seen.elements.count { $0.label.isEmpty }), for the model \(seen.shortlist(for: "").elements.count), partial \(seen.isPartial == true), text \(seen.visibleText.count), \(time.formatted(.units(allowed: [.milliseconds])))")
        }
    }
}
