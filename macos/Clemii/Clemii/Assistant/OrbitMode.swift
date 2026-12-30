import Foundation

/// How Orbit helps: it does it while you watch, or it points and you do it.
nonisolated enum OrbitMode: String, CaseIterable, Identifiable, Sendable {
    case withMe, showMe
    var id: Self { self }
    var name: String { self == .withMe ? "With Me" : "Show Me" }
    var line: String { self == .withMe ? "clemii does it. You watch." : "clemii points. You click." }

    static var current: Self {
        // Tests share the settings of the real app. They say themselves which mode they mean.
        get { TestHost.isActive ? .withMe : UserDefaults.standard.string(forKey: "assistant.mode").flatMap(Self.init(rawValue:)) ?? .withMe }
        set { UserDefaults.standard.set(newValue.rawValue, forKey: "assistant.mode") }
    }

    /// In Show Me every click and every letter is yours. Opening, scrolling and looking stay with clemii.
    func isYours(_ action: CoworkerReply.Action) -> Bool {
        self == .showMe && [.press, .clickHere, .fill, .submitSearch, .searchPage, .write, .revise].contains(action)
    }

    /// What is yours to do now, as short as it can be said.
    static func words(for reply: CoworkerReply, label: String, german: Bool) -> String {
        let name = label.isEmpty ? (german ? "hier" : "here") : "\u{201C}\(label.prefix(44))\u{201D}", text = "\u{201C}\(reply.content.prefix(44))\u{201D}"
        switch reply.action {
        case .fill where reply.content.isEmpty || CoworkerCaution.isPrivateField(label): return german ? "F\u{00FC}ll \(name) aus" : "Fill in \(name)"
        case .fill: return german ? "Schreib \(text)" : "Type \(text)"
        case .searchPage: return german ? "Schreib \(text), dann Return" : "Type \(text), then Return"
        case .submitSearch: return german ? "Dr\u{00FC}ck Return" : "Press Return"
        default: return german ? "Klick auf \(name)" : "Click \(name)"
        }
    }
}
