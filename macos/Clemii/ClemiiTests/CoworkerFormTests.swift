import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerFormTests {
    @Test(arguments: [("true", true), ("Yes", true), ("an", true), ("false", false), ("nein", false), ("not chosen", false), ("blue", nil), ("", nil)] as [(String, Bool?)])
    func knowsOnFromOff(word: String, isOn: Bool?) { #expect(CoworkerForm.ticks(word) == isOn) }
    @Test func aFieldTheModelForgotIsTakenFromTheWords() {
        func page(_ names: [String]) -> CoworkerObservation {
            .init(application: "Browser", window: "", selectedText: "", visibleText: "", elements: names.enumerated().map { .init(id: $0.offset + 1, role: "AXComboBox", label: $0.element, url: nil) }, editable: false, limitation: nil)
        }
        #expect(CoworkerForm.named(in: "Fill Where to with Europe", on: page(["Where from?", "Where to?"])) == 2)
        #expect(CoworkerForm.named(in: "Fill it with Europe", on: page(["Where from?", "Where to?"])) == nil)
        #expect(CoworkerForm.named(in: "City Berlin", on: page(["City", "City"])) == nil, "Two with the same name are not guessed")
        #expect(CoworkerForm.named(in: "Set it to 5", on: page(["To", ""])) == nil)
    }

    private func request(_ text: String) -> CoworkerRequest {
        let page = CoworkerObservation(application: "Any", window: "", selectedText: "", visibleText: "", elements: [
            .init(id: 1, role: "AXTextField", label: "First name", url: nil), .init(id: 2, role: "AXTextField", label: "City", url: nil),
            .init(id: 3, role: "AXTextField", label: "Number of guests", url: nil), .init(id: 4, role: "AXCheckBox", label: "Vegetarian lunch", url: nil, value: CoworkerReply.notChosen),
            .init(id: 5, role: "AXPopUpButton", label: "Sort by", url: nil, value: "Recommended"), .init(id: 6, role: "AXButton", label: "Send request", url: nil),
            .init(id: 7, role: "AXTextField", label: "Card", url: nil, value: CoworkerPrivacy.hidden),
        ], editable: false, limitation: nil)
        return .init(text: text, observation: page, history: [], now: Date(), timeZone: .current)
    }

    @Test func seesWhatABoxShowsNow() {
        #expect(CoworkerForm.stands("One way", in: ["One way", "Change ticket type. One way"]) && CoworkerForm.stands("One way", in: ["", "Change ticket type. One way"]))
        #expect(!CoworkerForm.stands("One way", in: ["Round trip", "Change ticket type. Round trip"]) && !CoworkerForm.stands("", in: [""]))
    }
    @Test func setsEverythingThatWasSaid() {
        let steps = CoworkerForm.steps(in: #"{"values":[{"number":1,"value":"Ben"},{"number":3,"value":"3"},{"number":4,"value":"on"},{"number":2,"value":"Kiel"},{"number":5,"value":"Best rating"}]}"#,
                                       for: request("Ben from Kiel, three guests, vegetarian, best rating first"))
        #expect(steps.map(\.label) == ["First name", "City", "Number of guests", "Vegetarian lunch", "Sort by"])
        #expect(steps.map(\.content) == ["Ben", "Kiel", "3", "", "Best rating"])
    }
    @Test func aNumberIsOnlyTheNumber() {
        let steps = CoworkerForm.steps(in: #"{"values":[{"said":"three guests","number":3,"value":"\"3 guests\""},{"said":"three guests","number":2,"value":"3"}]}"#, for: request("three guests"))
        #expect(steps.map(\.label) == ["Number of guests"] && steps.map(\.content) == ["3"], "And what was said once belongs to one field")
    }
    @Test func aBrokenValueFallsBackToWhatWasSaid() {
        let steps = CoworkerForm.steps(in: #"{"values":[{"said":"zwei","number":3,"value":"}"}]}"#, for: request("Bremen und zwei Gäste"))
        #expect(steps.map(\.content) == ["2"])
        #expect(CoworkerForm.steps(in: #"{"values":[{"said":"Number of guests","number":3,"value":"}, {"}]}"#, for: request("wir kommen")).isEmpty)
    }
    @Test func dropsWhatNobodySaid() {
        let steps = CoworkerForm.steps(in: #"{"values":[{"number":1,"value":"Ben"},{"number":2,"value":"Hamburg"},{"number":4,"value":"off"},{"number":5,"value":"recommended"},{"number":6,"value":"on"},{"number":7,"value":"Ben"},{"number":99,"value":"Ben"}]}"#, for: request("Ben"))
        #expect(steps.map(\.label) == ["First name"], "Made-up city, a switch that is off already, a button, a private field and an unknown number stay out")
    }
    @Test func neverPlansAButtonThatOnlySets() {
        let input = request("Fill in Ben")
        let reply = CoworkerReply(message: "x", action: .fill, content: "Ben", target: 1, start: "", minutes: 0, more: true)
        #expect(CoworkerForm.isWorthAsking(after: reply, to: input))
        #expect(CoworkerForm.plan([], with: reply, on: input.observation, for: input.text).more == false)
        #expect(CoworkerForm.asksForMore("Set the price to 90 and apply the filters") && !CoworkerForm.asksForMore("My first name is Greta"))
        #expect(!CoworkerForm.isWorthAsking(after: .init(message: "x", action: .press, content: "", target: 6, start: "", minutes: 0), to: input), "A button is no form")
    }

    private let sorting = ["Recommended", "Price: low to high", "Price: high to low", "Best rating"]
    @Test(arguments: [("Price: low to high", 1), ("Sort by price low to high", 1), ("best rating", 3), ("Sort by best rating and then tick free shipping", 3), ("Bewertung", nil), ("price", nil), ("cheapest first", nil)] as [(String, Int?)])
    func takesTheOptionThatWasMeant(wanted: String, index: Int?) { #expect(CoworkerForm.option(wanted, among: sorting) == index) }

    @Test func knowsANeedlessQuestion() {
        func answer(_ text: String) -> CoworkerReply { .init(message: text, action: .answer, content: "", target: 0, start: "", minutes: 0) }
        #expect(answer("I can change the arrival. Would you like me to proceed with that?").asksPermission)
        #expect(!answer("Which Saturday do you mean?").asksPermission)
    }
}
