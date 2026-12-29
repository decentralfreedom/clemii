import ClemiiMeetings
import Foundation
import Testing

/// The cases the website's version passes too (`webapp/packages/transcript/fixtures`).
private struct Cases: Decodable {
    struct Retime: Decodable { let name: String, before: [MeetingDocument.Word], text: String, after: [MeetingDocument.Word] }
    struct Turns: Decodable { let words: [MeetingDocument.Word], turns: [MeetingDocument.Block] }
    struct Append: Decodable { let document: MeetingDocument, words: [MeetingDocument.Word], seconds: Double, after: MeetingDocument }
    struct Assign: Decodable { let document: MeetingDocument, who: [String], names: [String: String], after: MeetingDocument }
    struct Rename: Decodable { let document: MeetingDocument, person: String, name: String, after: MeetingDocument }
    struct Export: Decodable { let document: MeetingDocument, markdown: String, plain: String, timed: String }
    let retime: [Retime], turnsOf: Turns, append: Append, assignPeople: Assign, rename: [Rename], export: [Export]

    static let file = URL(filePath: #filePath).deletingLastPathComponent()
        .appending(path: "../../../../../webapp/packages/transcript/fixtures/cases.json").standardizedFileURL
    static let all = Result { try JSONDecoder().decode(Cases.self, from: Data(contentsOf: file)) }
}

/// Ids of new blocks are random.
private func bare(_ document: MeetingDocument) -> MeetingDocument {
    var document = document
    document.blocks = document.blocks.map {
        switch $0 {
        case .turn(var turn): turn.id = ""; return .turn(turn)
        case .note(var note): note.id = ""; return .note(note)
        }
    }
    return document
}

@Suite("The same rules as on the website") struct FixtureTests {
    private let cases: Cases
    init() throws { cases = try Cases.all.get() }

    @Test("Corrections keep times") func retime() {
        for item in cases.retime { #expect(MeetingDocument.retime(item.before, text: item.text) == item.after, "\(item.name)") }
    }

    @Test("Turns, people, names and recording on") func document() {
        let turns = MeetingDocument.turns(of: cases.turnsOf.words).map(\.words)
        #expect(turns == cases.turnsOf.turns.compactMap { if case .turn(let turn) = $0 { turn.words } else { nil } })
        #expect(bare(cases.append.document.appending(cases.append.words, seconds: cases.append.seconds)) == bare(cases.append.after))
        #expect(bare(cases.assignPeople.document.assigning(cases.assignPeople.who, names: cases.assignPeople.names)) == bare(cases.assignPeople.after))
        for item in cases.rename { #expect(item.document.renaming(item.person, to: item.name) == item.after) }
    }

    @Test("Saved files") func export() {
        for item in cases.export {
            #expect(item.document.markdown == item.markdown)
            #expect(item.document.plainText == item.plain)
            #expect(item.document.timedText == item.timed)
        }
    }

    @Test("Only a meeting with a page of its own needs the newer version") func versions() throws {
        var document = cases.append.document
        func written() throws -> String { String(decoding: try JSONEncoder().encode(document), as: UTF8.self) }
        #expect(try written().contains("\"version\":1") && !written().contains("notes"))
        document.notes = [.init(id: "a", kind: .summary, text: "Short", start: 3.5), .init(id: "b", kind: .todo(done: true), text: "Me: call")]
        #expect(try written().contains("\"version\":2"))
        #expect(try JSONDecoder().decode(MeetingDocument.self, from: Data(written().utf8)) == document)
        #expect(document.markdown.contains("> Short\n\n- [x] Me: call\n\n---\n\n"))
    }

    @Test("What is written reads back; a newer file is refused") func reading() throws {
        let document = cases.append.document
        let data = try JSONEncoder().encode(document)
        #expect(try JSONDecoder().decode(MeetingDocument.self, from: data) == document)
        for change in [("\"version\":1", "\"version\":3"), ("\"type\":\"heading\"", "\"type\":\"table\"")] {
            let newer = Data(String(decoding: data, as: UTF8.self).replacing(change.0, with: change.1).utf8)
            #expect(throws: MeetingDocumentError.newer) { try JSONDecoder().decode(MeetingDocument.self, from: newer) }
        }
    }
}
