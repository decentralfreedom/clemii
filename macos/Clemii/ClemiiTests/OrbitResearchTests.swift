import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitResearchTests {
    private var calendar: Calendar { var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(identifier: "Europe/Berlin")!; return calendar }
    private var now: Date { calendar.date(from: .init(year: 2026, month: 12, day: 30, hour: 14))! }
    private func need(_ text: String) -> OrbitResearch.Need? { OrbitResearch.need(for: text, now: now, calendar: calendar) }

    @Test(arguments: ["fastest train tomorrow from Bremen to Kempten before 18:00", "Where can I buy a warm jacket?", "open YouTube", "find the cheapest flight from Hamburg to Palma tomorrow",
                      "Find something warm to wear", "Which file is the largest?", "Schreib Anna, dass es warm wird"])
    func looksNothingUpWhenNothingIsMissing(text: String) { #expect(need(text) == nil) }

    @Test func knowsWhatIsMissing() {
        let flight = need("find the cheapest flight from bremen 150km radius to somewhere warm in europe under 100 EUR tomorrow or day after")
        #expect(flight?.warmth == 15 && flight?.isGuess == true && flight?.isAll == false)
        #expect(flight?.place == "bremen" && flight?.km == 150)
        #expect(flight?.days.map { calendar.component(.day, from: $0) } == [31, 1])
        let question = need("Where in Europe is it at least 18 degrees tomorrow?")
        #expect(question?.warmth == 18 && question?.isGuess == false && question?.isAll == true && question?.days.count == 1)
        #expect(need("Flug nach irgendwo, wo es warm ist, ab Bremen")?.warmth == 15)
        #expect(need("irgendwo mit mindestens 20 Grad am Samstag")?.warmth == 20)
    }
    @Test func knowsTheAirportsAround() {
        let near = OrbitResearch.airports(near: "Bremen", within: 150).map(\.airport.code)
        #expect(near.first == "BRE" && Set(near).isSuperset(of: ["HAM", "HAJ", "FMO"]) && !near.contains("BER"))
        #expect(OrbitResearch.airports(near: "München", within: 100).first?.airport.code == "MUC")
        #expect(OrbitResearch.airports(near: "Nirgendwo", within: 150).isEmpty)
    }

    private struct Sky: OrbitForecast {
        var isDown = false, slow = false
        func now(for places: [OrbitResearch.Airport]) async throws -> [Double] { places.map { $0.code == "LPA" ? 17.8 : 4 } }
        func weather(at place: OrbitResearch.Airport) async throws -> (degrees: Double, code: Int)? { place.city == "Hamburg" ? (1.6, 61) : nil }
        func highs(for places: [OrbitResearch.Airport], on days: [Date], calendar: Calendar) async throws -> [[Double]] {
            if isDown { throw URLError(.notConnectedToInternet) }
            if slow { try await Task.sleep(for: .seconds(30)) }
            return places.map { place in days.indices.map { place.code == "TFS" ? 20.9 : place.code == "CTA" ? ($0 == 0 ? 18 : 12) : 9 } }
        }
    }
    @Test func rightNowIsNotTomorrow() async throws {
        let now = try #require(need("Wo ist es gerade in Europa über 15 Grad?"))
        #expect(now.isNow && now.isAll)
        let facts = try await OrbitResearch.find(now, with: Sky(), calendar: calendar)
        #expect(facts.answer == "Right now: Gran Canaria 17 \u{00B0}C.")
        #expect(need("Where in Europe is it above 15 degrees tomorrow?")?.isNow == false)
        #expect(try OpenMeteo.readNow(Data(#"[{"current":{"temperature_2m":17.8}},{"current":{"temperature_2m":12.5}}]"#.utf8)) == [17.8, 12.5])
    }
    @Test(arguments: ["Now how is the weather in Hamburg?", "Wie ist gerade das Wetter in Hamburg?", "How warm is it in Hamburg right now", "How warm is it in Hamburg?"])
    func theWeatherInACity(request: String) async throws {
        let found = try await OrbitResearch.find(try #require(need(request)), with: Sky(), calendar: calendar)
        #expect(found.answer == "Right now in Hamburg: 2 \u{00B0}C, rain.")
    }
    @Test(arguments: ["Where is it at the moment the warmest in Europe?", "Wo ist es gerade in Europa am wärmsten?"])
    func theWarmestPlace(request: String) async throws {
        let found = try await OrbitResearch.find(try #require(need(request)), with: Sky(), calendar: calendar)
        #expect(found.answer?.hasPrefix("Right now it\u{2019}s warmest in Gran Canaria, 18 \u{00B0}C") == true)
    }
    @Test(arguments: ["How is the weather in Hamburg tomorrow?", "How was the weather in Hamburg yesterday?", "Find a flight to the warmest city in Europe", "How is the weather in Narnia?", "How is the rest on Hamburg?"])
    func otherQuestionsAreNotGuessed(request: String) { #expect(need(request)?.isWeather != true) }

    @Test(arguments: [("Kannst du mir was raussuchen, Google Flight, Sky Scanner und Kiwi", true), ("find a cheap flight on kiwi", true), ("find the cheapest flight to somewhere warm", false), ("finde günstige Kopfhörer", false)])
    func aNamedPlaceIsNotLookedUp(request: String, isNamed: Bool) { #expect(OrbitBriefing.namesPlace(request) == isNamed) }
    @Test func aPlaceEndsBeforeTheNextWord() { #expect(need("fliegen von Bremen und 150 Kilometer Radius, irgendwo wo es warm ist")?.place == "bremen") }
    @Test func isWarmOnEveryDay() async throws {
        let facts = try await OrbitResearch.find(need("cheapest flight from Bremen 150 km around to somewhere warm tomorrow or the day after")!, with: Sky(), calendar: calendar)
        #expect(facts.known.count == 2 && facts.known[1].contains("Tenerife (TFS) 20") && !facts.known[1].contains("Catania"))
        #expect(facts.assumed == ["I took warm as at least 15 \u{00B0}C."] && facts.answer == nil && facts.sources.count == 2)
        let answer = try await OrbitResearch.find(need("Where is it warm tomorrow?")!, with: Sky(), calendar: calendar).answer
        #expect(answer == "Tenerife 20 \u{00B0}C, Catania 18 \u{00B0}C. That\u{2019}s the forecast for Thursday 31 December.", "\(answer ?? "")")
    }
    @Test func readsTheForecast() throws {
        let json = #"[{"daily":{"time":["2026-12-31","2027-01-01"],"temperature_2m_max":[20.1,null]}},{"daily":{"time":["2026-12-31","2027-01-01"],"temperature_2m_max":[8,9]}}]"#
        #expect(try OpenMeteo.read(Data(json.utf8), days: ["2026-12-31", "2027-01-01"]) == [[20.1], [8, 9]])
    }
    @Test(arguments: [true, false]) func goesOnWithoutTheForecast(isSkipped: Bool) async throws {
        let sky = Sky(isDown: !isSkipped, slow: isSkipped), need = need("Where is it warm tomorrow?")!, calendar = calendar
        let work = Task { try await OrbitResearch.find(need, with: sky, calendar: calendar) }
        if isSkipped { work.cancel() }
        await #expect(throws: (any Error).self) { _ = try await work.value }
    }
}
