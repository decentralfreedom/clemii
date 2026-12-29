import AppKit
import ClemiiMeetings

// A look at the meeting pages without the app: `swift run MeetingsPreview <folder of meetings>`
// opens them, `--pictures <folder>` draws them into files and shows no window.
let arguments = CommandLine.arguments.dropFirst()
let pictures = arguments.firstIndex(of: "--pictures").map { URL(filePath: arguments[$0 + 1]) }
let store = MeetingStore(root: URL(filePath: arguments.first(where: { !$0.hasPrefix("-") }) ?? "."))
let app = NSApplication.shared
if arguments.contains("--light") { app.appearance = NSAppearance(named: .aqua) }
app.setActivationPolicy(pictures == nil ? .regular : .prohibited)

@MainActor func sound(_ folder: URL) -> [URL] {
    ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []).filter { ["wav", "m4a", "caf"].contains($0.pathExtension) }
}
@MainActor func window(_ controller: NSViewController, dark: Bool, _ size: NSSize = NSSize(width: 1040, height: 780)) -> NSWindow {
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.title = "Meetings"
    if pictures != nil { window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua) }
    window.contentViewController = controller
    window.setContentSize(size)
    return window
}
@MainActor func picture(_ window: NSWindow, _ name: String) async throws {
    let view = window.contentView!
    view.layoutSubtreeIfNeeded()
    // Not a nested run loop: loading the sound needs the main actor free.
    try await Task.sleep(for: .milliseconds(1800))
    view.layoutSubtreeIfNeeded()
    let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width) * 2, pixelsHigh: Int(view.bounds.height) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    image.size = view.bounds.size
    window.appearance!.performAsCurrentDrawingAppearance {
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
        NSColor.textBackgroundColor.setFill()
        view.bounds.fill()
        NSGraphicsContext.restoreGraphicsState()
    }
    view.cacheDisplay(in: view.bounds, to: image)
    try image.representation(using: .png, properties: [:])!.write(to: pictures!.appending(path: name))
}

Task { @MainActor in
    do {
        let entries = await store.list()
        if pictures != nil {
            for dark in [false, true] {
                let look = dark ? "dark" : "light"
                let list = MeetingListController(open: { _ in }, delete: { _ in })
                list.show(entries)
                list.selected = entries.first?.id
                try await picture(window(list, dark: dark, NSSize(width: 236, height: 780)), "list-\(look).png")
                for (number, entry) in entries.enumerated().prefix(3) {
                    let page = MeetingPageController(try await store.open(entry.id), sound: sound(entry.folder)) { _ in }
                    let shown = window(page, dark: dark)
                    shown.contentView!.layoutSubtreeIfNeeded()
                    if number == 1 { page.transcript.onPlay?(7.2) }
                    try await picture(shown, "page\(number)-\(look).png")
                }
            }
            try await picture(window(MeetingListController(open: { _ in }, delete: { _ in }), dark: false), "empty.png")
            exit(0)
        }
        var pages: [NSWindow] = []
        let open: (MeetingStore.Entry) -> Void = { entry in
            _ = Task { @MainActor in
                let page = MeetingPageController(try await store.open(entry.id), sound: sound(entry.folder)) { document in _ = Task { try await store.save(document) } }
                pages.append(window(page, dark: false))
                pages.last!.center()
                pages.last!.makeKeyAndOrderFront(nil)
            }
        }
        let list = MeetingListController(open: open, delete: { entries in _ = Task { for entry in entries { try await store.delete(entry.id) } } })
        list.onSearch = { await store.find($0) }
        list.onWords = { words in for case let page as MeetingPageController in pages.map(\.contentViewController) { page.find(words) } }
        list.show(entries)
        // `--open` begins with the first meeting.
        if arguments.contains("--open"), let entry = entries.first { open(entry) }
        let first = window(list, dark: false)
        first.center()
        first.makeKeyAndOrderFront(nil)
        app.activate()
        // `--find <words>` searches, goes to the first result and puts the caret into the last line.
        if let at = arguments.firstIndex(of: "--find"), let entry = entries.first {
            try await Task.sleep(for: .milliseconds(700))
            let wanted = arguments[at + 1]
            list.search(for: wanted)
            if let page = pages.first?.contentViewController as? MeetingPageController {
                page.find(MeetingSearch.words(wanted), goTo: await store.find(wanted)[entry.id]?.block)
                pages[0].makeKeyAndOrderFront(nil)
                pages[0].makeFirstResponder(page.page)
                page.page.setSelectedRange(NSRange(location: (page.page.string as NSString).length - 1, length: 0))
                if arguments.contains("--end") { page.page.scrollToEndOfDocument(nil) }
            }
        }
    } catch { print(error); exit(1) }
}
app.run()
