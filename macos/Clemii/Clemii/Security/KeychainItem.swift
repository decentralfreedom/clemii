import Foundation
import os
import Security

/// One generic-password item, stored as Apple recommends for Mac apps (TN3137, "On Mac
/// keychains"): in the data protection keychain. Access follows the app's signature and its
/// keychain-access-groups entitlement, so macOS never shows "clemii wants to use your
/// confidential information" or asks for the login password. Items stay on this Mac
/// (kSecAttrAccessibleWhenUnlockedThisDeviceOnly): never in iCloud, never in another
/// device's backup.
///
/// The data protection keychain needs that entitlement, which only a build with a
/// provisioning profile has. A contributor's or a test build, signed without one, uses the
/// file-based keychain instead; released builds always carry it (scripts/check_distribution.py).
nonisolated struct KeychainItem: Sendable {
    let service: String
    let account: String

    /// Whether this build may use the data protection keychain: it carries keychain-access-groups.
    static let usesDataProtectionKeychain: Bool = {
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        let groups = SecTaskCopyValueForEntitlement(task, "keychain-access-groups" as CFString, nil)
        if groups == nil {
            Logger(subsystem: "com.decentralfreedom.clemii", category: "Keychain")
                .notice("No keychain-access-groups entitlement: this build keeps secrets in the file-based keychain")
        }
        return groups != nil
    }()

    func read() throws -> Data? {
        try Self.value(Self.copy(query))
    }

    func write(_ data: Data) throws {
        let status = Self.upsert(query, data)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    func delete() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard [errSecSuccess, errSecItemNotFound].contains(status) else { throw KeychainError(status: status) }
    }

    private var query: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if Self.usesDataProtectionKeychain { query[kSecUseDataProtectionKeychain as String] = true }
        return query
    }

    private enum Lookup { case found(Data), notFound, failed(OSStatus) }

    private static func copy(_ base: [String: Any]) -> Lookup {
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return .notFound }
        guard status == errSecSuccess, let data = result as? Data else { return .failed(status) }
        return .found(data)
    }

    private static func value(_ lookup: Lookup) throws -> Data? {
        switch lookup {
        case .found(let data): return data
        case .notFound: return nil
        case .failed(let status): throw KeychainError(status: status)
        }
    }

    private static func upsert(_ base: [String: Any], _ data: Data) -> OSStatus {
        let update = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        guard update == errSecItemNotFound else { return update }
        var add = base
        // Apple: "Always use the most restrictive option that makes sense for your app." clemii
        // reads these while the user is logged in and the Mac is unlocked; ThisDeviceOnly keeps
        // them out of iCloud and out of other devices' backups.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        add[kSecValueData as String] = data
        return SecItemAdd(add as CFDictionary, nil)
    }
}

nonisolated struct KeychainError: Error, Equatable {
    let status: OSStatus
}
