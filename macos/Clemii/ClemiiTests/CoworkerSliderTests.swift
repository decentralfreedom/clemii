import Testing
@testable import Clemii

struct CoworkerSliderTests {
    private let price = CoworkerSlider.State(now: 400, lowest: 0, highest: 500)

    @Test func readsWhatWasSaid() {
        #expect(CoworkerSlider.shown(price) == "400 (0 to 500)")
        #expect(CoworkerSlider.wanted("99 €", in: price) == 99)
        #expect(CoworkerSlider.wanted("900", in: price) == nil, "Outside its range nothing is moved")
        #expect(CoworkerSlider.wanted("20 %", in: .init(now: 1, lowest: 0, highest: 1)) == 0.2)
    }
    /// "Under 100" must not end above 100.
    @Test func neverStopsAboveALimit() {
        #expect(CoworkerSlider.steps(from: 400, to: 99, size: 1) == 301)
        #expect(CoworkerSlider.steps(from: 400, to: 99, size: 10) == 31)
        #expect(CoworkerSlider.steps(from: 0, to: 99, size: 10) == 9)
        #expect(CoworkerSlider.steps(from: 99, to: 99, size: 1) == 0)
    }
    @Test func isFilledNotPressed() {
        let element = CoworkerObservation.Element(id: 3, role: "AXSlider", label: "Maximum price", url: nil, value: "400 (0 to 500)")
        #expect(element.line == "3 slider \"Maximum price\" = \"400 (0 to 500)\"")
    }
}
