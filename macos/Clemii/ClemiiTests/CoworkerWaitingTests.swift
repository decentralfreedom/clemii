import Foundation
import Testing
@testable import Clemii

@MainActor struct CoworkerWaitingTests {
    @Test func goesOnWhenTheNextControlAppears() {
        let before: Set = ["url|https://a.example/", "AXButton|Filters|"]
        #expect(CoworkerWaiting.hasAppeared("Apply", in: before.union(["AXButton|Apply|"]), since: before))
        #expect(!CoworkerWaiting.hasAppeared("Filters", in: before.union(["AXButton|Apply|"]), since: before), "It was there all along, so it proves nothing")
        #expect(!CoworkerWaiting.hasAppeared("Apply", in: before.union(["AXStaticText|Apply|"]), since: before), "Words are no control")
        #expect(!CoworkerWaiting.hasAppeared("", in: ["AXButton||"], since: []))
    }
    @Test func saysWhatIsThereNotWhatWasPressed() {
        #expect(CoworkerWaiting.result(before: "Shop", after: "12 headphones").contains("12 headphones"))
        #expect(!CoworkerWaiting.result(before: "Shop", after: "12 headphones").contains("Search"))
        #expect(!CoworkerWaiting.result(before: "Shop", after: "Shop").contains("done"), "A change is no proof that it was the right one")
    }
}
