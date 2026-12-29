import AppKit
import UniformTypeIdentifiers

/// A transcript from somewhere else as a meeting: Teams, Zoom, Meet, subtitles, a text file or one
/// of clemii's own. Names and times are taken where the file has them and never made up.
public enum TranscriptImport {
    public enum Failure: LocalizedError, Equatable {
        case unreadable, empty, tooLarge
        public var errorDescription: String? {
            switch self {
            case .unreadable: "clemii cannot read this file."
            case .empty: "There is no text in this file."
            case .tooLarge: "This file is too large for a transcript."
            }
        }
    }

    public static let endings = ["txt", "md", "vtt", "srt", "docx", "rtf", "json"]
    public static var types: [UTType] { endings.compactMap { UTType(filenameExtension: $0) } }
    public static func reads(_ file: URL) -> Bool { endings.contains(file.pathExtension.lowercased()) }

    /// The transcripts and recordings somebody drags in.
    @MainActor public static func files(_ drag: NSDraggingInfo) -> [URL] {
        ((drag.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []).filter { reads($0) || SoundImport.reads($0) }
    }

    public static func read(_ file: URL) throws -> MeetingDocument {
        let values = try? file.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        guard (values?.fileSize ?? 0) <= 10_000_000 else { throw Failure.tooLarge }
        guard let data = try? Data(contentsOf: file) else { throw Failure.unreadable }
        let title = file.deletingPathExtension().lastPathComponent.replacing(/[_]+/, with: " "), date = values?.contentModificationDate ?? .now
        switch file.pathExtension.lowercased() {
        case "json":
            guard var document = try? JSONDecoder().decode(MeetingDocument.self, from: data) else { throw Failure.unreadable }
            // A copy of its own: the same file twice, or one from this Mac, changes nothing that is there.
            document.id = UUID().uuidString.lowercased()
            return document
        case "docx", "rtf":
            let kind: NSAttributedString.DocumentType = file.pathExtension.lowercased() == "rtf" ? .rtf : .officeOpenXML
            guard let text = try? NSAttributedString(data: data, options: [.documentType: kind], documentAttributes: nil) else { throw Failure.unreadable }
            return try parse(text.string, title: title, date: date)
        default:
            var text: NSString?
            if let plain = String(data: data, encoding: .utf8) { return try parse(plain, title: title, date: date) }
            guard NSString.stringEncoding(for: data, encodingOptions: nil, convertedString: &text, usedLossyConversion: nil) != 0, let text else { throw Failure.unreadable }
            return try parse(text as String, title: title, date: date)
        }
    }

    /// A short meeting to try things out with, in the language of the Mac.
    public static var example: MeetingDocument {
        let german = Locale.preferredLanguages.first?.hasPrefix("de") == true
        return try! parse(german ? germanExample : englishExample, title: german ? "Neues Café" : "New café", date: .now)
    }

    // MARK: Reading text

    struct Line: Equatable {
        var person: String?
        var start: Double?
        var end: Double?
        var text: String
    }

    static func parse(_ text: String, title: String, date: Date) throws -> MeetingDocument {
        let text = text.replacing("\r\n", with: "\n").replacing(/[\r\u{2028}\u{2029}\u{000B}]/, with: "\n").replacing(/[\u{FEFF}\u{200B}\u{FFFC}]/, with: "").replacing("\u{00A0}", with: " ")
        var title = title
        var lines = text.contains(cue) ? cues(text) : speech(text, title: &title)
        lines = lines.compactMap { line in
            var line = line
            line.text = line.text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            return line.text.isEmpty ? nil : line
        }
        guard !lines.isEmpty else { throw Failure.empty }
        return document(joined(lines), title: title, date: date)
    }

    private nonisolated(unsafe) static let time = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/
    private nonisolated(unsafe) static let cue = /(?m)^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/

    static func seconds(_ text: some StringProtocol) -> Double? {
        guard let found = String(text).wholeMatch(of: time) else { return nil }
        return (found.1.flatMap { Double($0) } ?? 0) * 3600 + (Double(found.2) ?? 0) * 60 + (Double(found.3) ?? 0) + (found.4.flatMap { Double("0.\($0)") } ?? 0)
    }

    /// WebVTT and SRT.
    private static func cues(_ text: String) -> [Line] {
        var out: [Line] = [], open: Line?
        func close() { if let open { out.append(open) }; open = nil }
        for raw in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.contains("-->") {
                close()
                let ends = line.components(separatedBy: "-->"), to = ends[1].split(separator: " ").first ?? ""
                open = Line(start: seconds(ends[0].trimmingCharacters(in: .whitespaces)), end: seconds(to), text: "")
            } else if line.isEmpty { close() } else if open != nil {
                var said = line
                if let voice = said.firstMatch(of: /<v(?:\.[^\s>]*)?\s+([^>]+)>/) {
                    let name = String(voice.1).trimmingCharacters(in: .whitespaces)
                    if open!.person != nil, open!.person != name { let same = open!; close(); open = Line(start: same.start, end: same.end, text: "") }
                    open!.person = name
                }
                said = said.replacing(/<[^>]*>/, with: "")
                for (code, sign) in [("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&amp;", "&")] { said = said.replacing(code, with: sign) }
                open!.text += " " + said
            }
        }
        close()
        // Zoom writes the name into the text of the cue.
        let names = known(out.map(\.text))
        return out.map { line in
            guard line.person == nil, let (name, rest) = named(line.text.trimmingCharacters(in: .whitespaces)), names.contains(name) else { return line }
            var line = line
            (line.person, line.text) = (name, rest)
            return line
        }
    }

