import AppKit
@testable import ClemiiMeetings
import Testing

/// How blocks behave under the keys, as people know it from Notion.
@MainActor @Suite("Blocks", .serialized) struct BlockTests {
    private func page(_ notes: MeetingDocument.Note...) -> Page {
        var document = MeetingDocument(id: "m", title: "Titel", created: "2026-12-27T09:30:00.000Z", seconds: 20, blocks: [])
        document.notes = notes
        return Page(document, .page)
    }
    private func shown(_ page: Page) -> [String] {
        (page.view.document.notes ?? []).map { note in
            let sign = switch note.kind { case .heading: "#"; case .text: ""; case .bullet: "-"; case .todo(let done): done ? "[x]" : "[]"; case .summary: ">" }
            return sign + note.text
        }
    }
    private func end(_ page: Page) { page.view.setSelectedRange(NSRange(location: page.text.length, length: 0)) }

    @Test("The last line is a block like any other: Return ends a list there, backspace makes it text, a slash asks") func lastLine() {
        let page = page(.init(kind: .bullet, text: "eins"))
        end(page)
        page.view.insertNewline(nil)
        #expect(shown(page) == ["-eins", "-"])
        page.view.insertNewline(nil)
        #expect(shown(page) == ["-eins", ""])
        page.type("/")
        #expect(page.view.slash?.found.count == 5)
        page.type("tas")
        #expect(page.view.slash?.found.map(\.title) == ["Task"])
        page.view.insertNewline(nil)
        #expect(page.view.slash == nil)
        page.type("zwei")
        #expect(shown(page) == ["-eins", "[]zwei"])
        page.view.insertNewline(nil)
        page.view.deleteBackward(nil)
        #expect(shown(page) == ["-eins", "[]zwei", ""])
    }

    @Test("The choice follows what is typed, and goes when it is not meant") func choice() {
        let page = page(.init(kind: .text, text: "Wort"))
        end(page)
        page.type("/")
        #expect(page.view.slash == nil)
        page.view.deleteBackward(nil)
        page.type(" /übersch")
        #expect(page.view.slash?.choice?.title == "Heading")
        page.view.moveLeft(nil)
        #expect(page.view.slash?.choice?.title == "Heading")
        page.view.insertNewline(nil)
        #expect(shown(page) == ["#Wort"])
        page.type(" /")
        page.view.moveDown(nil)
        page.view.moveDown(nil)
        #expect(page.view.slash?.choice?.title == "List")
        page.view.moveUp(nil)
        #expect(page.view.slash?.choice?.title == "Heading")
        page.type(" ")
        #expect(page.view.slash == nil)
        page.type("/x")
        #expect(page.view.slash?.found.isEmpty == true)
        page.view.cancelOperation(nil)
        #expect(page.view.slash == nil && shown(page) == ["#Wort  / /x"])
        page.type(" /l")
        page.caret(after: "Tit")
        #expect(page.view.slash == nil)
    }

    @Test("Return at the beginning puts an empty line above; tick, time and id stay with their words") func above() {
        let page = page(.init(id: "d", kind: .todo(done: true), text: "Fertig", start: 3))
        page.caret(before: "Fertig")
        page.step { page.view.insertNewline(nil) }
        #expect(shown(page) == ["[]", "[x]Fertig"])
        #expect(page.view.document.notes?[1] == .init(id: "d", kind: .todo(done: true), text: "Fertig", start: 3))
        #expect(page.view.selectedRange().location == page.text.range(of: "Fertig").location)
        page.view.undoManager!.undo()
        #expect(shown(page) == ["[x]Fertig"])
    }

    @Test("Shift and Return break the line inside the block, and it stays so") func softBreak() throws {
        let page = page(.init(kind: .bullet, text: "eins"))
        end(page)
        page.view.insertLineBreak(nil)
        page.type("# zwei")
        #expect(shown(page) == ["-eins\n# zwei"])
        let saved = try JSONDecoder().decode(MeetingDocument.self, from: JSONEncoder().encode(page.view.document))
        #expect(Page(saved, .page).view.document == saved)
        #expect(saved.notes?.first?.text == "eins\n# zwei")
        #expect(saved.markdown.contains("- eins  \n  # zwei"))
    }

