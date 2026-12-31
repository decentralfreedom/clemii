import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitTripTests {
    private var calendar: Calendar { var one = Calendar(identifier: .gregorian); one.timeZone = TimeZone(identifier: "Europe/Berlin")!; return one }
    /// Wednesday, 30 December 2026, 18:45.
    private var now: Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: 30, hour: 18, minute: 45))! }
    private func wish(_ text: String) -> OrbitTrip? { OrbitTrip.wish(in: text, now: now, calendar: calendar) }

    private func read(_ text: String) -> OrbitConditions { OrbitConditions.read(text, now: now, calendar: calendar) }

    /// The day of the month, there by, not before, gone by.
    @Test(arguments: [
        ("Gib mir den schnellsten Zug morgen Bremen - Kempten, das ich vor 18 Uhr ankomme", 31, 1080, nil, nil),
        ("Find the best and cheapest train, I need to arrive in Kempten before 19:00", 31, 1140, nil, nil),
        ("Find me the fastest train tomorrow after 9 am", 31, nil, 540, nil),
        ("Günstigster Zug am Freitag nach 14:30 Uhr", 1, nil, 870, nil),
        ("Which train gets me to Hamburg by 11 pm", 30, 1380, nil, nil),
        ("Zug am 2. Januar vor 18 Uhr", 2, 1080, nil, nil),
        ("train on January 2nd before 6pm", 2, 1080, nil, nil),
        ("Zug am 14.2. vor 18 Uhr", 14, 1080, nil, nil),
        ("Zug morgen nicht vor 10 Uhr", 31, nil, 600, nil),
        ("Zug morgen Abfahrt vor 10 Uhr", 31, nil, nil, 600),
        ("leave before 10:00 tomorrow by train", 31, nil, nil, 600),
        ("Zug morgen zwischen 10 und 12 Uhr", 31, nil, 600, 720),
        ("Ich muss morgen um 18 Uhr in Kempten sein, welcher Zug", 31, 1080, nil, nil),
        ("Zug morgen Ankunft 18 Uhr", 31, 1080, nil, nil),
        ("Zug morgen, Ankunft bis achtzehn Uhr", 31, 1080, nil, nil),
        ("fastest train tomorrow arriving before six pm", 31, 1080, nil, nil),
        ("Zug am Mittwoch vor 12 Uhr", 6, 720, nil, nil),
        ("Zug in 3 Tagen ab 10 Uhr", 2, nil, 600, nil),
        ("Zug morgen für unter 50 Euro", 31, nil, nil, nil),
    ] as [(String, Int, Int?, Int?, Int?)])
    func understandsDayAndTime(text: String, day: Int, by: Int?, from: Int?, until: Int?) {
        let wish = read(text)
        #expect(wish.day.map { calendar.component(.day, from: $0) } == day && wish.by == by && wish.from == from && wish.until == until && !wish.isUnsure, "\(wish)")
    }
    @Test func understandsTheRest() {
        let wish = read("Günstigster Flug für 2 Personen morgen unter 49,50 € ohne Umstieg")
        #expect(wish.cents == 4950 && wish.isDirect && wish.people == 2 && wish.rank == .cheapest && wish.isSearch)
        #expect(read("cheapest flight under €100").cents == 10000)
        #expect(read("Letzter Zug spätestens um 18 Uhr da").rank == .latest && read("Zug morgen spätestens um 18 Uhr da").rank == nil)
        #expect(!read("What does this mail say about tomorrow?").isSearch)
    }
    @Test(arguments: ["Zug morgen um halb sechs", "Zug nächste Woche", "Zug am 35. Januar", "Zug morgen oder übermorgen", "train tomorrow or day after", "Zug Freitag oder Samstag vor 18 Uhr"])
    func admitsWhatItDoesNotKnow(text: String) { #expect(read(text).isUnsure && wish(text) == nil) }
    @Test(arguments: ["Find the cheapest flight tomorrow", "Zug nach Bremen"])
    func leavesTheRestToOthers(text: String) { #expect(wish(text) == nil) }

    @Test func saysWhatItCouldNotCheck() {
        let shop = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "HAM - PMI 64 €", elements: [], editable: false, limitation: nil, pageURL: "https://flights.example")
        func answer(_ request: String, _ text: String) -> String {
            CoworkerReply(message: text, action: .answer, content: "", target: 0, start: "", minutes: 0)
                .honest(about: .init(text: request, observation: shop, history: [], now: now, timeZone: calendar.timeZone)).message
        }
        #expect(answer("Cheapest flight tomorrow under 100 euros, non-stop", "Palma for €64.") == "Palma for €64. Please check yourself: Thursday 31 December, without a change.")
        #expect(answer("Cheapest flight under 50 euros", "Palma for €64.").hasSuffix("under €50."))
        #expect(answer("Cheapest flight under 100 euros", "Palma for €64.") == "Palma for €64.")
        #expect(answer("What does the page say about 10:00 tomorrow?", "It starts at 10:00.") == "It starts at 10:00.")
    }

    private let list = """
    Abfahrt 08:44. Ankunft 17:08. | Dauer: 8 Stunden 24 Minuten|3 Umstiege ab 59,99 €
    Abfahrt 09:15. Ankunft 16:18. | Dauer: 7 Stunden 3 Minuten|2 Umstiege ab 119,99 €
    Abfahrt 10:09. Ankunft 18:01. | Dauer: 6 Stunden 52 Minuten|1 Umstieg ab 39,99 €
    Abfahrt 22:17. Ankunft 07:48. | Dauer: 9 Stunden 31 Minuten|4 Umstiege ab 19,99 €
    """
    private func page(_ day: String, _ kind: String, _ text: String? = nil, elements: [CoworkerObservation.Element] = []) -> CoworkerObservation {
        .init(application: "Safari", window: "", selectedText: "", visibleText: text ?? list, elements: elements, editable: false, limitation: nil,
              pageURL: "https://www.bahn.de/buchung/fahrplan/suche#sts=true&so=Bremen%20Hbf&hd=\(day)&hza=\(kind)&hz=%5B%5D")
    }
    @Test func searchesOnceBothPlacesAreIn() {
        func start(_ goal: String?) -> CoworkerReply? {
            next("schnellster Zug morgen von Bremen nach Kempten", .init(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [
                .init(id: 1, role: "AXTextField", label: "Start", url: nil, value: "Bremen Hbf"), .init(id: 2, role: "AXTextField", label: "Ziel", url: nil, value: goal),
                .init(id: 3, role: "AXButton", label: "Suchen", url: nil)], editable: false, limitation: nil, pageURL: "https://www.bahn.de/"))
        }
        #expect(start("Kempten")?.target == 3 && start("Kempten")?.action == .press && start(nil) == nil)
    }
    private func next(_ request: String, _ page: CoworkerObservation) -> CoworkerReply? { OrbitTrip.next(for: request, on: page, now: now, calendar: calendar) }

    @Test func setsDayAndTimeFirst() throws {
        let reply = try #require(next("Schnellster Zug morgen, vor 18 Uhr ankommen", page("2026-12-30T18:45:38", "D")))
        #expect(reply.action == .navigate && reply.more)
        #expect(reply.content == "https://www.bahn.de/buchung/fahrplan/suche#sts=true&so=Bremen%20Hbf&hd=2026-12-31T18:00:00&hza=A&hz=%5B%5D")
        #expect(CoworkerCaution.judge(reply, on: page("2026-12-30T18:45:38", "D"), goal: "") == .go)
    }
    @Test(arguments: [("Schnellster Zug morgen, vor 18 Uhr ankommen", "09:15", "16:18"), ("Günstigster Zug morgen, vor 18 Uhr ankommen", "08:44", "17:08")])
    func answersOnlyWithWhatFits(request: String, leaves: String, arrives: String) throws {
        let reply = try #require(next(request, page("2026-12-31T18:00:00", "A")))
        #expect(reply.action == .answer && reply.message.contains(leaves) && reply.message.contains(arrives) && reply.message.hasPrefix("Thursday 31 December"), "\(reply.message)")
    }
    @Test func saysWhenNothingFits() throws {
        let reply = try #require(next("Schnellster Zug morgen, vor 9 Uhr ankommen", page("2026-12-31T09:00:00", "A")))
        #expect(reply.message.hasPrefix("None of the trains shown") && reply.message.hasSuffix("?"))
    }
    @Test func bookingStillAsksForThatTrain() throws {
        let label = "Weiter, Auswahl: Bremen Hbf nach Kempten(Allgäu)Hbf, Abfahrt 09:15, Ankunft 16:18, Preis ab 119,99 €"
        let shown = page("2026-12-31T18:00:00", "A", elements: [.init(id: 7, role: "AXButton", label: label, url: nil)])
        let reply = try #require(next("Buche den schnellsten Zug morgen, vor 18 Uhr ankommen", shown))
        #expect(reply.action == .press && reply.target == 7)
        if case .choose = CoworkerCaution.judge(reply, on: shown, goal: "Buche den schnellsten Zug morgen") {} else { Issue.record("It has to ask before taking a train") }
    }
    @Test(arguments: [("Schnellster Zug morgen ab 6 Uhr ohne Umstieg", "None of the trains"), ("Schnellster Zug morgen ab 6 Uhr unter 50 Euro", "10:09"), ("Günstigster Zug morgen ab 6 Uhr für 2 Personen", "check the price for 2")])
    func keepsEveryCondition(request: String, expected: String) throws {
        let reply = try #require(next(request, page("2026-12-31T06:00:00", "D")))
        #expect(reply.message.contains(expected), "\(reply.message)")
    }
    @Test func aTrainWithoutAWordAboutChangesIsDirect() throws {
        let shown = """
        Abfahrt 05:57. Ankunft 07:25. | Dauer: 1 Stunde 28 Minuten ab 29,60 €
        Abfahrt 06:33. Ankunft 07:45. | Dauer: 1 Stunde 12 Minuten ab 29,60 €
        Abfahrt 06:46. Ankunft 07:55. | Dauer: 1 Stunde 9 Minuten
        """
        let reply = try #require(next("günstigster Zug morgen ohne Umstieg unter 50 Euro", page("2026-12-31T06:00:00", "D", shown)))
        #expect(reply.message.contains("06:33") && reply.message.contains("without a change"), "\(reply.message)")
    }
    @Test func stopsWhereTheNextDayBegins() {
        let text = list + "\nAbfahrt 00:20. Ankunft 05:00. | Dauer: 4 Stunden 40 Minuten|1 Umstieg ab 9,99 €"
        #expect(OrbitTrip.offers(in: text).count == 4)
    }
    @Test func leavesOtherPagesAlone() {
        var other = page("2026-12-30T18:45:38", "D"); other = .init(application: "Safari", window: "", selectedText: "", visibleText: list, elements: [], editable: false, limitation: nil, pageURL: "https://bahn.de.example.org/buchung/fahrplan/suche#hd=1&hza=D")
        #expect(next("Schnellster Zug morgen", other) == nil)
    }
}
