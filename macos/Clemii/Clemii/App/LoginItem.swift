// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import AppKit
import OSLog
import ServiceManagement

/// Whether clemii opens at login, as macOS reports it (`SMAppService.Status`), without
/// ServiceManagement's type so the decisions can be tested on their own.
enum LoginItemStatus: Equatable {
    /// clemii opens at login.
    case enabled
    /// clemii is not a login item.
    case notRegistered
    /// clemii is registered, but the user turned it off in System Settings > General >
    /// Login Items, so only they can turn it on again there.
    case requiresApproval
    /// macOS cannot find clemii's login item. Before the first registration, `mainApp`
    /// can report this instead of `notRegistered`, so it is treated the same way.
    case notFound
}

/// clemii as a login item (LOGIN-001 to LOGIN-003). Apple's way for an app to open itself
/// at login: `SMAppService.mainApp`, no helper app and no launch agent. It only ever
/// changes after the user agreed, in onboarding or in Settings > General.
protocol LoginItemService: AnyObject {
    var status: LoginItemStatus { get }
    func register() throws
    func unregister() throws
    func openSystemSettingsLoginItems()
}

final class MainAppLoginItem: LoginItemService {
    var status: LoginItemStatus {
        switch SMAppService.mainApp.status {
        case .enabled: return .enabled
        case .requiresApproval: return .requiresApproval
        case .notFound: return .notFound
        case .notRegistered: return .notRegistered
        @unknown default: return .notRegistered
        }
    }

    func register() throws { try SMAppService.mainApp.register() }
    func unregister() throws { try SMAppService.mainApp.unregister() }
    func openSystemSettingsLoginItems() { SMAppService.openSystemSettingsLoginItems() }
}

/// Keeps the login item in memory. Debug builds, tests and previews use it, so they never
/// make a development build open at login in place of the clemii installed on this Mac,
/// which shares its bundle identifier.
final class InMemoryLoginItem: LoginItemService {
    var status: LoginItemStatus
    private(set) var openedSystemSettings = 0

    init(status: LoginItemStatus = .notRegistered) {
        self.status = status
    }

    func register() throws {
        if status != .requiresApproval { status = .enabled }
    }

    func unregister() throws { status = .notRegistered }
    func openSystemSettingsLoginItems() { openedSystemSettings += 1 }
}

enum LoginItem {
    /// The login item of this build: the real one only in Release builds.
    static let shared: LoginItemService = {
        #if DEBUG
        return InMemoryLoginItem()
        #else
        if TestHost.isActive { return InMemoryLoginItem() }
        return MainAppLoginItem()
        #endif
    }()

    /// What a change of the Settings switch does.
    enum Action: Equatable {
        case none
        case register
        case unregister
        /// Only the user can allow a login item they turned off in System Settings.
        case openSystemSettings
    }

    static func action(switchOn: Bool, status: LoginItemStatus) -> Action {
        switch (switchOn, status) {
        case (true, .notRegistered), (true, .notFound): return .register
        case (true, .requiresApproval): return .openSystemSettings
        case (true, .enabled): return .none
        case (false, .enabled), (false, .requiresApproval): return .unregister
        case (false, .notRegistered), (false, .notFound): return .none
        }
    }

    /// Onboarding registers clemii only when the user finishes it with the switch on,
    /// never on its own and never for an install that finished onboarding before.
    static func registersAfterOnboarding(openAtLogin: Bool, status: LoginItemStatus) -> Bool {
        openAtLogin && (status == .notRegistered || status == .notFound)
    }

    /// How the Settings row reads for a status.
    struct Presentation: Equatable {
        let isOn: Bool
        let subtitle: String
        let needsAttention: Bool
        let showsOpenLoginItems: Bool
    }

    static let defaultSubtitle = "clemii starts when you log in, so dictation is ready right away."

    static func presentation(for status: LoginItemStatus) -> Presentation {
        switch status {
        case .enabled, .notRegistered, .notFound:
            return Presentation(
                isOn: status == .enabled,
                subtitle: defaultSubtitle,
                needsAttention: false,
                showsOpenLoginItems: false
            )
        case .requiresApproval:
            return Presentation(
                isOn: false,
                subtitle: "Turned off in System Settings. Allow clemii under General > Login Items.",
                needsAttention: true,
                showsOpenLoginItems: true
            )
        }
    }

    /// Applies a decision and reports the status macOS has afterwards.
    @discardableResult
    static func apply(_ action: Action, to service: LoginItemService) -> LoginItemStatus {
        do {
            switch action {
            case .none: break
            case .register: try service.register()
            case .unregister: try service.unregister()
            case .openSystemSettings: service.openSystemSettingsLoginItems()
            }
        } catch {
            AppDelegate.log.error("Login item change failed: \(error.localizedDescription, privacy: .public)")
        }
        return service.status
    }
}
