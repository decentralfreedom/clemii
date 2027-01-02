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

    /// One wish, and it verifiably stands there now. Another look costs time and only gives a model the chance to doubt it.
    /// Anything that could be a second condition, such as a number that was not set, means going on.
    static func isWhole(_ goal: String, set outcome: String) -> Bool {
        func numbers(_ text: String) -> Set<Int> { Set(text.matches(of: /\d+/).compactMap { Int($0.output) }) }
        let words = goal.split(whereSeparator: \.isWhitespace)
        // A setting nobody spoke of is not the wish, however surely it stands there now.
        func spoken(_ text: String) -> Set<String> {
            Set(text.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 2 || Int($0) != nil }).subtracting(["set", "the", "and", "for", "from"])
        }
        return !spoken(goal).isDisjoint(with: spoken(outcome)) && outcome.hasPrefix("Set ") && words.count <= 12 && !goal.contains(",")
            && goal.range(of: #"\b(?:and|then|with|under|below|over|above|without|only|und|dann|mit|unter|über|ohne|nur|bis|max\w*|min\w*)\b"#, options: [.regularExpression, .caseInsensitive]) == nil
            && numbers(goal).isSubset(of: numbers(outcome))
    }

    /// People want to know where they are now, not which buttons led there.
    static func result(before: String, after: String) -> String {
        after.isEmpty || after == before ? "The page has changed. Have a look." : "\u{201C}\(after.prefix(80))\u{201D} is open. Have a look."
    }
}
