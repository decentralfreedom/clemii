import AppKit

/// The few colours of the meeting pages: one per person, and a quiet green for the rest.
enum MeetingColors {
    private static func color(_ light: Int, _ dark: Int) -> NSColor {
        func one(_ hex: Int) -> NSColor { NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1) }
        return NSColor(name: nil) { one($0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light) }
    }
    private nonisolated(unsafe) static let people = [0x4A90E2, 0xE8794E, 0xDFAE32, 0xDD6FA6, 0x4FAE7C, 0x8F78D6, 0x3FAFB8, 0x9A8066].map { color($0, $0) }
    static func person(_ number: Int) -> NSColor { people[number % people.count] }
    nonisolated(unsafe) static let accent = color(0x2B6370, 0x3E8494)
    /// What lies on the page for a moment.
    nonisolated(unsafe) static let card = color(0xFFFFFF, 0x2C2E2E)
    /// Behind the transcript, one step back from the page.
    nonisolated(unsafe) static let back = color(0xF5F6F6, 0x272929)
}
