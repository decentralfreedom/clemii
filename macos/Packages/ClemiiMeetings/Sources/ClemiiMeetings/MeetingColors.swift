import AppKit

/// The few colours of the meeting pages: one per person, and a deep green for the rest.
enum MeetingColors {
    private static func color(_ light: Int, _ dark: Int) -> NSColor {
        func one(_ hex: Int) -> NSColor { NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1) }
        return NSColor(name: nil) { one($0.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light) }
    }
    private nonisolated(unsafe) static let people = [0x4A90E2, 0xE8794E, 0xDFAE32, 0xDD6FA6, 0x4FAE7C, 0x8F78D6, 0x3FAFB8, 0x9A8066].map { color($0, $0) }
    static func person(_ number: Int) -> NSColor { people[number % people.count] }
    nonisolated(unsafe) static let accent = color(0x2B6370, 0x3E8494)
    /// Behind the voices.
    nonisolated(unsafe) static let deep = color(0x1D3A42, 0x16292E)
    /// What stands on top of the page.
    nonisolated(unsafe) static let raised = color(0xFFFFFF, 0x3A3F41)
    /// Behind the summary.
    nonisolated(unsafe) static let ground = color(0xE1EFEE, 0x1F3639)
}
