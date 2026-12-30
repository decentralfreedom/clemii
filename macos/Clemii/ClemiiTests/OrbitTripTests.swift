import Foundation
import Testing
@testable import Clemii

@MainActor struct OrbitTripTests {
    private var calendar: Calendar { var one = Calendar(identifier: .gregorian); one.timeZone = TimeZone(identifier: "Europe/Berlin")!; return one }
    /// Wednesday, 30 December 2026, 18:45.
    private var now: Date { calendar.date(from: DateComponents(year: 2026, month: 12, day: 30, hour: 18, minute: 45))! }
    private func wish(_ text: String) -> OrbitTrip? { OrbitTrip.wish(in: text, now: now, calendar: calendar) }

    @Test(arguments: [
        ("Gib mir den schnellsten Zug morgen Bremen - Kempten, das ich vor 18 Uhr ankomme", 31, 1080, true, OrbitTrip.Rank.fastest),
        ("Find the best and cheapest train from Bremen to Kempten, I need to arrive in Kempten before 19:00", 31, 1140, true, .cheapest),
        ("Find me the fastest train tomorrow after 9 am", 31, 540, false, .fastest),
        ("Günstigster Zug am Freitag nach 14:30 Uhr", 1, 870, false, .cheapest),
        ("Which train gets me to Hamburg by 11 pm", 30, 1380, true, nil),
    ] as [(String, Int, Int, Bool, OrbitTrip.Rank?)])
    func understands(text: String, day: Int, limit: Int, isArrival: Bool, rank: OrbitTrip.Rank?) throws {
        let trip = try #require(wish(text))
        #expect(calendar.component(.day, from: trip.day) == day && trip.limit == limit && trip.isArrival == isArrival && trip.rank == rank, "\(trip)")
    }
    @Test(arguments: ["Find the cheapest flight tomorrow", "Zug nach Bremen", "Fastest train on 12 March before 18:00 on march 12", "Zug am 14.2. vor 18 Uhr"])
    func claimsNothingItDoesNotKnow(text: String) { #expect(wish(text) == nil) }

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
    @Test func leavesOtherPagesAlone() {
        var other = page("2026-12-30T18:45:38", "D"); other = .init(application: "Safari", window: "", selectedText: "", visibleText: list, elements: [], editable: false, limitation: nil, pageURL: "https://bahn.de.example.org/buchung/fahrplan/suche#hd=1&hza=D")
        #expect(next("Schnellster Zug morgen", other) == nil)
    }
}
