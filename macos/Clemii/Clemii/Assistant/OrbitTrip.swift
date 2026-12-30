import Foundation

/// A train the way it was asked for: which day, there by when, and what counts. Read from the words by fixed rules,
/// set on the page by its own address, and compared by calculating. No model can drop a condition on the way.
nonisolated struct OrbitTrip: Equatable {
    enum Rank { case fastest, cheapest, earliest, latest }
    /// Midnight of the day.
    var day: Date
    var limit: Int?, isArrival = false
    var rank: Rank?
    /// To take the train, not only to hear about it.
    var books = false

    // MARK: What was asked

    static func wish(in request: String, now: Date, calendar: Calendar) -> OrbitTrip? {
        let text = " " + request.lowercased().replacingOccurrences(of: #"[,!?]|\.(?!\d)"#, with: " ", options: .regularExpression) + " "
        func has(_ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }
        guard has(#"\b(?:trains?|z[uü]ge?|zug|bahn|ice|zugverbindung|zugfahrt|verbindung)\b"#) else { return nil }
        let today = calendar.startOfDay(for: now)
        var offset: Int?
        if has(#"\b(?:übermorgen|day after tomorrow)\b"#) { offset = 2 }
        else if has(#"\b(?:heute|today|tonight)\b"#) { offset = 0 }
        else if has(#"\b(?:morgen|tomorrow)\b"#) { offset = 1 }
        else {
            let names = [["sonntag", "sunday"], ["montag", "monday"], ["dienstag", "tuesday"], ["mittwoch", "wednesday"], ["donnerstag", "thursday"], ["freitag", "friday"], ["samstag|sonnabend", "saturday"]]
            if let index = names.firstIndex(where: { has("\\b(?:\($0.joined(separator: "|")))\\b") }) { offset = (index + 1 - calendar.component(.weekday, from: now) + 7) % 7 }
            // Another date is said some other way: then nothing here may claim to know it.
            else if has(#"\b\d{1,2}\. ?(?:\d{1,2}\b|jan|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez)|\b(?:next|nächste[nr]?|in \d+ (?:days|tagen|weeks|wochen))\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december) \d"#) { return nil }
        }
        var trip = OrbitTrip(day: today)
        let clock = #"(\d{1,2})(?:[:.](\d{2}))?\s*(uhr|am\b|pm\b|a\.m|p\.m|o'?clock)?"#
        func time(after words: String) -> Int? {
            guard let regex = try? NSRegularExpression(pattern: "\\b(?:\(words)) \(clock)(?![\\d%€])"), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            func part(_ index: Int) -> String? { Range(match.range(at: index), in: text).map { String(text[$0]) } }
            guard var hour = part(1).flatMap(Int.init), part(2) != nil || part(3) != nil || hour > 4 else { return nil }
            let minute = part(2).flatMap(Int.init) ?? 0, half = part(3) ?? ""
            if half.hasPrefix("p"), hour < 12 { hour += 12 }
            if half.hasPrefix("a"), hour == 12 { hour = 0 }
            return hour < 25 && minute < 60 ? hour * 60 + minute : nil
        }
        if let by = time(after: "vor|bis|spätestens|spätestens um|before|by|until|no later than") { (trip.limit, trip.isArrival) = (by, true) }
        else if has(#"\b(?:ankomm\w*|ankunft|arriv\w*|be there)\b"#), let at = time(after: "um|gegen|at|around") { (trip.limit, trip.isArrival) = (at, true) }
        else if let from = time(after: "ab|nach|um|gegen|after|from|at|around") { trip.limit = from }
        else if has(#"\b(?:morgen früh|vormittags?|morning|heute früh)\b"#) { trip.limit = 6 * 60 }
        else if has(#"\b(?:nachmittags?|afternoon)\b"#) { trip.limit = 12 * 60 }
        else if has(#"\b(?:abends?|evening|tonight)\b"#) { trip.limit = 17 * 60 }
        if has(#"\b(?:cheapest|günstigste\w*|billigste\w*|lowest)\b"#) { trip.rank = .cheapest }
        else if has(#"\b(?:fastest|quickest|schnellste\w*|best|beste\w*)\b"#) { trip.rank = .fastest }
        else if has(#"\b(?:earliest|first|früheste\w*|erste[rn]?|next|nächste[rn]?)\b"#) { trip.rank = .earliest }
        else if has(#"\b(?:latest|last|späteste\w*|letzte[rn]?)\b"#) { trip.rank = .latest }
        trip.books = has(#"\b(?:book|buche?n?|buch|reserve|reservieren?|take|nimm|kaufe?|buy)\b"#)
        // Without a day it is today, unless that is over.
        if offset == nil, let limit = trip.limit {
            let minutes = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
            offset = limit <= minutes + (trip.isArrival ? 60 : 0) ? 1 : 0
        }
        trip.day = calendar.date(byAdding: .day, value: offset ?? 0, to: today) ?? today
        // Nothing to look after: then the page shows what was asked anyway.
        return offset == nil && trip.limit == nil && trip.rank == nil ? nil : trip
    }

    // MARK: What the page shows

    struct Offer: Equatable { let leaves: Int, arrives: Int, minutes: Int, changes: Int?, cents: Int?, line: String }

    /// "Abfahrt 20:09. Ankunft 06:26. | Dauer: 10 Stunden 17 Minuten|3 Umstiege ab 169,99 €"
    static func offers(in text: String) -> [Offer] {
        let pattern = #"Abfahrt (\d{1,2}):(\d{2})\.? Ankunft (\d{1,2}):(\d{2})\.?\s*\|\s*Dauer: (?:(\d+) Stunden? ?)?(?:(\d+) Minuten?)?[^\n]*"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let text = text.replacingOccurrences(of: "\u{00A0}", with: " ")
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            func number(_ index: Int) -> Int? { Range(match.range(at: index), in: text).flatMap { Int(text[$0]) } }
            guard let range = Range(match.range, in: text), let a = number(1), let b = number(2), let c = number(3), let d = number(4) else { return nil }
            let line = String(text[range]), minutes = (number(5) ?? 0) * 60 + (number(6) ?? 0)
            guard minutes > 0 else { return nil }
            let changes = line.firstMatch(of: /(\d+) Umstiege?/).flatMap { Int($0.1) } ?? (line.contains("Direkt") ? 0 : nil)
            return Offer(leaves: a * 60 + b, arrives: c * 60 + d, minutes: minutes, changes: changes, cents: CoworkerFacts.amounts(in: line).min(), line: line)
        }
    }

    /// Those that keep every condition, the best one first. The page may list trains of the next day as well.
    func best(of offers: [Offer]) -> [Offer] {
        let fitting = offers.filter { offer in
            // The arrival as it is printed. The duration only tells on which day that is.
            let days = (Double(offer.leaves + offer.minutes - offer.arrives) / 1_440).rounded(), end = offer.arrives + Int(days) * 1_440
            guard let limit else { return true }
            return isArrival ? end <= limit : offer.leaves >= limit
        }
        func before(_ a: Offer, _ b: Offer) -> Bool {
            switch rank ?? .fastest {
            case .cheapest: (a.cents ?? .max, a.minutes, a.leaves) < (b.cents ?? .max, b.minutes, b.leaves)
            case .fastest: (a.minutes, a.cents ?? .max, a.leaves) < (b.minutes, b.cents ?? .max, b.leaves)
            case .earliest: (a.leaves, a.minutes) < (b.leaves, b.minutes)
            case .latest: (-a.leaves, a.minutes) < (-b.leaves, b.minutes)
            }
        }
        return (rank == .cheapest ? fitting.filter { $0.cents != nil } : fitting).sorted(by: before)
    }

    // MARK: The next step

    /// The list of trains with another day and time, or nil when it already is the one that was asked for.
    func address(from page: String, calendar: Calendar) -> String? {
        guard Self.isList(page), let old = page.firstMatch(of: /([#&]hd=)([^&]*)/), let kind = page.firstMatch(of: /([#&]hza=)([^&]*)/) else { return nil }
        let date = calendar.dateComponents([.year, .month, .day], from: day)
        let wanted = String(format: "%04d-%02d-%02d", date.year ?? 0, date.month ?? 0, date.day ?? 0)
        let set = String(old.2).removingPercentEncoding ?? "", setLimit = set.dropFirst(11).prefix(5)
        let time = limit.map { String(format: "%02d:%02d", min($0, 23 * 60 + 59) / 60, min($0, 23 * 60 + 59) % 60) }
        if set.hasPrefix(wanted), time == nil || (setLimit == time! && kind.2 == (isArrival ? "A" : "D")) { return nil }
        return page.replacingOccurrences(of: #"([#&])hd=[^&]*"#, with: "$1hd=\(wanted)T\(time ?? "06:00"):00", options: .regularExpression)
            .replacingOccurrences(of: #"([#&])hza=[^&]*"#, with: "$1hza=\(time != nil && isArrival ? "A" : "D")", options: .regularExpression)
    }
    private static func isList(_ page: String) -> Bool {
        guard let url = URLComponents(string: page), let host = url.host?.lowercased() else { return false }
        return (host == "bahn.de" || host == "www.bahn.de") && url.path == "/buchung/fahrplan/suche"
    }

    /// What to do on this page, or nil when it is not a list of trains: then everything goes its usual way.
    static func next(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> CoworkerReply? {
        guard let address = page.pageURL, isList(address), let trip = wish(in: request, now: now, calendar: calendar) else { return nil }
        if let wanted = trip.address(from: address, calendar: calendar) {
            return .init(message: "I\u{2019}ll set the day and the time.", action: .navigate, content: wanted, target: 0, start: "", minutes: 0, more: true)
        }
        let offers = offers(in: page.visibleText)
        guard !offers.isEmpty else { return nil }
        guard let best = trip.best(of: offers).first else {
            return .init(message: "None of the trains shown for \(trip.dayName(calendar)) \(trip.condition). Would you like another time?", action: .answer, content: "", target: 0, start: "", minutes: 0)
        }
        if trip.books, let take = page.elements.first(where: { $0.role == "AXButton" && $0.label.contains("Abfahrt \(clock(best.leaves)), Ankunft \(clock(best.arrives))") }) {
            return .init(message: "I\u{2019}ll take this train.", action: .press, content: "", target: take.id, start: "", minutes: 0, more: true)
        }
        return .init(message: trip.sentence(best, calendar), action: .answer, content: "", target: 0, start: "", minutes: 0)
    }

    private var condition: String { limit.map { isArrival ? "arrives by \(Self.clock($0))" : "leaves after \(Self.clock($0))" } ?? "fits" }
    private static func clock(_ minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60 % 24, minutes % 60) }
    private func dayName(_ calendar: Calendar) -> String {
        day.formatted(Date.FormatStyle(locale: Locale(identifier: "en_GB"), calendar: calendar, timeZone: calendar.timeZone).weekday(.wide).day().month(.wide))
    }
    private func sentence(_ offer: Offer, _ calendar: Calendar) -> String {
        let name = switch rank { case .cheapest: "cheapest"; case .earliest: "earliest"; case .latest: "latest"; default: "fastest" }
        let length = [offer.minutes / 60 > 0 ? "\(offer.minutes / 60) h" : nil, offer.minutes % 60 > 0 ? "\(offer.minutes % 60) min" : nil].compactMap { $0 }.joined(separator: " ")
        let changes = offer.changes.map { $0 == 0 ? ", without a change" : $0 == 1 ? ", one change" : ", \($0) changes" } ?? ""
        let price = offer.cents.map { String(format: ", from \u{20AC}%d.%02d", $0 / 100, $0 % 100) } ?? ""
        return "\(dayName(calendar)): the \(name) of the trains shown leaves at \(Self.clock(offer.leaves)) and arrives at \(Self.clock(offer.arrives)). It takes \(length)\(changes)\(price)."
    }
}
