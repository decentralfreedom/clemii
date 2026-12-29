import AppKit
import Testing
@testable import Clemii

/// The Vocabulary page as somebody uses it: its buttons open the sheet that teaches a word.
@Suite("Vocabulary page", .serialized)
@MainActor
struct VocabularyPageTests {
    /// The buttons of the rows, from the top: Say It Again, Edit, Remove, for each word.
    @Test("The first click on a button opens the whole sheet, never an empty one that blocks the window", arguments: [1, 4])
    func firstClickOpensTheSheet(button index: Int) async throws {
        let page = VocabularyPageViewController(coordinator: nil, previewMode: true)
        let window = NSWindow(contentRect: NSRect(x: -4000, y: -4000, width: 900, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = page
        window.setContentSize(NSSize(width: 900, height: 700))
        window.orderFrontRegardless()
        defer {
            if let sheet = window.attachedSheet { window.endSheet(sheet) }
            window.close()
        }

        let buttons = try #require(await found { Self.buttons(in: window).count == 9 ? Self.buttons(in: window) : nil })
        buttons[index].performClick(nil)

        let sheet = try #require(await found { window.attachedSheet }, "no sheet")
        try await Task.sleep(for: .milliseconds(600))
        #expect(sheet.frame.width >= 600 && sheet.frame.height >= 540, "the sheet is \(sheet.frame.size)")
        // The way out: without it the window stays blocked.
        let escape = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: sheet.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
        #expect(sheet.performKeyEquivalent(with: escape), "no Cancel in the sheet")
        #expect(await found { window.attachedSheet == nil ? true : nil } == true, "Cancel closes the sheet")
    }

    private func found<T>(_ look: () -> T?) async -> T? {
        for _ in 0..<60 {
            if let result = look() { return result }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return look()
    }

    private static func buttons(in window: NSWindow) -> [NSButton] {
        func all(_ view: NSView) -> [NSButton] { (view as? NSButton).map { [$0] } ?? view.subviews.flatMap(all) }
        let places = all(window.contentView!).map { ($0, $0.convert($0.bounds, to: nil)) }
        return places.sorted { abs($0.1.midY - $1.1.midY) > 8 ? $0.1.midY > $1.1.midY : $0.1.midX < $1.1.midX }.map(\.0)
    }
}
