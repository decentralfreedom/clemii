import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerWaitingTests {
    @Test func aSettingNobodySpokeOfIsNotTheWish() {
        #expect(!CoworkerWaiting.isWhole("Buy the Aria One", set: "Set \u{201C}Sort by\u{201D} to Price: low to high."))
        #expect(CoworkerWaiting.isWhole("Change the ticket type to one way", set: "Set \u{201C}Change ticket type. Round trip\u{201D} to One way."))
    }

    @Test func goesOnWhenTheNextControlAppears() {
        let before: Set = ["url|https://a.example/", "AXButton|Filters|"]
        #expect(CoworkerWaiting.hasAppeared("Apply", in: before.union(["AXButton|Apply|"]), since: before))
        #expect(!CoworkerWaiting.hasAppeared("Filters", in: before.union(["AXButton|Apply|"]), since: before), "It was there all along, so it proves nothing")
        #expect(!CoworkerWaiting.hasAppeared("Apply", in: before.union(["AXStaticText|Apply|"]), since: before), "Words are no control")
        #expect(!CoworkerWaiting.hasAppeared("", in: ["AXButton||"], since: []))
    }
    @Test func noticesADialog() {
        #expect(CoworkerWaiting.isDialog(role: "AXGroup", subrole: "AXApplicationDialog") && CoworkerWaiting.isDialog(role: "AXSheet", subrole: nil) && !CoworkerWaiting.isDialog(role: "AXGroup", subrole: nil))
        #expect(CoworkerWaiting.hasDialog(["dialog|Dates"], since: []) && !CoworkerWaiting.hasDialog(["dialog|Dates"], since: ["dialog|Dates"]))
    }
    @Test func oneWishThatStandsThereIsDone() {
        let set = "Set \u{201C}Ticket type\u{201D} to One way."
        #expect(CoworkerWaiting.isWhole("Change the ticket type to one way", set: set) && CoworkerWaiting.isWhole("Stell die Ankunft auf den 3. Januar", set: "Set \u{201C}Ankunft\u{201D} to 2027-01-03."))
        #expect(!CoworkerWaiting.isWhole("One way and two passengers", set: set) && !CoworkerWaiting.isWhole("One way under 100 euros", set: set))
        #expect(!CoworkerWaiting.isWhole("One way for 2 people", set: set), "The 2 was not set yet")
        #expect(!CoworkerWaiting.isWhole("Change the ticket type to one way", set: "I chose One way."), "Not seen there, so it is looked at")
    }
    @Test func openingAPanelIsNotTheEnd() {
        #expect(CoworkerWaiting.isOnlyTheWay(true, for: "Change the arrival to Saturday") && CoworkerWaiting.isOnlyTheWay(true, for: "Nur Direktflüge"))
        #expect(!CoworkerWaiting.isOnlyTheWay(true, for: "Open the menu") && !CoworkerWaiting.isOnlyTheWay(true, for: "Bitte öffne die Einstellungen") && !CoworkerWaiting.isOnlyTheWay(false, for: "Change it"))
    }
    @Test func namesWhatWasSetAndWhereItEnded() {
        var progress = CoworkerProgress(goal: "Find it", conversation: [])
        progress.record(.press, result: "I pressed \u{201C}Filters\u{201D} and the page went on. Have a look.", seen: "The page has changed. Have a look.")
        progress.record(.fill, result: "Set \u{201C}Price\u{201D} to 90.")
        progress.record(.press, result: "I pressed \u{201C}Search\u{201D} and the page went on. Have a look.", seen: "\u{201C}4 hotels\u{201D} is open. Have a look.")
        #expect(progress.receipt == "Set \u{201C}Price\u{201D} to 90. \u{201C}4 hotels\u{201D} is open. Have a look.")
        #expect(progress.checkpoints[0].result.contains("Filters"), "The model still learns what was done")
    }
    @Test func saysWhatIsThereNotWhatWasPressed() {
        #expect(CoworkerWaiting.result(before: "Shop", after: "12 headphones").contains("12 headphones"))
        #expect(!CoworkerWaiting.result(before: "Shop", after: "12 headphones").contains("Search"))
        #expect(!CoworkerWaiting.result(before: "Shop", after: "Shop").contains("done"), "A change is no proof that it was the right one")
    }
}
