import ApplicationServices
import Foundation

/// A cookie notice lies over the page and costs a step on almost every website. Orbit declines it and goes on.
/// It never accepts anything: where a notice has no plain "no", it stays for the person.
nonisolated enum OrbitBanner {
    private static let no = #"^(?:reject|decline|deny|refuse)(?: all)?(?: (?:optional |non-essential )?cookies)?$|^(?:continue with |use |accept |allow )?(?:only )?(?:strictly )?(?:necessary|essential|required)(?: cookies)?(?: only)?$|^(?:alle[s]? )?(?:cookies )?ablehnen$|^(?:optionale )?cookies ablehnen$|^nur (?:technisch )?(?:notwendige|erforderliche|essenzielle)(?: cookies)?(?: (?:akzeptieren|zulassen|verwenden|erlauben))?$|^tout refuser$|^rechazar todo$|^rifiuta tutto$|^alles weigeren$"#
    private static let yes = #"^(?:(?:yes,? )?i )?(?:accept|agree|allow)(?: all)?(?: cookies)?$|^(?:alle[s]? )?(?:cookies )?(?:akzeptieren|zulassen|erlauben)$|^(?:zustimmen|einverstanden)$|^alle[ms]? zustimmen$|^tout accepter$|^aceptar todo$|^accetta tutto$|^alles accepteren$"#

    /// The one button that says no. Nil when there is none, more than one, or the page is not asking about cookies.
    static func refusal(on page: CoworkerObservation) -> Int? {
        guard page.pageURL != nil, page.privacy == nil else { return nil }
        let text = (page.visibleText + " " + (page.pageText ?? "")).lowercased()
        guard ["cookie", "consent", "einwilligung"].contains(where: text.contains) else { return nil }
        let buttons = page.elements.filter { $0.role == kAXButtonRole }.map { ($0.id, plain($0.label)) }
        func matching(_ pattern: String) -> [Int] { buttons.filter { $0.1.range(of: pattern, options: .regularExpression) != nil }.map(\.0) }
        let refusals = matching(no)
        // "Decline" alone may be an invitation. Next to its opposite, on a page about cookies, it is the notice.
        guard refusals.count == 1, !matching(yes).isEmpty else { return nil }
        return refusals.first
    }
    private static func plain(_ label: String) -> String {
        label.lowercased().split { !$0.isLetter && $0 != "-" && $0 != "," }.joined(separator: " ")
    }
}
