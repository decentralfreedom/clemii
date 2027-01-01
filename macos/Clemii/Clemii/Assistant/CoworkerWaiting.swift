import Foundation

/// When a step is over, and what there is to see then.
nonisolated enum CoworkerWaiting {
    /// The next control was not there before the step and is now. One that was there all along proves nothing.
    static func hasAppeared(_ label: String, in now: Set<String>, since before: Set<String>) -> Bool {
        func shows(_ lines: Set<String>) -> Bool {
            lines.contains { line in
                let parts = line.split(separator: "|", omittingEmptySubsequences: false)
                // Plain text with the same words is no control yet.
                return parts.count > 1 && !["AXStaticText", "AXHeading", "url"].contains(parts[0]) && parts[1] == label.prefix(80)
            }
        }
        return !label.isEmpty && shows(now) && !shows(before)
    }

    /// People want to know where they are now, not which buttons led there.
    static func result(before: String, after: String) -> String {
        after.isEmpty || after == before ? "The page has changed. Have a look." : "\u{201C}\(after.prefix(80))\u{201D} is open. Have a look."
    }
}
