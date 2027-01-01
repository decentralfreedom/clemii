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

    /// In pages and in Mac apps alike: a dialog or a sheet.
    static func isDialog(role: String, subrole: String?) -> Bool {
        role == "AXSheet" || ["AXApplicationDialog", "AXApplicationAlertDialog", "AXDialog", "AXSystemDialog"].contains(subrole ?? "")
    }
    static func hasDialog(_ now: Set<String>, since before: Set<String>) -> Bool { now.subtracting(before).contains { $0.hasPrefix("dialog|") } }

    /// A list or a panel that opened is the way to something, unless opening it was the wish.
    static func isOnlyTheWay(_ isOpening: Bool, for goal: String) -> Bool {
        isOpening && goal.range(of: #"^\W*(?:hey clemii\W+)?(?:please |bitte )?(?:open|show|press|click|expand|öffne|zeig|drück|klick)"#, options: [.regularExpression, .caseInsensitive]) == nil
    }

    /// People want to know where they are now, not which buttons led there.
    static func result(before: String, after: String) -> String {
        after.isEmpty || after == before ? "The page has changed. Have a look." : "\u{201C}\(after.prefix(80))\u{201D} is open. Have a look."
    }
}
