import Testing
@testable import Clemii

@MainActor struct CoworkerItemTests {
    private let page = CoworkerObservation(application: "Finder", window: "files", selectedText: "", visibleText: "", elements: [
        .init(id: 1, role: CoworkerItem.role, label: "Reports", url: nil, value: "folder"), .init(id: 2, role: CoworkerItem.role, label: "Budget 2026.txt", url: nil, value: "file"),
        .init(id: 3, role: CoworkerItem.role, label: "Setup", url: nil, value: "other")], editable: false, limitation: nil)

    @Test(arguments: [("Reports", true, CoworkerItem.Kind.folder), ("v1.2", true, .folder), ("Budget 2026.txt", false, .file), ("Plan.pdf", false, .file), ("Letter.docx", false, .file),
                      ("Setup.app", true, .other), ("run.command", false, .other), ("run.sh", false, .other), ("setup.pkg", false, .other), ("Big.dmg", false, .other), ("Big archive.zip", false, .other), ("tool", false, .other), ("a.webloc", false, .other)])
    func knowsWhatIsSafe(name: String, isFolder: Bool, kind: CoworkerItem.Kind) { #expect(CoworkerItem.kind(name: name, isFolder: isFolder) == kind) }

    @Test func opensWhatWasNamed() {
        #expect(CoworkerItem.named(in: "Open the Reports folder", on: page)?.id == 1 && CoworkerItem.named(in: "Öffne den Ordner Reports", on: page)?.id == 1)
        #expect(CoworkerItem.named(in: "open Budget 2026", on: page)?.id == 2 && CoworkerItem.named(in: "open the holiday film", on: page) == nil)
    }
    @Test func asksBeforeAnythingThatCouldRun() {
        func judge(_ id: Int) -> CoworkerCaution { CoworkerCaution.judge(.init(message: "", action: .press, content: "", target: id, start: "", minutes: 0), on: page, goal: "open Setup") }
        #expect(judge(1) == .go && judge(2) == .go && judge(3) == .ask(label: "Setup"))
    }
}
