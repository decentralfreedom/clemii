import Foundation

/// Trains: sets the conditions through the page's own address and compares the trains shown by calculating.
nonisolated struct OrbitTrip: OrbitSkill, Equatable {
    var wish: OrbitConditions
    var day: Date

    static func wish(in request: String, now: Date, calendar: Calendar) -> OrbitTrip? {
        guard request.range(of: #"\b(?:trains?|z[uü]ge?|bahn|ice|zugverbindung|zugfahrt|verbindung)\b"#, options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
        let wish = OrbitConditions.read(request, now: now, calendar: calendar)
        // Nothing to look after: then the page shows what was asked anyway.
        guard !wish.isUnsure, wish.day != nil || wish.isSearch else { return nil }
        return .init(wish: wish, day: wish.day ?? calendar.startOfDay(for: now))
    }

    // MARK: What the page shows

    struct Offer: Equatable { let leaves: Int, arrives: Int, minutes: Int, changes: Int?, cents: Int? }

    /// "Abfahrt 20:09. Ankunft 06:26. | Dauer: 10 Stunden 17 Minuten|3 Umstiege ab 169,99 €"
    static func offers(in text: String) -> [Offer] {
        let pattern = #"Abfahrt (\d{1,2}):(\d{2})\.? Ankunft (\d{1,2}):(\d{2})\.?\s*\|\s*Dauer: (?:(\d+) Stunden? ?)?(?:(\d+) Minuten?)?[^\n]*"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let text = text.replacingOccurrences(of: "\u{00A0}", with: " ")
        var offers: [Offer] = []
        for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            func number(_ index: Int) -> Int? { Range(match.range(at: index), in: text).flatMap { Int(text[$0]) } }
            guard let range = Range(match.range, in: text), let a = number(1), let b = number(2), let c = number(3), let d = number(4) else { continue }
            let line = String(text[range]), minutes = (number(5) ?? 0) * 60 + (number(6) ?? 0), leaves = a * 60 + b
            guard minutes > 0 else { continue }
            // From here on the list goes on with the next day.
            if let last = offers.last, leaves < last.leaves - 720 { break }
            // The page writes nothing at all where nobody has to change.
            let changes = line.contains("Umstieg") ? line.firstMatch(of: /(\d+) Umstiege?/).flatMap { Int($0.1) } : 0
            offers.append(.init(leaves: leaves, arrives: c * 60 + d, minutes: minutes, changes: changes, cents: CoworkerFacts.amounts(in: line).min()))
        }
        return offers
    }

    /// Those that keep every condition, the best one first.
    func best(of offers: [Offer]) -> [Offer] {
        let fitting = offers.filter { offer in
            // The arrival as it is printed. The duration only tells on which day that is.
            let days = (Double(offer.leaves + offer.minutes - offer.arrives) / 1_440).rounded(), end = offer.arrives + Int(days) * 1_440
            return wish.by.map { end <= $0 } ?? true && wish.from.map { offer.leaves >= $0 } ?? true && wish.until.map { offer.leaves <= $0 } ?? true
                && (!wish.isDirect || offer.changes == 0) && wish.cents.map { (offer.cents ?? .max) <= $0 } ?? true
                && (wish.rank != .cheapest || offer.cents != nil)
        }
        return fitting.sorted { a, b in
            switch wish.rank ?? .fastest {
            case .cheapest: (a.cents ?? .max, a.minutes, a.leaves) < (b.cents ?? .max, b.minutes, b.leaves)
            case .fastest: (a.minutes, a.cents ?? .max, a.leaves) < (b.minutes, b.cents ?? .max, b.leaves)
            case .earliest: (a.leaves, a.minutes) < (b.leaves, b.minutes)
            case .latest: (-a.leaves, a.minutes) < (-b.leaves, b.minutes)
            }
        }
    }

    // MARK: The next step

    /// The list of trains with another day and time, or nil when it already is the one that was asked for.
    func address(from page: String, calendar: Calendar) -> String? {
        guard Self.isList(page), let old = page.firstMatch(of: /([#&]hd=)([^&]*)/), let kind = page.firstMatch(of: /([#&]hza=)([^&]*)/) else { return nil }
        let date = calendar.dateComponents([.year, .month, .day], from: day)
        let wanted = String(format: "%04d-%02d-%02d", date.year ?? 0, date.month ?? 0, date.day ?? 0)
        let set = String(old.2).removingPercentEncoding ?? "", isArrival = wish.by != nil
        let limit = wish.by ?? wish.from ?? wish.until.map { max(0, $0 - 180) }
        let time = limit.map { OrbitConditions.clock(min($0, 23 * 60 + 59)) }
        if set.hasPrefix(wanted), time == nil || (set.dropFirst(11).prefix(5) == time! && kind.2 == (isArrival ? "A" : "D")) { return nil }
        return page.replacingOccurrences(of: #"([#&])hd=[^&]*"#, with: "$1hd=\(wanted)T\(time ?? "06:00"):00", options: .regularExpression)
            .replacingOccurrences(of: #"([#&])hza=[^&]*"#, with: "$1hza=\(isArrival ? "A" : "D")", options: .regularExpression)
    }
    private static func isList(_ page: String) -> Bool {
        guard let url = URLComponents(string: page), let host = url.host?.lowercased() else { return false }
        return (host == "bahn.de" || host == "www.bahn.de") && url.path == "/buchung/fahrplan/suche"
    }

    /// Both places are in: search. Day and time are set in the list, where it takes no calendar.
    private static func search(on page: CoworkerObservation, _ address: String) -> CoworkerReply? {
        guard let url = URLComponents(string: address), ["bahn.de", "www.bahn.de"].contains(url.host?.lowercased() ?? ""), ["", "/"].contains(url.path),
              ["Start", "Ziel"].allSatisfy({ name in page.elements.contains { $0.label == name && $0.value?.isEmpty == false } }),
              let button = page.only(page.elements.filter { $0.role == "AXButton" && $0.label == "Suchen" }) else { return nil }
        return .init(message: "I\u{2019}ll search.", action: .press, content: "", target: button.id, start: "", minutes: 0, more: true)
    }

    static func next(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> CoworkerReply? {
        guard let address = page.pageURL, let trip = wish(in: request, now: now, calendar: calendar) else { return nil }
        if let search = search(on: page, address) { return search }
        guard isList(address) else { return nil }
        if let wanted = trip.address(from: address, calendar: calendar) {
            return .init(message: "I\u{2019}ll set the day and the time.", action: .navigate, content: wanted, target: 0, start: "", minutes: 0, more: true)
        }
        let offers = offers(in: page.visibleText)
        guard !offers.isEmpty else { return nil }
        func answer(_ text: String) -> CoworkerReply { .init(message: text, action: .answer, content: "", target: 0, start: "", minutes: 0) }
        guard let best = trip.best(of: offers).first else {
            let missing = trip.wish.parts.isEmpty ? "" : " (\(trip.wish.parts.joined(separator: ", ")))"
            return answer("None of the trains shown for \(OrbitConditions.name(of: trip.day, calendar)) fits\(missing). Would you like to change something?")
        }
        if trip.wish.books, trip.wish.people == 1, let take = page.elements.first(where: {
            $0.role == "AXButton" && $0.label.contains("Abfahrt \(OrbitConditions.clock(best.leaves)), Ankunft \(OrbitConditions.clock(best.arrives))")
        }) {
            return .init(message: "I\u{2019}ll take this train.", action: .press, content: "", target: take.id, start: "", minutes: 0, more: true)
        }
        return answer(trip.sentence(best, calendar))
    }

    private func sentence(_ offer: Offer, _ calendar: Calendar) -> String {
        let name = switch wish.rank { case .cheapest: "cheapest"; case .earliest: "earliest"; case .latest: "latest"; default: "fastest" }
        let length = [offer.minutes / 60 > 0 ? "\(offer.minutes / 60) h" : nil, offer.minutes % 60 > 0 ? "\(offer.minutes % 60) min" : nil].compactMap { $0 }.joined(separator: " ")
        let changes = offer.changes.map { $0 == 0 ? ", without a change" : $0 == 1 ? ", one change" : ", \($0) changes" } ?? ""
        let price = offer.cents.map { String(format: ", from \u{20AC}%d.%02d", $0 / 100, $0 % 100) } ?? ""
        return "\(OrbitConditions.name(of: day, calendar)): the \(name) of the trains shown leaves at \(OrbitConditions.clock(offer.leaves)) and arrives at \(OrbitConditions.clock(offer.arrives)). It takes \(length)\(changes)\(price)."
            + (wish.people > 1 ? " I searched for one person, so check the price for \(wish.people)." : "")
    }
}
