import ApplicationServices
import Foundation

/// A day or a time made of small number fields, the way browsers and many pages build it: day, month and year side by side.
/// To Orbit it is one control. What was typed is read back, and only what stands there then counts.
nonisolated enum CoworkerDateField {
    static let date = "AXClemiiDate", time = "AXClemiiTime"
    static let roles: Set = [date, time]
    enum Part: Int, CaseIterable { case year, month, day, hour, minute }

    /// "Day" in Safari, "Day Arrival" in Chrome, where the name of the whole field follows.
    static func part(_ label: String) -> Part? {
        label.split(whereSeparator: \.isWhitespace).first.flatMap { named(CoworkerInstantCommand.folded(String($0))) }
    }
    private static func named(_ word: String) -> Part? {
        switch word {
        case "year", "years", "jahr", "yyyy", "jjjj": .year
        case "month", "months", "monat", "mm": .month
        case "day", "days", "tag", "dd", "tt": .day
        case "hour", "hours", "stunde", "stunden", "hh": .hour
        case "minute", "minutes", "minuten": .minute
        default: nil
        }
    }

    // MARK: Written and read

    /// "2027-01-05", "5.1.2027", "08:30"
    static func numbers(_ text: String, role: String) -> [Int]? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if role == time {
            guard let found = text.firstMatch(of: /(?:^|[^\d:])(\d{1,2}):(\d{2})(?!\d)/), let hour = Int(found.1), let minute = Int(found.2), hour < 24, minute < 60 else { return nil }
            return [hour, minute]
        }
        var day: [Int]?
        if let found = text.firstMatch(of: /(\d{4})-(\d{1,2})-(\d{1,2})/) { day = [found.1, found.2, found.3].compactMap { Int($0) } }
        else if let found = text.firstMatch(of: /(\d{1,2})\. ?(\d{1,2})\. ?(\d{4})/) { day = [found.3, found.2, found.1].compactMap { Int($0) } }
        return day.flatMap { isDay($0) ? $0 : nil }
    }
    /// "January 3" without a year is the next one. A model often writes the year it learned most about.
    static func coming(_ content: String, role: String, field: String, said request: String, now: Date) -> String {
        guard role == date, let wanted = numbers(content, role: role), !request.contains(String(wanted[0])),
              field.range(of: #"birth|born|geburt|geboren"#, options: [.regularExpression, .caseInsensitive]) == nil else { return content }
        let today = calendar.dateComponents([.year, .month, .day], from: now), first = [today.year ?? 0, today.month ?? 0, today.day ?? 0]
        guard wanted.lexicographicallyPrecedes(first) else { return content }
        // 29 February waits for the next leap year.
        for year in first[0]...(first[0] + 8) { let day = [year, wanted[1], wanted[2]]; if isDay(day), !day.lexicographicallyPrecedes(first) { return text(day) } }
        return content
    }
    static func text(_ numbers: [Int]) -> String {
        numbers.count == 3 ? String(format: "%04d-%02d-%02d", numbers[0], numbers[1], numbers[2]) : String(format: "%02d:%02d", numbers[0], numbers[1])
    }
    private static let calendar = Calendar(identifier: .gregorian)
    private static func dated(_ day: [Int]) -> Date? { calendar.date(from: .init(year: day[0], month: day[1], day: day[2], hour: 12)) }
    private static func isDay(_ day: [Int]) -> Bool {
        guard day.count == 3, let date = dated(day) else { return false }
        let real = calendar.dateComponents([.year, .month, .day], from: date)
        return [real.year, real.month, real.day] == day.map { Optional($0) }
    }

    /// Which number goes one up or down next, or nil when it is right. Some fields carry over from 31 December to 1 January,
    /// others only turn their own number. Going the straight way, number by number, works for both.
    static func next(from now: [Int], to wanted: [Int], carries: Bool) -> (index: Int, isUp: Bool)? {
        guard now != wanted, now.count == wanted.count else { return nil }
        if carries, now.count == 3, let a = dated(now), let b = dated(wanted), let days = calendar.dateComponents([.day], from: a, to: b).day, abs(days) <= 31 { return (2, days > 0) }
        guard let index = now.indices.first(where: { now[$0] != wanted[$0] }) else { return nil }
        return (index, now[index] < wanted[index])
    }

    // MARK: On the page

    struct Group { let node: AXUIElement, role: String, label: String, value: String }

    static func parts(of node: AXUIElement, role: String) -> [AXUIElement]? {
        let children = (CoworkerAX.attribute(kAXChildrenAttribute, node) as? [AXUIElement] ?? []).prefix(60).filter { CoworkerAX.string(kAXRoleAttribute, $0) == kAXIncrementorRole }
        let wanted: [Part] = role == date ? [.year, .month, .day] : [.hour, .minute]
        let found = wanted.compactMap { part in children.first { self.part(CoworkerAX.label($0)) == part } }
        return found.count == wanted.count ? found : nil
    }
    /// The whole field that one of its numbers belongs to.
    static func group(around number: AXUIElement) -> Group? {
        guard let part = part(CoworkerAX.label(number)), let node = CoworkerAX.element(kAXParentAttribute, number) else { return nil }
        return group(node, role: [.hour, .minute].contains(part) ? time : date)
    }
    static func group(_ node: AXUIElement, role: String) -> Group? {
        guard let parts = parts(of: node, role: role) else { return nil }
        var name = "", above: AXUIElement? = node
        for _ in 0..<5 {
            guard name.isEmpty, let one = above, CoworkerAX.string(kAXRoleAttribute, one) != "AXWebArea" else { break }
            name = CoworkerAX.string(kAXTitleAttribute, one) ?? ""
            above = CoworkerAX.element(kAXParentAttribute, one)
        }
        let kind = role == date ? "date" : "time"
        name = name.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return .init(node: node, role: role, label: name.lowercased().contains(kind) ? name : name.isEmpty ? kind.capitalized : "\(name) \(kind)", value: read(node, parts, role: role).map(text) ?? "")
    }
    /// What the numbers show. Nil while one of them is empty.
    static func read(_ node: AXUIElement, _ parts: [AXUIElement], role: String) -> [Int]? {
        let shown = parts.compactMap(number)
        guard shown.count == parts.count else { return nil }
        return role == time || isDay(shown) ? shown : nil
    }
    /// A page's own field often reports 0 as its value. Then the text that stands in it counts.
    private static func number(_ part: AXUIElement) -> Int? {
        if let value = (CoworkerAX.attribute(kAXValueAttribute, part) as? NSNumber)?.intValue, value > 0 { return value }
        var range: CFTypeRef?, text: CFTypeRef?
        guard AXUIElementCopyParameterizedAttributeValue(part, "AXTextMarkerRangeForUIElement" as CFString, part, &range) == .success, let range,
              AXUIElementCopyParameterizedAttributeValue(part, "AXStringForTextMarkerRange" as CFString, range, &text) == .success else { return nil }
        return (text as? String).flatMap { Int($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }

    private static func isBrowsers(_ node: AXUIElement) -> Bool {
        var above: AXUIElement? = node
        for _ in 0..<4 {
            guard let one = above else { return false }
            if ["AXDateTimeArea", "AXTimeField", "AXDateField"].contains(CoworkerAX.string(kAXRoleAttribute, one) ?? "") { return true }
            above = CoworkerAX.element(kAXParentAttribute, one)
        }
        return false
    }

    /// Nil when it ended somewhere else. Then nothing is claimed.
    /// `type` puts the keyboard into one number and types it there. Going up and down is for fields that take no typing.
    @MainActor static func set(_ node: AXUIElement, role: String, to content: String, type: (AXUIElement, String) async throws -> Void) async throws -> String? {
        guard let wanted = numbers(content, role: role), let parts = parts(of: node, role: role) else { return nil }
        // The day comes first: some fields go on to the next number by themselves.
        for index in role == date ? [2, 1, 0] : [0, 1] {
            try Task.checkCancellation()
            try await type(parts[index], String(format: "%02d", wanted[index]))
        }
        let start = ContinuousClock.now
        while start.duration(to: .now) < .milliseconds(900) {
            if read(node, parts, role: role) == wanted { return text(wanted) }
            try await Task.sleep(for: .milliseconds(60))
        }
        return try await turn(node, parts, role: role, to: wanted)
    }
    private static func turn(_ node: AXUIElement, _ parts: [AXUIElement], role: String, to wanted: [Int]) async throws -> String? {
        var now = read(node, parts, role: role)
        if now == nil {
            // Empty: the first step up fills a number in, whichever it is.
            for part in parts { AXUIElementPerformAction(part, kAXIncrementAction as CFString) }
            try await Task.sleep(for: .milliseconds(150))
            now = read(node, parts, role: role)
        }
        // Whether it carries over shows at the first step that crosses a month.
        var carries = true
        // An empty field of the browser shows today or now in grey and still is empty. Only a number that was moved counts.
        var untouched = isBrowsers(node) ? Set(parts.indices) : []
        for _ in 0..<140 {
            try Task.checkCancellation()
            guard let current = now else { return nil }
            let step: (index: Int, isUp: Bool)
            if let index = untouched.min() { step = (index, true) }
            else if let ahead = next(from: current, to: wanted, carries: carries) { step = ahead }
            else { return text(current) }
            untouched.remove(step.index)
            AXUIElementPerformAction(parts[step.index], (step.isUp ? kAXIncrementAction : kAXDecrementAction) as CFString)
            var after = current
            // Some pages fade from one day to the next and show none in between.
            let start = ContinuousClock.now
            while after == current, start.duration(to: .now) < .milliseconds(1_500) {
                try await Task.sleep(for: .milliseconds(12))
                after = read(node, parts, role: role) ?? current
            }
            // It takes no notice, or this day cannot be chosen.
            guard after != current else { return nil }
            if carries, step.index == 2, let a = dated(current), let b = dated(after), abs(calendar.dateComponents([.day], from: a, to: b).day ?? 0) != 1 { carries = false }
            now = after
        }
        return nil
    }
}
