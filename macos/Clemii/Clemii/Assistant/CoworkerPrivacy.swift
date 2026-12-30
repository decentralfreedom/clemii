import ApplicationServices
import Foundation

/// What Orbit never reads, whichever model answers. What it may do is decided by `CoworkerCaution`.
nonisolated enum CoworkerPrivacy: String, Codable, Sendable {
    /// The whole window is private, or something private is filled in on the page.
    case app, field

    /// Password managers, and the windows in which macOS asks for a password or a permission.
    /// Nothing in them is read, so nothing in them can be pressed either. Nobody can switch this off.
    static let apps: Set<String> = [
        "com.1password.1password", "com.agilebits.onepassword7", "com.bitwarden.desktop", "org.keepassxc.keepassxc", "com.dashlane.dashlane", "com.lastpass.lastpass",
        "me.proton.pass.electron", "com.markmcguill.strongbox.mac", "com.markmcguill.strongbox", "com.hicknhacksoftware.macpass", "com.keepassium.mac",
        "com.apple.passwords", "com.apple.keychainaccess", "com.apple.securityagent", "com.apple.localauthentication.uiagent",
        "com.apple.usernotificationcenter", "com.apple.coreservices.uiagent",
    ]
    static func isPrivate(_ bundleIdentifier: String?) -> Bool { bundleIdentifier.map { apps.contains($0.lowercased()) } ?? false }

    static let hidden = "filled in, private"
    /// A password, card or account number in a field: known by the name of the field, or by the number itself.
    static func isPrivate(role: String, label: String, value: String) -> Bool {
        guard !value.isEmpty, [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role) else { return false }
        return CoworkerCaution.isPrivateField(label) || isCard(value) || isAccount(value)
    }

    /// 13 to 19 digits with the right check digit (Luhn).
    static func isCard(_ text: String) -> Bool {
        guard text.allSatisfy({ $0.isASCII && $0.isNumber || " -".contains($0) }) else { return false }
        let digits = text.compactMap(\.wholeNumberValue)
        guard (13...19).contains(digits.count) else { return false }
        return digits.reversed().enumerated().reduce(0) { $0 + ($1.offset % 2 == 0 ? $1.element : $1.element * 2 > 9 ? $1.element * 2 - 9 : $1.element * 2) } % 10 == 0
    }

    /// An IBAN with the right check digits (ISO 13616).
    static func isAccount(_ text: String) -> Bool {
        let plain = text.uppercased().filter { !$0.isWhitespace }
        guard plain.range(of: "^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$", options: .regularExpression) != nil else { return false }
        return (plain.dropFirst(4) + plain.prefix(4)).reduce(0) { rest, sign in
            guard let value = Int(String(sign), radix: 36) else { return rest }
            return (rest * (value > 9 ? 100 : 10) + value) % 97
        } == 1
    }
}