    /// Everything people write down by line: "Jana: ...", "[00:12] Jana: ...", or name and time above the text.
    private static func speech(_ text: String, title: inout String) -> [Line] {
        var raw = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        if let first = raw.first, let heading = first.wholeMatch(of: /#\s+(.+)/) {
            title = String(heading.1)
            raw.removeFirst()
        }
        // clemii's own Markdown has the notes first, then a line, then what was said.
        if let line = raw.firstIndex(of: "---"), raw[(line + 1)...].contains(where: { heading($0) != nil || timed($0).start != nil }) { raw = Array(raw[(line + 1)...]) }
        let names = known(raw.map { timed($0).rest })
        var out: [Line] = []
        for line in raw where line != "---" && line != "WEBVTT" {
            if let (name, start) = heading(line) { out.append(Line(person: name, start: start, text: "")); continue }
            let (start, rest) = timed(line)
            if let (name, said) = named(rest), names.contains(name) { out.append(Line(person: name, start: start, text: said)) }
            else if start != nil { out.append(Line(person: out.last?.person, start: start, text: rest)) }
            else if let last = out.last, last.person != nil || last.text.isEmpty { out[out.count - 1].text += (last.text.isEmpty ? "" : "\n") + rest }
            else { out.append(Line(text: rest)) }
        }
        return out
    }