    @Test("The short forms work in every block, tabs never stay as characters") func shortForms() {
        let page = page(.init(kind: .bullet, text: ""), .init(kind: .text, text: ""), .init(kind: .todo(done: false), text: ""))
        for (line, typed) in [(1, "[x] a"), (2, "## b"), (3, "> c")] {
            page.view.setSelectedRange(NSRange(location: page.text.components(separatedBy: "\n").prefix(line).joined(separator: "\n").utf16.count + 1, length: 0))
            page.type(typed)
            page.view.insertTab(nil)
        }
        #expect(shown(page) == ["[x]a", "#b", ">c"])
    }

    @Test("Three clicks take the words, not the next block") func words() {
        let page = page(.init(kind: .bullet, text: "eins"), .init(kind: .bullet, text: "zwei"))
        let range = page.view.selectionRange(forProposedRange: page.text.range(of: "ein"), granularity: .selectByParagraph)
        #expect(page.text.substring(with: range) == "eins")
        page.view.setSelectedRange(range)
        page.type("neu")
        #expect(shown(page) == ["-neu", "-zwei"])
    }

    @Test("Blocks are copied and pasted as blocks, Markdown becomes blocks, and it is one step back") func clipboard() {
        let notes: [MeetingDocument.Note] = [.init(kind: .heading, text: "Kopf"), .init(kind: .todo(done: true), text: "Fertig", start: 4), .init(kind: .bullet, text: "a\nb")]
        let page = page(notes[0], notes[1], notes[2], .init(kind: .text, text: "Ende"))
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        page.view.setSelectedRange(NSRange(location: page.text.range(of: "Kopf").location, length: page.text.range(of: "Ende").location - 1 - page.text.range(of: "Kopf").location))
        MeetingClipboard.write(page.view.selectedNotes, of: "m", to: board)
        #expect(board.string(forType: .string) == "## Kopf\n- [x] Fertig\n- a\n  b")
        #expect(board.string(forType: .html)?.contains("<h2>Kopf</h2><ul><li>☑ Fertig</li><li>a<br>b</li></ul>") == true)
        let copied = MeetingClipboard.read(board, into: "m")
        #expect(copied.map(\.kind) == notes.map(\.kind) && copied.map(\.text) == notes.map(\.text) && copied[1].start == 4)
        #expect(MeetingClipboard.read(board, into: "other")[1].start == nil)
        end(page)
        page.step { page.view.paste(copied) }
        #expect(shown(page) == ["#Kopf", "[x]Fertig", "-a\nb", "EndeKopf", "[x]Fertig", "-a\nb"])
        page.view.undoManager!.undo()
        #expect(shown(page) == ["#Kopf", "[x]Fertig", "-a\nb", "Ende"])
        // Before a block it stays whole; in the middle its rest goes behind.
        page.caret(before: "Ende")
        page.step { page.view.paste(MeetingClipboard.read("# Neu\n\n1. eins\n* zwei\n☐ drei")) }
        #expect(shown(page).suffix(5) == ["#Neu", "1. eins", "-zwei", "[]drei", "Ende"])
        page.caret(after: "En")
        page.step { page.view.paste(MeetingClipboard.read("x\n- y")) }
        #expect(shown(page).suffix(2) == ["Enx", "-yde"])
        let ids = page.view.document.notes!.map(\.id)
        #expect(Set(ids).count == ids.count)
    }

    @Test("Words pasted into a line keep their spaces and signs; only an empty line reads them as Markdown") func pastedWords() {
        let page = page(.init(kind: .text, text: "Wir sind heute"), .init(kind: .text, text: "")), board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        func paste(_ text: String) { board.clearContents(); board.setString(text, forType: .string); page.step { page.view.paste(from: board) } }
        page.caret(after: "Wir")
        paste(" alle ")
        #expect(shown(page) == ["Wir alle  sind heute", ""])
        page.view.undoManager!.undo()
        page.caret(after: "sind")
        paste(" > 5")
        paste(" ")
        #expect(shown(page) == ["Wir sind > 5  heute", ""])
        page.caret(before: "Wir")
        paste("- ")
        #expect(shown(page) == ["- Wir sind > 5  heute", ""])
        end(page)
        paste("- x")
        #expect(shown(page).last == "-x")
    }

