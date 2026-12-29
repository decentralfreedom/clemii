// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import AppKit
import Testing
@testable import Clemii

/// LOGIN-001 to LOGIN-003 and OB-007: clemii opens at login only after the user agreed.
@MainActor
@Suite("Open at login", .serialized)
struct LoginItemTests {
    @Test("Onboarding registers only with the switch on and only when not registered yet")
    func onboardingDecision() {
        #expect(LoginItem.registersAfterOnboarding(openAtLogin: true, status: .notRegistered))
        #expect(LoginItem.registersAfterOnboarding(openAtLogin: true, status: .notFound))
        #expect(!LoginItem.registersAfterOnboarding(openAtLogin: false, status: .notRegistered))
        #expect(!LoginItem.registersAfterOnboarding(openAtLogin: true, status: .enabled))
        // Turned off in System Settings: only the user turns it on there again.
        #expect(!LoginItem.registersAfterOnboarding(openAtLogin: true, status: .requiresApproval))
    }

    @Test("The Settings switch maps to one action per status")
    func switchActions() {
        #expect(LoginItem.action(switchOn: true, status: .notRegistered) == .register)
        #expect(LoginItem.action(switchOn: true, status: .notFound) == .register)
        #expect(LoginItem.action(switchOn: true, status: .requiresApproval) == .openSystemSettings)
        #expect(LoginItem.action(switchOn: true, status: .enabled) == LoginItem.Action.none)
        #expect(LoginItem.action(switchOn: false, status: .enabled) == .unregister)
        #expect(LoginItem.action(switchOn: false, status: .requiresApproval) == .unregister)
        #expect(LoginItem.action(switchOn: false, status: .notRegistered) == LoginItem.Action.none)
        #expect(LoginItem.action(switchOn: false, status: .notFound) == LoginItem.Action.none)
    }

    @Test("The Settings row shows the real status and explains approval")
    func presentation() {
        #expect(LoginItem.presentation(for: .enabled).isOn)
        #expect(!LoginItem.presentation(for: .notRegistered).isOn)
        #expect(!LoginItem.presentation(for: .notFound).isOn)
        #expect(!LoginItem.presentation(for: .notRegistered).showsOpenLoginItems)
        let approval = LoginItem.presentation(for: .requiresApproval)
        #expect(!approval.isOn)
        #expect(approval.needsAttention)
        #expect(approval.showsOpenLoginItems)
        #expect(approval.subtitle.contains("Login Items"))
    }

    @Test("Development builds and tests never use the real login item")
    func sharedIsInMemory() {
        #expect(LoginItem.shared is InMemoryLoginItem)
    }

    @Test("Finishing onboarding with the switch on opens clemii at login", arguments: [true, false])
    func onboardingFinish(openAtLogin: Bool) {
        let loginItem = InMemoryLoginItem()
        let flow = OnboardingFlowModel(coordinator: nil, onFinish: {}, loginItem: loginItem, isUITest: true)
        #expect(flow.openAtLogin, "The switch starts on")
        flow.openAtLogin = openAtLogin
        flow.press()
        flow.skip()
        #expect(flow.page == .more)
        #expect(loginItem.status == .notRegistered, "Reaching the last step changes nothing")

        flow.press()
        #expect(loginItem.status == .notRegistered)
        flow.press()
        #expect(loginItem.status == (openAtLogin ? .enabled : .notRegistered))
        flow.stop()
    }

    @Test("An install that finished onboarding before sees the switch off")
    func existingInstallIsOff() {
        let loginItem = InMemoryLoginItem(status: .notRegistered)
        let page = GeneralSettingsPageViewController(coordinator: nil, loginItem: loginItem)
        page.loadView()
        #expect(page.openAtLoginSwitch.state == .off)
        #expect(page.openLoginItemsButton.isHidden)
        #expect(loginItem.status == .notRegistered)
    }

    @Test("The Settings switch registers and unregisters clemii")
    func settingsSwitch() {
        let loginItem = InMemoryLoginItem(status: .notRegistered)
        let page = GeneralSettingsPageViewController(coordinator: nil, loginItem: loginItem)
        page.loadView()

        page.openAtLoginSwitch.state = .on
        page.openAtLoginChanged(page.openAtLoginSwitch)
        #expect(loginItem.status == .enabled)
        #expect(page.openAtLoginSwitch.state == .on)

        page.openAtLoginSwitch.state = .off
        page.openAtLoginChanged(page.openAtLoginSwitch)
        #expect(loginItem.status == .notRegistered)
        #expect(page.openAtLoginSwitch.state == .off)
    }

    @Test("A login item turned off in System Settings sends the user there")
    func requiresApproval() {
        let loginItem = InMemoryLoginItem(status: .requiresApproval)
        let page = GeneralSettingsPageViewController(coordinator: nil, loginItem: loginItem)
        page.loadView()
        #expect(page.openAtLoginSwitch.state == .off)
        #expect(!page.openLoginItemsButton.isHidden)

        page.openAtLoginSwitch.state = .on
        page.openAtLoginChanged(page.openAtLoginSwitch)
        #expect(loginItem.openedSystemSettings == 1)
        #expect(page.openAtLoginSwitch.state == .off, "The switch shows what macOS reports")

        loginItem.status = .enabled
        page.refreshOpenAtLogin()
        #expect(page.openAtLoginSwitch.state == .on)
        #expect(page.openLoginItemsButton.isHidden)
    }
}
