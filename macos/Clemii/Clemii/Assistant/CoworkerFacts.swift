import Foundation

/// A price is only said together with what it belongs to. A small model likes to take the lowest number
/// on a page and the first name next to it, which makes an offer nobody has.
enum CoworkerFacts {
    static let unsure = "I can't match the prices on this page for certain. The page is open, so have a look yourself."

    /// "1.249,00 €", "€1,249" and "1249 euros" are the same amount.
    static func amounts(in text: String) -> Set<Int> {
        Set(CoworkerCaution.prices(in: text).compactMap { price in
            let digits = price.filter { $0.isNumber || $0 == "." || $0 == "," }
            let hasCents = digits.range(of: #"[.,]\d{2}$"#, options: .regularExpression) != nil
            return Int(digits.filter(\.isNumber)).map { hasCents ? $0 : $0 * 100 }
        })
    }

    /// Nil when every price in the answer stands on the page, with the names said beside it.
    static func feedback(for reply: CoworkerReply, to request: CoworkerRequest) -> String? {
        let said = amounts(in: reply.message)
        guard reply.action == .answer, !said.isEmpty else { return nil }
        let page = request.observation
        let lines = (page.visibleText.components(separatedBy: "\n") + page.elements.map(\.label)).filter { !amounts(in: $0).isEmpty }
        let known = lines.reduce(into: amounts(in: request.text)) { $0.formUnion(amounts(in: $1)) }
            .union(request.history.reduce(into: Set<Int>()) { $0.formUnion(amounts(in: $1.response)) })
        // A picture can show a price the text does not have.
        let isOnPage = said.isSubset(of: known) || request.screenshot != nil
        let beside = lines.filter { !amounts(in: $0).isDisjoint(with: said) }
        // What the whole page is about, such as the two cities, tells no offer from another.
        let common = names(in: page.window)
        let isTogether = beside.isEmpty || names(in: reply.message).subtracting(common).allSatisfy { name in
            !lines.contains { names(in: $0).contains(name) } || beside.contains { names(in: $0).contains(name) }
        }
        guard !isOnPage || !isTogether else { return nil }
        let offers = lines.sorted { (amounts(in: $0).min() ?? 0) < (amounts(in: $1).min() ?? 0) }
        var seen = Set<String>()
        return "The price and the name in your answer do not belong together on this page. Use only one of these lines, lowest price first, and take the price and the name from the SAME line. Lines:\n"
            + offers.map { String($0.prefix(170)) }.filter { seen.insert($0).inserted }.prefix(8).joined(separator: "\n")
    }

    private static func names(in text: String) -> Set<String> {
        Set(text.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count > 3 && $0.first?.isUppercase == true })
    }
}
