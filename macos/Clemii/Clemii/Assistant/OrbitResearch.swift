import Foundation

/// A fact that decides where to look, and that neither the person nor the window gave: "somewhere warm".
///
/// Only that is looked up, before the first step, and only when the words ask for it. Everything else starts at once.
/// What leaves the Mac are the coordinates of well-known airports, never a word of the person or of a page.
nonisolated enum OrbitResearch {
    struct Source: Equatable, Sendable { let name: String, detail: String }
    struct Facts: Equatable, Sendable {
        /// For the model.
        var known: [String] = []
        /// What was taken for granted. It belongs in the answer.
        var assumed: [String] = []
        var sources: [Source] = []
        /// When finding out was all that was asked for.
        var answer: String?
    }
    struct Need: Equatable {
        var warmth: Int?, isGuess = false
        var days: [Date] = []
        /// "Right now" is not a day: then the temperature of this moment counts.
        var isNow = false
        var place: String?, km: Int?
        /// The question itself, not a step on the way.
        var isAll = false
        var title: String { "Finding out where it\u{2019}s warm" }
        var detail: String { "Checking the forecast" }
    }

    // MARK: What is missing

    static func need(for request: String, now: Date, calendar: Calendar) -> Need? {
        let text = " " + request.lowercased().replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression) + " "
        func groups(_ pattern: String) -> [String]? {
            guard let regex = try? NSRegularExpression(pattern: pattern), let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
            return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } ?? "" }
        }
        var need = Need()
        let open = #"(?:somewhere|anywhere|some place|a place|something|irgendwo(?:hin)?|irgendwas|etwas|einen ort|where(?: in \w+)?(?: is it| it is| it's| it’s)|wo(?:hin)?(?: in \w+)?(?: ist)? es)"#
        let degrees = #"(\d{1,2}) ?(?:°|grad|degrees?|celsius)"#
        if groups("\\b\(open)\\b.{0,30}?(?:\\b(?:warm|warmes|warmem|hot|heiß)\\b(?! (?:to|zum|clothes|jacket)\\b)|\(degrees))") != nil {
            let said = groups(degrees).flatMap { Int($0[1]) }
            need.warmth = said ?? 15
            need.isGuess = said == nil
            need.days = days(in: text, now: now, calendar: calendar)
            need.isNow = groups(#"\b(?:now|currently|at the moment|gerade|jetzt|momentan|aktuell|im moment)\b"#) != nil
            need.isAll = groups(#"\b(?:flight|flights|fly|flug|flüge|fliegen|hotel|train|zug|trip|reise|book|buch\w*|find|finde|such\w*|open|öffne)\b"#) == nil
        }
        if let found = groups(#"(\d{2,3}) ?(?:km|kilometers?|kilometer|kilometres?)\b"#), let km = Int(found[1]), km <= 400,
           let place = groups(#"\b(?:from|near|around|von|ab|bei|um|aus)\s+([a-zäöüß]{3,}(?:[ -](?:am main|(?!(?:und|and|oder|or|in|im|mit|with|to|nach|for|für)\b)[a-zäöüß]+))?)"#)?[1], groups(#"\b(?:flight|flights|fly|flug|flüge|fliegen|airport\w*|flughäfen|flughafen)\b"#) != nil {
            (need.place, need.km) = (place, km)
        }
        return need.warmth == nil && need.place == nil ? nil : need
    }
    private static func days(in text: String, now: Date, calendar: Calendar) -> [Date] {
        let today = calendar.startOfDay(for: now), said = OrbitConditions.read(text, now: now, calendar: calendar)
        func later(_ days: Int) -> Date? { calendar.date(byAdding: .day, value: days, to: today) }
        if let day = said.day { return [day] }
        if text.range(of: #"(?:tomorrow|morgen) (?:or|oder|and|und|/) (?:the )?(?:day after|übermorgen)"#, options: .regularExpression) != nil { return [later(1), later(2)].compactMap { $0 } }
        if text.range(of: #"weekend|wochenende"#, options: .regularExpression) != nil {
            let saturday = (7 - calendar.component(.weekday, from: today)) % 7
            return [later(saturday), later(saturday + 1)].compactMap { $0 }
        }
        // No day, or one these rules do not know: the next days stand for it, and that is said.
        return [later(1), later(2)].compactMap { $0 }
    }

    // MARK: Airports, on this Mac

    struct Airport: Decodable, Equatable, Sendable { let code: String, city: String, lat: Double, lon: Double, south: Bool }
    static let airports: [Airport] = Bundle.main.url(forResource: "Airports", withExtension: "json")
        .flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([Airport].self, from: $0) } ?? []
    private static let german = ["munchen": "munich", "koln": "cologne", "hannover": "hanover", "nurnberg": "nuremberg", "wien": "vienna", "genf": "geneva", "kopenhagen": "copenhagen", "mailand": "milan", "brussel": "brussels", "prag": "prague", "warschau": "warsaw"]

    /// Nearest first, with whole kilometres as the crow flies.
    static func airports(near place: String, within km: Int) -> [(airport: Airport, km: Int)] {
        let words = place.split(separator: " ").map(String.init)
        let home = [place, words.first ?? place].lazy.compactMap { name -> Airport? in
            let folded = CoworkerInstantCommand.folded(name), wanted = german[folded] ?? folded
            return airports.first { CoworkerInstantCommand.folded($0.city) == wanted }
        }.first
        guard let home else { return [] }
        return airports.map { ($0, Int(distance(home, $0).rounded())) }.filter { $0.1 <= km }.sorted { $0.1 < $1.1 }
    }
    private static func distance(_ a: Airport, _ b: Airport) -> Double {
        let r = Double.pi / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r
        let h = pow(sin(dLat / 2), 2) + cos(a.lat * r) * cos(b.lat * r) * pow(sin(dLon / 2), 2)
        return 12_742 * asin(min(1, sqrt(h)))
    }

    // MARK: Finding out

    static func find(_ need: Need, with forecast: any OrbitForecast, calendar: Calendar) async throws -> Facts {
        var facts = Facts()
        if let place = need.place, let km = need.km {
            let near = airports(near: place, within: km)
            if !near.isEmpty {
                facts.known.append("Airports within \(km) km of \(place.capitalized): " + near.map { "\($0.airport.city) (\($0.airport.code))" }.joined(separator: ", "))
                facts.sources.append(.init(name: "Airports within \(km) km of \(place.capitalized)", detail: "List inside clemii, nothing sent"))
            }
        }
        guard let warmth = need.warmth else { return facts }
        let places = airports.filter(\.south)
        if need.isNow, need.isAll {
            let now = try await forecast.now(for: places)
            guard now.count == places.count else { throw URLError(.cannotParseResponse) }
            let warm = zip(places, now).filter { $0.1 >= Double(warmth) }.sorted { $0.1 > $1.1 }
            facts.sources.append(.init(name: "Temperature right now", detail: "Open-Meteo.com, \(places.count) places in southern Europe"))
            facts.answer = warm.isEmpty ? "Right now it has \(warmth) \u{00B0}C in none of the \(places.count) places I checked in southern Europe."
                : "Right now: " + warm.prefix(5).map { "\($0.0.city) \(Int($0.1.rounded(.down))) \u{00B0}C" }.joined(separator: ", ") + (warm.count > 5 ? ", and \(warm.count - 5) more." : ".")
            return facts
        }
        let highs = try await forecast.highs(for: places, on: need.days, calendar: calendar)
        guard highs.count == places.count else { throw URLError(.cannotParseResponse) }
        // Warm on each of the days, whichever is taken in the end.
        let warm = zip(places, highs).compactMap { place, highs in highs.count == need.days.count ? highs.min().map { (place, $0) } : nil }
            .filter { $0.1 >= Double(warmth) }.sorted { $0.1 > $1.1 }
        let when = need.days.map { OrbitConditions.name(of: $0, calendar) }.joined(separator: " and ")
        let list = warm.prefix(12).map { "\($0.0.city) (\($0.0.code)) \(Int($0.1.rounded(.down))) \u{00B0}C" }.joined(separator: ", ")
        facts.known.append(warm.isEmpty ? "The forecast shows no place in southern Europe with at least \(warmth) \u{00B0}C on \(when)." : "At least \(warmth) \u{00B0}C on \(when), by forecast: \(list)")
        facts.sources.append(.init(name: "Forecast for \(when)", detail: "Open-Meteo.com, \(places.count) places in southern Europe"))
        if need.isGuess { facts.assumed.append("I took warm as at least \(warmth) \u{00B0}C.") }
        if need.isAll {
            facts.answer = warm.isEmpty ? "In none of the \(places.count) places I checked in southern Europe on \(when)."
                : warm.prefix(5).map { "\($0.0.city) \(Int($0.1.rounded(.down))) \u{00B0}C" }.joined(separator: ", ") + (warm.count > 5 ? ", and \(warm.count - 5) more" : "") + ". That\u{2019}s the forecast for \(when)."
        }
        return facts
    }
}

/// Where the weather comes from. One small seam, so that the service can be changed.
nonisolated protocol OrbitForecast: Sendable {
    /// The highest temperature for each place and day.
    func highs(for places: [OrbitResearch.Airport], on days: [Date], calendar: Calendar) async throws -> [[Double]]
    /// The temperature at this moment. Never kept.
    func now(for places: [OrbitResearch.Airport]) async throws -> [Double]
}

/// Free without a key for non-commercial use, data under CC BY 4.0: it is named wherever it is shown.
actor OpenMeteo: OrbitForecast {
    static let shared = OpenMeteo()
    private var last: (key: String, at: Date, highs: [[Double]])?
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 4
        configuration.timeoutIntervalForResource = 6
        configuration.httpAdditionalHeaders = ["User-Agent": "weather-client"]
        return URLSession(configuration: configuration)
    }()

    func highs(for places: [OrbitResearch.Airport], on days: [Date], calendar: Calendar) async throws -> [[Double]] {
        guard let first = days.min(), let end = days.max(), !places.isEmpty else { return [] }
        let style = Date.ISO8601FormatStyle(timeZone: calendar.timeZone).year().month().day()
        let key = "\(places.count) \(first.formatted(style)) \(end.formatted(style))"
        if let last, last.key == key, Date().timeIntervalSince(last.at) < 1_800 { return last.highs }
        var address = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        address.queryItems = [.init(name: "latitude", value: places.map { "\($0.lat)" }.joined(separator: ",")), .init(name: "longitude", value: places.map { "\($0.lon)" }.joined(separator: ",")),
                              .init(name: "daily", value: "temperature_2m_max"), .init(name: "timezone", value: "auto"),
                              .init(name: "start_date", value: first.formatted(style)), .init(name: "end_date", value: end.formatted(style))]
        let highs = try Self.read(try await load(address.url!), days: days.map { $0.formatted(style) })
        last = (key, Date(), highs)
        return highs
    }
    func now(for places: [OrbitResearch.Airport]) async throws -> [Double] {
        guard !places.isEmpty else { return [] }
        var address = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        address.queryItems = [.init(name: "latitude", value: places.map { "\($0.lat)" }.joined(separator: ",")), .init(name: "longitude", value: places.map { "\($0.lon)" }.joined(separator: ",")),
                              .init(name: "current", value: "temperature_2m")]
        return try Self.readNow(try await load(address.url!))
    }
    static func readNow(_ data: Data) throws -> [Double] {
        struct Place: Decodable { struct Now: Decodable { let temperature_2m: Double }; let current: Now }
        return try JSONDecoder().decode([Place].self, from: data).map(\.current.temperature_2m)
    }
    private func load(_ url: URL) async throws -> Data {
        // Now and then one connection hangs, and the next one answers at once.
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(from: url) }
        catch let error as URLError where error.code != .cancelled { (data, response) = try await session.data(from: url) }
        guard (response as? HTTPURLResponse)?.statusCode == 200, data.count < 1_000_000 else { throw URLError(.badServerResponse) }
        return data
    }
    static func read(_ data: Data, days: [String]) throws -> [[Double]] {
        struct Place: Decodable { struct Daily: Decodable { let time: [String], temperature_2m_max: [Double?] }; let daily: Daily }
        return try JSONDecoder().decode([Place].self, from: data).map { place in
            let highs = Dictionary(zip(place.daily.time, place.daily.temperature_2m_max), uniquingKeysWith: { first, _ in first })
            return days.compactMap { highs[$0] ?? nil }
        }
    }
}
