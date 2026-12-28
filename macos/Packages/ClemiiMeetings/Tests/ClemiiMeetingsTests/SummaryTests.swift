import Foundation
import Testing
@testable import ClemiiMeetings

@Suite("The summary") struct SummaryTests {
    private func talk(_ count: Int, _ line: String = "Wir müssen die neue Seite bis Freitag fertig machen und dann alle anrufen.") -> MeetingDocument {
        MeetingDocument(title: "Zoom meeting", created: "", seconds: 100, people: ["me": "Me", "1": "Speaker 1"], blocks: (0..<count).map { .turn(.init(id: "t\($0)", person: $0 % 2 == 0 ? "me" : "1", words: say(line, from: Double($0) * 10))) })
    }
    private static func answer(topics: [(Int, String)] = [], summary: String = "Kurz.") -> String {
        String(decoding: try! JSONEncoder().encode(MeetingSummary(title: " Neue Seite ", summary: summary, topics: topics.map { .init(line: $0.0, text: $0.1) })), as: UTF8.self)
    }
    private static func promises(_ todos: [(Int, String, String)], words: String = "neue Seite bis Freitag fertig machen") -> String {
        String(decoding: try! JSONEncoder().encode(MeetingSummary.Promises(todos: todos.map { .init(line: $0.0, words: words, person: $0.1, task: $0.2) }, decisions: [.init(line: 0, words: words, text: "Die Seite kommt am Freitag."), .init(line: 0, words: "das hat keiner gesagt", text: "Erfunden")])), as: UTF8.self)
    }

    @Test("Becomes notes that lead back to the moment; what points nowhere is left out") func notes() async throws {
        let (notes, title) = try await MeetingSummary.write(talk(6)) { instructions, text, schema in
            #expect(instructions.contains("German") && text.hasPrefix("[0] Me: Wir") && text.contains("[5] Speaker 1:"))
            #expect((try? JSONSerialization.jsonObject(with: Data(schema.utf8))) != nil)
            if schema.contains("todos") { return Self.promises([(1, "Speaker 1", "Alle anrufen"), (2, "Batman", "Seite bauen"), (99, "Me", "Erfunden"), (3, "Speaker 1", "alle anrufen.")]) }
            return Self.answer(topics: [(4, "Freitag ist fertig."), (99, "Erfunden.")])
        }
        #expect(title == "Neue Seite")
        #expect(notes.map(\.text) == ["Kurz.", "Aufgaben", "Seite bauen", "Speaker 1: Alle anrufen", "Entscheidungen", "Die Seite kommt am Freitag.", "Besprochen", "Freitag ist fertig."])
        #expect(notes.map(\.start) == [nil, nil, 20, 30, nil, 0, nil, 40])
    }

    @Test("A long meeting is read in parts, and no task of a part gets lost") func parts() async throws {
        let long = talk(700), parts = MeetingSummary.parts(long)
        #expect(parts.count > 2 && parts.first?.lowerBound == 0 && parts.last?.upperBound == 700)
        #expect(zip(parts, parts.dropFirst()).allSatisfy { $0.upperBound == $1.lowerBound })
        #expect(parts.allSatisfy { MeetingSummary.text(long, $0).count < MeetingSummary.partLength * 13 / 10 })
        let (notes, _) = try await MeetingSummary.write(long) { instructions, text, schema in
            if instructions.contains("already summed up") { return Self.answer(summary: "Das Ganze.") }
            guard schema.contains("todos") else { return Self.answer() }
            let line = Int(text.dropFirst().prefix { $0 != "]" })!
            return Self.promises([(line, "Me", "Aufgabe nummer\(line) erledigen")])
        }
        #expect(notes.first?.text == "Das Ganze.")
        #expect(notes.filter { $0.kind == .todo(done: false) }.count == MeetingSummary.parts(long, length: MeetingSummary.dutyLength).count)
    }

    @Test("A promise nobody made is left out, and a number off by a line is put right") func words() {
        let turns = [("me", "Wer ruft den Fotografen an?"), ("1", "Das mache ich, ich buche ihn für Dienstag."), ("me", "Danke."), ("1", "Kannst du mir die Texte schicken?")].enumerated().map { MeetingDocument.Turn(id: "t\($0.offset)", person: $0.element.0, words: say($0.element.1, from: Double($0.offset) * 10)) }
        func duty(_ line: Int, _ words: String) -> MeetingSummary.Duty? { MeetingSummary.Promises.Found(line: line, words: words, person: "Speaker 1", task: "Fotografen buchen").duty(turns, 0..<4, ["Me", "Speaker 1"], ["me": "Me", "1": "Speaker 1"]) }
        #expect(duty(2, "ich buche ihn für Dienstag")?.line == 1)
        #expect(duty(1, "ich buche ihn")?.person == "Speaker 1" && duty(3, "Kannst du mir die Texte schicken?")?.person == "")
        #expect(duty(1, "Ich schreibe morgen die Texte") == nil && duty(1, "") == nil)
    }

    @Test("One way to write, no names in the prose, and nothing twice on one page") func tidy() async throws {
        let (notes, _) = try await MeetingSummary.write(talk(6)) { _, _, schema in
            schema.contains("todos") ? Self.promises([(1, "Speaker 1", "schicken der Bilder, date: morgen.")])
                : Self.answer(topics: [(1, "Speaker 1 braucht das Budget."), (2, "bilder werden morgen geschickt, schicken"), (3, "der Vertrag ist offen")], summary: "alles läuft")
        }
        #expect(notes.map(\.text) == ["Alles läuft.", "Aufgaben", "Speaker 1: Schicken der Bilder morgen", "Entscheidungen", "Die Seite kommt am Freitag.", "Besprochen", "Der Vertrag ist offen."])
        let own = MeetingDocument.Note(kind: .text, text: "Meins")
        #expect(MeetingSummary.renew([own] + notes, with: notes) == [own] + notes)
    }

    @Test("A summary from before they were marked is replaced too, the person's own highlight is not") func older() {
        typealias Note = MeetingDocument.Note
        let mine = [Note(kind: .summary, text: "Mein Highlight"), Note(kind: .text, text: "Meins")]
        let old = [Note(kind: .summary, text: "Alt."), Note(kind: .heading, text: "Aufgaben"), Note(kind: .todo(done: true), text: "Alt"), Note(kind: .heading, text: "Besprochen"), Note(kind: .bullet, text: "Alt")]
        let own = [Note(kind: .heading, text: "Meine Liste"), Note(kind: .bullet, text: "Bleibt")]
        #expect(MeetingSummary.written(mine + old + own) == Set(old.map(\.id)))
        #expect(MeetingSummary.renew(mine + old + own, with: []) == mine + own)
    }

    @Test("An answer that is none is an error, not an empty page") func unusable() async {
        await #expect(throws: MeetingSummary.Failure.self) { try await MeetingSummary.write(talk(6)) { _, _, _ in "Sorry" } }
        await #expect(throws: MeetingSummary.Failure.self) { try await MeetingSummary.write(talk(6)) { _, _, _ in Self.answer(summary: " ") } }
        #expect(!MeetingSummary.isWorthwhile(talk(2)) && MeetingSummary.isWorthwhile(talk(6)))
    }
}
