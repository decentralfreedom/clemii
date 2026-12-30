import Foundation

/// What has to hold, whatever is being looked for: a day, times, a price, no changes, and what counts.
/// Read from the words by fixed rules, so that no condition can get lost between the request and the answer.
nonisolated struct OrbitConditions: Equatable {
    enum Rank { case fastest, cheapest, earliest, latest }
    /// Midnight of the day.
    var day: Date?
    /// Minutes of the day: there by, not before, gone by.
    var by: Int?, from: Int?, until: Int?
    var cents: Int?
    var isDirect = false
    var people = 1
    var rank: Rank?
    /// To take it, not only to hear about it.
    var books = false
    /// A day or time is said in a way these rules do not know. Then they may not claim to know it.
    var isUnsure = false

    /// Something is being compared, so an answer has to keep to all of it.
    var isSearch: Bool { rank != nil || cents != nil || isDirect }

    static func read(_ request: String, now: Date, calendar: Calendar) -> OrbitConditions {
        var text = " " + request.lowercased().replacingOccurrences(of: #"[!?;]|[.,](?!\d)"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression) + " "
        for (index, words) in ["ein|one", "zwei|two", "drei|three", "vier|four", "fünf|five", "sechs|six", "sieben|seven", "acht|eight", "neun|nine", "zehn|ten", "elf|eleven", "zwölf|twelve",
                               "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn", "zwanzig", "einundzwanzig", "zweiundzwanzig", "dreiundzwanzig"].enumerated() {
            text = text.replacingOccurrences(of: "\\b(?:\(words))(?= (?:uhr|am|pm|o'?clock|personen|people|persons|adults|erwachsene|leute)\\b)", with: "\(index + 1)", options: .regularExpression)
        }
        func groups(_ pattern: String) -> [String?]? {
            guard let regex = try? NSRegularExpression(pattern: pattern), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } }
        }
        func has(_ pattern: String) -> Bool { groups(pattern) != nil }
        var result = OrbitConditions()

        // Times
        let clock = #"(\d{1,2})(?:[:.](\d{2}))?\s*(uhr\b|am\b|pm\b|o'?clock\b)?(?![\d%])(?!\s*(?:€|eur|tag|day|woche|week|min|stund|hour|person|people|grad|°|degree|km|\.\d))"#
        func minutes(_ part: ArraySlice<String?>) -> Int? {
            let part = Array(part)
            guard var hour = part[0].flatMap({ Int($0) }), part[1] != nil || part[2] != nil || hour > 4 else { return nil }
            let minute = part[1].flatMap { Int($0) } ?? 0, half = part[2] ?? ""
            if half == "pm", hour < 12 { hour += 12 }
            if half == "am", hour == 12 { hour = 0 }
            return hour < 25 && minute < 60 ? hour * 60 + minute : nil
        }
        func time(after words: String) -> Int? { groups("\\b(?:\(words)) \(clock)").flatMap { minutes($0[1...3]) } }
        let arrives = has(#"\b(?:ankomm\w*|ankunft|arriv\w*|be (?:there|in|at)|sein|da bin|get (?:me )?to)\b"#)
        let leaves = has(#"\b(?:abfahr\w*|losfahr\w*|abflug|abflieg\w*|leav\w*|depart\w*)\b"#)
        if let both = groups("\\b(?:zwischen|between) \(clock) (?:und|and) \(clock)"), let end = minutes(both[4...6]) {
            (result.from, result.until) = (minutes(both[1...3]) ?? both[1].flatMap { Int($0) }.map { $0 * 60 }, end)
        } else if let first = time(after: "(?:nicht|nich) vor|not before|no earlier than|frühestens(?: um)?") { result.from = first }
        else if let last = time(after: "nicht nach|not after|vor|bis|spätestens(?: um)?|before|by|until|no later than") {
            if leaves, !arrives { result.until = last } else { result.by = last }
        } else if arrives, let at = time(after: "ankunft|arrival|um|gegen|at|around") { result.by = at }
        else if let start = time(after: "ab|nach|um|gegen|after|from|at|around") { result.from = start }
        else if has(#"\b(?:halb|viertel|half past|quarter)\b"#) { result.isUnsure = true }
        else if has(#"\b(?:morgen früh|vormittags?|morning|heute früh)\b"#) { result.from = 6 * 60 }
        else if has(#"\b(?:nachmittags?|afternoon)\b"#) { result.from = 12 * 60 }
        else if has(#"\b(?:abends?|evening|tonight)\b"#) { result.from = 17 * 60 }

        // The day
        let today = calendar.startOfDay(for: now), time = calendar.component(.hour, from: now) * 60 + calendar.component(.minute, from: now)
        let isOver = (result.by.map { $0 <= time + 60 } ?? false) || ((result.from ?? result.until).map { $0 <= time } ?? false)
        func later(_ days: Int) -> Date? { calendar.date(byAdding: .day, value: days, to: today) }
        func date(_ day: Int, _ month: Int, _ year: Int? = nil) -> Date? {
            let year = year.map { $0 < 100 ? 2_000 + $0 : $0 }, this = calendar.component(.year, from: now)
            func made(_ year: Int) -> Date? {
                let parts = DateComponents(year: year, month: month, day: day)
                return calendar.date(from: parts).flatMap { calendar.component(.day, from: $0) == day && calendar.component(.month, from: $0) == month ? $0 : nil }
            }
            guard let first = made(year ?? this) else { return nil }
            return year == nil && first < today ? made(this + 1) : first
        }
        let months = ["jan", "feb", "m(?:är|ar|rz)", "apr", "ma[iy]", "jun", "jul", "aug", "sep", "o[kc]t", "nov", "de[zc]"]
        let days = ["sonntag|sunday", "montag|monday", "dienstag|tuesday", "mittwoch|wednesday", "donnerstag|thursday", "freitag|friday", "samstag|sonnabend|saturday"]
        if let month = months.firstIndex(where: { has("\\b\\d{1,2}(?:st|nd|rd|th)? (?:of )?\($0)[a-zä]*\\b|\\b\($0)[a-z]* \\d{1,2}(?:st|nd|rd|th)?\\b") }) {
            let found = groups("\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?\(months[month])[a-zä]*\\b") ?? groups("\\b\(months[month])[a-z]* (\\d{1,2})(?:st|nd|rd|th)?\\b")
            result.day = found?[1].flatMap { Int($0) }.flatMap { date($0, month + 1) }
            if result.day == nil { result.isUnsure = true }
        } else if let found = groups(#"\b(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2}))?(?!\d| ?uhr| ?(?:€|eur))"#), let day = found[1].flatMap({ Int($0) }), let month = found[2].flatMap({ Int($0) }), let named = date(day, month, found[3].flatMap { Int($0) }) {
            result.day = named
        } else if has(#"\b(?:nächste|next|kommende|in \d+|in (?:einer|zwei|a|two)) (?:woche[n]?|weeks?|monate?n?|months?)\b|\bwochenende|\bweekend"#) { result.isUnsure = true }
        else if let count = groups(#"\bin (\d{1,2}) (?:tagen|days)\b"#)?[1].flatMap({ Int($0) }) { result.day = later(count) }
        else if has(#"\b(?:übermorgen|day after tomorrow)\b"#) { result.day = later(2) }
        else if has(#"\b(?:heute|today|tonight)\b"#) { result.day = today }
        else if has(#"\b(?:morgen|tomorrow)\b"#) { result.day = later(1) }
        else if let index = days.firstIndex(where: { has("\\b(?:\($0))\\b") }) {
            let ahead = (index + 1 - calendar.component(.weekday, from: now) + 7) % 7
            result.day = later(ahead == 0 && isOver ? 7 : ahead)
        } else if result.by != nil || result.from != nil || result.until != nil { result.day = isOver ? later(1) : today }

        // Two days at once are not one of them.
        let day = "(?:heute|morgen|übermorgen|today|tomorrow|(?:the )?day after(?: tomorrow)?|" + days.joined(separator: "|") + ")"
        if has("\\b\(day) (?:oder|or|bis|to|und|and|/) (?:am |on )?\(day)\\b") { result.isUnsure = true; result.day = nil }

        // What it may cost, and what counts
        if let price = groups(#"\b(?:unter|under|below|max(?:imal|imum)?|höchstens|less than|up to|at most|bis(?: zu)?|für|for)\s*(?:€|eur |euro )?\s*(\d{1,5})(?:[.,](\d{2}))?\s*(€|eur\b|euros?\b)"#)
            ?? groups(#"\b(?:unter|under|below|max(?:imal|imum)?|höchstens|less than|up to|at most)\s*(?:€|eur |euro )\s*(\d{1,5})(?:[.,](\d{2}))?"#) {
            result.cents = price[1].flatMap { Int($0) }.map { $0 * 100 + (price[2].flatMap { Int($0) } ?? 0) }
        }
        result.isDirect = has(#"\b(?:ohne (?:umst\w+|umzusteigen)|direkt(?:e\w*)?(?:verbindung)?|direct|non-?stop|without (?:a |any )?chang\w+)\b"#)
        result.people = groups(#"\b(\d) (?:personen|people|persons|adults|erwachsene|leute)\b"#)?[1].flatMap { Int($0) } ?? 1
        if has(#"\b(?:cheapest|günstigste\w*|billigste\w*|lowest)\b"#) { result.rank = .cheapest }
        else if has(#"\b(?:fastest|quickest|schnellste\w*|best|beste\w*)\b"#) { result.rank = .fastest }
        else if has(#"\b(?:earliest|first|früheste[rnms]?|erste[rn]?)\b"#) { result.rank = .earliest }
        else if has(#"\b(?:latest|last|späteste[rnm]?|letzte[rn]?)\b"#) { result.rank = .latest }
        result.books = has(#"\b(?:book|buchen?|buch|reserve|reservieren?|take|nimm|kaufe?n?|buy)\b"#)
        return result
    }

    // MARK: In words

    static func clock(_ minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60 % 24, minutes % 60) }
    static func name(of day: Date, _ calendar: Calendar) -> String {
        day.formatted(Date.FormatStyle(locale: Locale(identifier: "en_GB"), calendar: calendar, timeZone: calendar.timeZone).weekday(.wide).day().month(.wide))
    }
    /// Each condition by itself, without the day.
    var parts: [String] {
        [by.map { "there by \(Self.clock($0))" }, from.map { "not before \(Self.clock($0))" }, until.map { "leaving by \(Self.clock($0))" },
         cents.map { "under \u{20AC}\($0 / 100)" + ($0 % 100 == 0 ? "" : String(format: ".%02d", $0 % 100)) }, isDirect ? "without a change" : nil,
         people > 1 ? "for \(people) people" : nil].compactMap { $0 }
    }

    /// What the answer cannot be held to. Nil when nothing was compared or everything was seen.
    func unchecked(in answer: String, on page: CoworkerObservation, _ calendar: Calendar) -> String? {
        guard isSearch, !answer.hasSuffix("?"), !CoworkerFacts.amounts(in: answer).isEmpty || answer.range(of: #"\d{1,2}:\d{2}"#, options: .regularExpression) != nil else { return nil }
        var open = parts
        if let cents, let price = CoworkerFacts.amounts(in: answer).min(), price <= cents { open.removeAll { $0.hasPrefix("under ") } }
        if let day, !Self.shows(day, page, calendar) { open.insert(Self.name(of: day, calendar), at: 0) }
        return open.isEmpty ? nil : "Please check yourself: " + open.joined(separator: ", ") + "."
    }
    private static func shows(_ day: Date, _ page: CoworkerObservation, _ calendar: Calendar) -> Bool {
        let parts = calendar.dateComponents([.year, .month, .day], from: day), text = page.visibleText + " " + page.elements.map(\.label).joined(separator: " ")
        guard let d = parts.day, let m = parts.month, let y = parts.year else { return false }
        if page.pageURL?.contains(String(format: "%04d-%02d-%02d", y, m, d)) == true || text.contains(String(format: "%04d-%02d-%02d", y, m, d)) { return true }
        return ["en_GB", "de_DE"].contains { place in
            let month = day.formatted(Date.FormatStyle(locale: Locale(identifier: place), calendar: calendar, timeZone: calendar.timeZone).month(.abbreviated)).prefix(3)
            return text.range(of: "(?<!\\d)\(d)\\.? \(month)|\(month)[a-zä]* \(d)(?!\\d)", options: [.regularExpression, .caseInsensitive]) != nil
        } || text.range(of: String(format: "(?<!\\d)0?%d\\.0?%d\\.", d, m), options: .regularExpression) != nil
    }
}

/// What Orbit knows about one kind of page. Everything else is the same for all of them.
/// Nil means: not mine, or nothing to add. Then the request goes its usual way.
nonisolated protocol OrbitSkill {
    static func next(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> CoworkerReply?
}
nonisolated enum OrbitSkills {
    static let all: [any OrbitSkill.Type] = [OrbitTrip.self]
    static func next(for request: String, on page: CoworkerObservation, now: Date, calendar: Calendar) -> CoworkerReply? {
        #if DEBUG
        if ProcessInfo.processInfo.environment["CLEMII_NO_SKILLS"] != nil { return nil }
        #endif
        for skill in all { if let reply = skill.next(for: request, on: page, now: now, calendar: calendar) { return reply } }
        return nil
    }
}