    @Test("The real keys: Return makes a block, with Shift only a line") func realKeys() throws {
        let page = page(.init(kind: .bullet, text: "eins"))
        end(page)
        func press(_ flags: NSEvent.ModifierFlags) throws {
            page.view.keyDown(with: try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags, timestamp: 0, windowNumber: page.window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)))
        }
        try press(.shift)
        page.type("zwei")
        try press([])
        page.type("drei")
        #expect(shown(page) == ["-eins\nzwei", "-drei"])
    }

    @Test("The keys move, double and change all blocks that are selected") func several() {
        let page = page(.init(id: "1", kind: .text, text: "eins"), .init(id: "2", kind: .text, text: "zwei"), .init(id: "3", kind: .text, text: "drei"))
        page.view.setSelectedRange(NSUnionRange(page.text.range(of: "wei"), page.text.range(of: "dr")))
        page.step { page.view.shift(up: true) }
        #expect(shown(page) == ["zwei", "drei", "eins"])
        page.view.shift(up: true)
        #expect(shown(page) == ["zwei", "drei", "eins"])
        #expect(page.text.substring(with: page.view.selectedRange()) == "wei\ndr")
        page.step { page.view.shift(up: false) }
        page.view.shift(up: false)
        #expect(shown(page) == ["eins", "zwei", "drei"])
        page.step { page.view.duplicate(page.text.paragraphRange(for: page.view.selectedRange())) }
        #expect(shown(page) == ["eins", "zwei", "drei", "zwei", "drei"])
        page.step { page.view.delete(page.text.range(of: "eins").location, length: 10) }
        #expect(shown(page) == ["drei", "zwei", "drei"])
        while page.view.undoManager!.canUndo { page.view.undoManager!.undo() }
        #expect(page.view.document.notes?.map(\.id) == ["1", "2", "3"] && shown(page) == ["eins", "zwei", "drei"])
    }

    @Test("Below everything one empty line begins, not more, and a new summary takes its place") func below() {
        let page = page(.init(kind: .bullet, text: "eins"))
        page.view.writeBelow()
        page.view.writeBelow()
        #expect(shown(page) == ["-eins", ""])
        page.view.add([.init(kind: .summary, text: "Kurz.")])
        #expect(shown(page) == ["-eins", ">Kurz."])
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]?.isEmpty == false)) func pictures() throws {
        let folder = URL(filePath: ProcessInfo.processInfo.environment["CLEMII_PICTURES"]!)
        for look in [NSAppearance.Name.aqua, .darkAqua] {
            let page = page(.init(kind: .summary, text: "Der Shop startet am 19. Januar. Bis dahin fehlen noch die Fotos und die Texte für die erste Seite, das Zahlen funktioniert."), .init(kind: .heading, text: "Aufgaben"), .init(kind: .todo(done: false), text: "Fotografen buchen\nam Dienstag", start: 42), .init(kind: .bullet, text: "Die genaue Umsetzung ist noch nicht geklärt, und wir sprechen nächste Woche darüber, wer sie übernimmt.", start: 3754), .init(kind: .bullet, text: ""))
            page.window.appearance = NSAppearance(named: look)
            page.view.frame = NSRect(x: 0, y: 0, width: 700, height: 420)
            page.view.setSide(60)
            end(page)
            let list = SlashList(frame: NSRect(x: 400, y: 150, width: 232, height: 182))
            list.show(SlashMenu.choices, 1)
            for (view, name) in [(page.view as NSView, "blocks"), (list, "slash")] {
                if view === list { page.window.contentView!.addSubview(list) }
                let image = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
                page.window.appearance!.performAsCurrentDrawingAppearance {
                    NSGraphicsContext.saveGraphicsState()
                    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
                    NSColor.windowBackgroundColor.setFill()
                    view.bounds.fill()
                    NSGraphicsContext.restoreGraphicsState()
                }
                view.cacheDisplay(in: view.bounds, to: image)
                try image.representation(using: .png, properties: [:])!.write(to: folder.appending(path: "\(name)-\(look == .aqua ? "light" : "dark").png"))
            }
        }
    }

    @Test("Everything one reads has the same lines and the same right edge, a time stands right behind the last word") func grid() throws {
        let long = "Die genaue Umsetzung ist noch nicht geklärt, und wir sprechen nächste Woche darüber, wer sie übernimmt und wann sie fertig ist."
        let page = page(.init(kind: .summary, text: long, start: 1), .init(kind: .text, text: long), .init(kind: .bullet, text: long, start: 2), .init(kind: .todo(done: false), text: long, start: 3), .init(kind: .text, text: String(long.prefix(76)), start: 3_753))
        page.view.setSide(62)
        let layout = page.view.layoutManager as! MeetingLayoutManager, width = page.view.textContainer!.size.width
        var heights: Set<CGFloat> = [], times: [NSRect] = []
        for note in page.view.document.notes! {
            let block = page.view.derived.paragraphs.first { $0.tag.id == note.id }!.range
            let style = page.view.textStorage!.attribute(.paragraphStyle, at: block.location, effectiveRange: nil) as! NSParagraphStyle
            #expect(style.tailIndent == 0)
            heights.insert(style.maximumLineHeight)
            for (mark, rect, _) in layout.marks(at: block.location) { if case .time = mark { times.append(rect) } }
        }
        #expect(heights.count == 1)
        #expect(times.count == 4 && times.allSatisfy { $0.minX > 0 && $0.maxX < width + 62 })
    }

    @Test("The words that say when, how much or what", arguments: [
        ("Reed: Der Umzugsfirma bis Mittwoch zusagen", "bis Mittwoch"), ("Beim Anbieter morgen anrufen", "morgen"), ("Der Umzug findet am Freitag, den 6. März statt.", "Freitag, den 6. März"),
        ("Das Angebot über 2.400 Euro wird angenommen.", "2.400 Euro"), ("Moira: Replace the screenshots by Thursday", "Thursday"), ("It costs $9.", "$9"), ("Write a short guide for the support team", "support"),
        ("Das kann man machen", nil), ("", nil),
    ] as [(String, String?)]) func keyPhrase(text: String, key: String?) {
        #expect(KeyPhrase.find(in: text, people: ["Reed", "Grandma", "Moira"]) == key)
    }

    /// macOS knows the nouns of a language only on a Mac that uses it. Without them there is no key phrase.
    @Test(.enabled(if: Locale.preferredLanguages.contains { $0.hasPrefix("de") })) func germanNoun() {
        #expect(KeyPhrase.find(in: "Der März ist fix", people: []) == "März")
    }

    @Test("Only tasks and decisions carry a key phrase, and a click on it plays the moment") func keys() throws {
        let page = page(.init(kind: .summary, text: "Umzug bis Mittwoch", start: 1), .init(kind: .todo(done: false), text: "Firma bis Mittwoch zusagen", start: 38), .init(kind: .heading, text: "Entscheidungen"), .init(kind: .bullet, text: "Der Umzug ist am 6. März.", start: 20), .init(kind: .heading, text: "Besprochen"), .init(kind: .bullet, text: "Die Messe ist am 9. März.", start: 12), .init(kind: .todo(done: false), text: "Ohne Zeit bis Mittwoch"))
        let layout = page.view.layoutManager as! MeetingLayoutManager
        #expect(layout.look.keys.values.sorted() == ["6. März", "bis Mittwoch"])
        var played: [Double] = []
        page.view.onPlay = { played.append($0) }
        let line = page.text.range(of: "Firma bis"), marks = layout.marks(at: line.location)
        let key = try #require(marks.compactMap { if case .key = $0.mark { $0.rect } else { nil } }.first).offsetBy(dx: page.view.textContainerOrigin.x, dy: page.view.textContainerOrigin.y)
        // The time is there only under the pointer, and away again as soon as something is written.
        let time = try #require(marks.compactMap { if case .time = $0.mark { $0.rect } else { nil } }.first).offsetBy(dx: page.view.textContainerOrigin.x, dy: page.view.textContainerOrigin.y), onTime = NSPoint(x: time.midX, y: time.midY)
        #expect(page.view.cursor(at: onTime, over: page.view) == .iBeam)
        layout.pointed = (page.text.paragraphRange(for: line).location, false)
        #expect(page.view.cursor(at: onTime, over: page.view) == .pointingHand)
        page.view.setSelectedRange(NSRange(location: line.location, length: 0))
        page.view.insertText("x", replacementRange: page.view.selectedRange())
        #expect(layout.pointed == nil && page.view.cursor(at: onTime, over: page.view) == .iBeam)
        page.view.insertText("", replacementRange: NSRange(location: line.location, length: 1))
        #expect(page.view.cursor(at: NSPoint(x: key.midX, y: key.midY), over: page.view) == .pointingHand)
        #expect(page.view.cursor(at: NSPoint(x: key.minX - 20, y: key.midY), over: page.view) == .iBeam)
        page.view.setSelectedRange(NSRange(location: line.location, length: 0))
        page.view.clicked(.key(38))
        page.view.clicked(nil)
        #expect(played == [38])
        // Selecting the words does not lead away.
        page.view.setSelectedRange(line)
        page.view.clicked(.key(38))
        #expect(played == [38])
    }

    @Test("Whatever is done with blocks, undo leads all the way back", arguments: 1...40) func anything(seed: UInt64) throws {
        var state = seed
        func random(_ count: Int) -> Int { state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407; return Int((state >> 33) % UInt64(max(1, count))) }
        let page = page(.init(kind: .summary, text: "Eins zwei"), .init(kind: .heading, text: "Kopf"), .init(kind: .todo(done: true), text: "Fertig", start: 4), .init(kind: .bullet, text: "a\nb"), .init(kind: .text, text: "")), start = page.view.document
        var log: [(MeetingDocument, String)] = []
        for _ in 0..<40 {
            let was = page.view.document
            var what = ""
            defer { log.append((was, what)) }
            page.step {
                let at = random(page.text.length + 1)
                page.view.setSelectedRange(NSRange(location: at, length: random(3) == 0 ? random(min(30, page.text.length - at) + 1) : 0))
                let selected = page.view.selectedRange(), kind = random(12)
                what = "\(kind) at \(selected) in \(page.view.string.debugDescription)"
                switch kind {
                case 0, 1: page.view.insertNewline(nil)
                case 2: page.view.insertLineBreak(nil)
                case 3, 4: page.view.deleteBackward(nil)
                case 5: page.view.deleteForward(nil)
                case 6: page.type(["neu ", "- ", "## ", "[x] ", " /ta", "/", "👩‍💻"][random(7)])
                case 7: page.view.insertNewline(nil)
                case 8: page.view.paste(MeetingClipboard.read(["eins", "- eins", "# a\n- b\n[x] c", "x\ny"][random(4)]))
                case 9: page.view.shift(up: random(2) == 0)
                case 10: page.view.duplicate(page.text.paragraphRange(for: page.view.selectedRange()))
                default: page.view.delete(page.text.paragraphRange(for: page.view.selectedRange()).location)
                }
            }
            page.view.cancelOperation(nil)
            let notes = page.view.document.notes ?? []
            try #require(page.view.string.hasSuffix("\n") && Set(notes.map(\.id)).count == notes.count)
            if Page(page.view.document, .page).view.document != page.view.document { print("RELOAD", what, "->", page.view.string.debugDescription, page.view.document.title.debugDescription); Issue.record("reload"); return }
        }
        for (was, what) in log.reversed() {
            page.view.undoManager!.undo()
            if page.view.document != was { print("UNDO", seed, what, "->", page.view.string.debugDescription, zip(page.view.document.notes ?? [], was.notes ?? []).filter { $0 != $1 }.prefix(2)); Issue.record("undo"); return }
        }
    }
}