    /// A line with nothing but who and when: "Jana Weber   0:03", "**Jana** 00:12", "[Jana] 14:03:22".
    private static func heading(_ line: String) -> (String?, Double)? {
        let plain = line.replacing(/[*_\[\]()]/, with: " ").trimmingCharacters(in: .whitespaces)
        if let start = seconds(plain) { return (nil, start) }
        for found in [plain.wholeMatch(of: /(.+?)[\s,|-]+((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/).map { ($0.1, $0.2) }, plain.wholeMatch(of: /((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\s,|-]+(.+)/).map { ($0.2, $0.1) }] {
            // "We meet at 10:30" is something said.
            guard let (name, when) = found, let start = seconds(when), isName(String(name), strict: true) else { continue }
            return (String(name).trimmingCharacters(in: CharacterSet(charactersIn: " :")), start)
        }
        return nil
    }

    /// A time at the beginning, with or without brackets.
    private static func timed(_ line: String) -> (start: Double?, rest: String) {
        guard let found = line.prefixMatch(of: /[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?[\s:-]+/), let start = seconds(found.1) else { return (nil, line) }
        return (start, String(line[found.range.upperBound...]))
    }

    private static func named(_ line: String) -> (String, String)? {
        guard let found = line.wholeMatch(of: /[*_]*([^:]{1,48}?)[*_]*(?:\s*[\[(](?:\d{1,2}:)?\d{1,2}:\d{2}[\])])?\s*:[*_]*\s+(.+)/), isName(String(found.1), strict: false) else { return nil }
        return (String(found.1).trimmingCharacters(in: .whitespaces), String(found.2))
    }

    private static func isName(_ text: String, strict: Bool) -> Bool {
        let words = text.split(separator: " ")
        guard (1...5).contains(words.count), text.count <= 48, text.contains(where: \.isLetter), !text.contains(where: { ".!?;".contains($0) }) || text.contains("Dr.") else { return false }
        return words.allSatisfy { word in
            guard let first = word.first else { return false }
            return first.isUppercase || first.isNumber || "(@".contains(first) || !strict && word.count <= 3 || ["von", "van", "de", "der", "den", "da", "di", "zu", "al"].contains(word.lowercased())
        }
    }

    /// "Note: bring the list" is no person. One name alone counts only if nearly every line has one.
    private static func known(_ lines: [String]) -> Set<String> {
        let found = lines.compactMap { named($0)?.0 }, often = Dictionary(grouping: found) { $0 }.mapValues(\.count)
        let all = Double(found.count) >= 0.6 * Double(lines.count { !$0.allSatisfy(\.isWhitespace) })
        return Set(often.filter { all || $0.value > 1 }.keys)
    }

    // MARK: Making the meeting

    /// Subtitles cut sentences into pieces; what one person says in a row belongs together.
    private static func joined(_ lines: [Line]) -> [Line] {
        var out: [Line] = []
        for line in lines {
            if let last = out.last, last.person == line.person, let end = last.end, let start = line.start, line.end != nil, start - end < 1.5, last.text.count < 280 || !".!?…".contains(last.text.last ?? " ") {
                out[out.count - 1].text += " " + line.text
                out[out.count - 1].end = line.end
            } else { out.append(line) }
        }
        return out.flatMap(short)
    }

    /// A wall of text becomes paragraphs of a few sentences.
    private static func short(_ line: Line) -> [Line] {
        guard line.text.count > 900 else { return [line] }
        var parts: [String] = [""]
        for word in line.text.split(separator: " ") {
            let length = parts[parts.count - 1].count, ended = parts[parts.count - 1].last.map { ".!?…".contains($0) } ?? false
            if length > 500 && ended || length > 1_200 { parts.append(String(word)) } else { parts[parts.count - 1] += (length == 0 ? "" : " ") + word }
        }
        let whole = Double(parts.reduce(0) { $0 + $1.count })
        var at = line.start
        return parts.map { part in
            var piece = Line(person: line.person, start: at, text: part)
            // Only a part of a known stretch can be placed in it.
            if let start = line.start, let end = line.end { let until = (at ?? start) + (end - start) * Double(part.count) / whole; piece.end = until; at = until }
            return piece
        }
    }

    private static func document(_ lines: [Line], title: String, date: Date) -> MeetingDocument {
        // Times count only if the transcript goes along with them from beginning to end.
        let starts = lines.compactMap(\.start), hasTimes = lines.first?.start != nil && zip(starts, starts.dropFirst()).allSatisfy { $0 <= $1 } && starts.last ?? 0 > 0
        // A clock on the wall counts from the first word.
        let zero = (starts.first ?? 0) >= 3600 ? starts.first! : 0
        var keys: [String: String] = [:], people: [String: String] = [:], last = 0.0
        let blocks = lines.enumerated().map { index, line -> MeetingDocument.Block in
            if let name = line.person, keys[name] == nil { keys[name] = "p\(keys.count + 1)"; people[keys[name]!] = name }
            let texts = line.text.split(separator: " ").map(String.init)
            guard hasTimes else { return .turn(.init(person: line.person.flatMap { keys[$0] }, words: texts.map { .init(text: $0, start: 0, end: 0) })) }
            let start = line.start.map { $0 - zero } ?? last, next = lines[(index + 1)...].first { $0.start != nil }?.start.map { $0 - zero }
            // Nobody speaks slower than this; what is left until the next one is a pause.
            let end = max(start, min(line.end.map { $0 - zero } ?? .infinity, next ?? .infinity, start + Double(texts.count) * 0.6))
            let step = (end - start) / Double(texts.count)
            last = end
            return .turn(.init(person: line.person.flatMap { keys[$0] }, words: texts.enumerated().map { .init(text: $1, start: start + Double($0) * step, end: start + Double($0 + 1) * step) }))
        }
        return MeetingDocument(title: title.trimmingCharacters(in: .whitespaces), created: date.formatted(.iso8601), seconds: hasTimes ? max(1, last) : 0, people: people, blocks: blocks)
    }

    // MARK: The example

    private static let englishExample = """
        [00:02] Jana: Good morning. Today I would like to settle when we open the café.
        [00:08] Emre: The kitchen is finished, but the coffee machine only arrives on the 12th.
        [00:15] Jana: Then the 10th is too early. What about Saturday the 18th?
        [00:21] Sofia: The 18th works for me. That gives us almost a week to practise.
        [00:27] Emre: Fine with me too. Then we open on Saturday the 18th.
        [00:33] Jana: Great, that is settled. What is still missing?
        [00:38] Sofia: The menu. I will write it by Wednesday and send it to both of you.
        [00:46] Emre: And the sign for the door. The printer needs four days, so I will order it tomorrow.
        [00:55] Jana: What does a coffee cost now? Last time we said three euros.
        [01:01] Sofia: With the new beans three euros is not enough. I suggest three fifty.
        [01:08] Emre: Agreed, three fifty.
        [01:11] Jana: Good, three fifty it is. I will tell the newspaper about the opening on Monday.
        [01:19] Sofia: Do we want live music on the first day?
        [01:23] Jana: I like the idea, but we do not know what it costs. Let us talk about it next week.
        [01:31] Emre: Then we have everything. Thank you.
        """
    private static let germanExample = """
        [00:02] Jana: Guten Morgen. Heute möchte ich festlegen, wann wir das Café eröffnen.
        [00:08] Emre: Die Küche ist fertig, aber die Kaffeemaschine kommt erst am 12.
        [00:15] Jana: Dann ist der 10. zu früh. Was ist mit Samstag, dem 18.?
        [00:21] Sofia: Der 18. passt mir gut. Dann haben wir fast eine Woche zum Üben.
        [00:27] Emre: Für mich auch. Dann eröffnen wir am Samstag, dem 18.
        [00:33] Jana: Super, das steht. Was fehlt noch?
        [00:38] Sofia: Die Speisekarte. Ich schreibe sie bis Mittwoch und schicke sie euch beiden.
        [00:46] Emre: Und das Schild für die Tür. Die Druckerei braucht vier Tage, ich bestelle es also morgen.
        [00:55] Jana: Was kostet jetzt ein Kaffee? Letztes Mal haben wir drei Euro gesagt.
        [01:01] Sofia: Mit den neuen Bohnen reichen drei Euro nicht. Ich schlage drei fünfzig vor.
        [01:08] Emre: Einverstanden, drei fünfzig.
        [01:11] Jana: Gut, dann drei fünfzig. Ich sage am Montag der Zeitung wegen der Eröffnung Bescheid.
        [01:19] Sofia: Wollen wir am ersten Tag Live-Musik?
        [01:23] Jana: Die Idee gefällt mir, aber wir wissen nicht, was das kostet. Lasst uns nächste Woche darüber reden.
        [01:31] Emre: Dann haben wir alles. Danke euch.
        """
}
