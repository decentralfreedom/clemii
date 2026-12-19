// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import AppKit
import Foundation
import Sparkle
import Testing
@testable import Clemii

@Suite("Update check User-Agent")
struct UpdateUserAgentTests {
    @Test("A prerelease names its slug and build")
    func prereleaseNamesSlugAndBuild() {
        let agent = ClemiiUpdateManager.userAgent(
            marketingVersion: "0.1.0", releaseSlug: "alpha.16", build: "25", sparkleVersion: "2.9.5"
        )
        #expect(agent == "clemii/0.1.0-alpha.16 (25) Sparkle/2.9.5")
    }

    @Test("A stable release without a slug sends the marketing version")
    func stableReleaseSendsMarketingVersion() {
        let agent = ClemiiUpdateManager.userAgent(
            marketingVersion: "1.0.0", releaseSlug: "", build: "40", sparkleVersion: "2.9.5"
        )
        #expect(agent == "clemii/1.0.0 (40) Sparkle/2.9.5")
        #expect(ClemiiUpdateManager.userAgent(
            marketingVersion: "1.0.0", releaseSlug: nil, build: "40", sparkleVersion: "2.9.5"
        ) == agent)
    }

    @Test("A build without a release tag leaves out the dev placeholder")
    func developmentBuildLeavesOutPlaceholder() {
        let agent = ClemiiUpdateManager.userAgent(
            marketingVersion: "0.1.0", releaseSlug: "dev", build: "1", sparkleVersion: "2.9.5"
        )
        #expect(agent == "clemii/0.1.0 (1) Sparkle/2.9.5")
    }

    @Test("Sparkle sends the app's own User-Agent and nothing else")
    @MainActor
    func updaterUsesTheAppUserAgent() throws {
        let manager = ClemiiUpdateManager()
        let info = try #require(Bundle.main.infoDictionary)
        let sparkle = try #require(Bundle(for: SPUUpdater.self).infoDictionary?["CFBundleShortVersionString"] as? String)
        let expected = ClemiiUpdateManager.userAgent(
            marketingVersion: try #require(info["CFBundleShortVersionString"] as? String),
            releaseSlug: info["ClemiiReleaseSlug"] as? String,
            build: info["CFBundleVersion"] as? String,
            sparkleVersion: sparkle
        )
        #expect(manager.userAgent == expected)
        #expect(manager.userAgent.hasPrefix("clemii/"))
        #expect(manager.userAgent.hasSuffix(" Sparkle/\(sparkle)"))
        // No system profile, extra headers or feed parameters join the request.
        let updater = try #require(manager.updateCheckPreference as? SPUUpdater)
        #expect(updater.sendsSystemProfile == false)
        #expect(updater.httpHeaders == nil)
        #expect(info["SUEnableSystemProfiling"] == nil)
    }
}

@Suite("Automatic update checks setting")
@MainActor
struct AutomaticUpdateChecksSettingTests {
    private final class ObservedPreference: UpdateCheckPreference {
        var writes: [Bool] = []
        private var stored: Bool
        init(_ value: Bool) { stored = value }
        var automaticallyChecksForUpdates: Bool {
            get { stored }
            set { stored = newValue; writes.append(newValue) }
        }
    }

    @Test("The switch shows the current setting", arguments: [true, false])
    func switchShowsCurrentSetting(enabled: Bool) {
        let page = AboutSettingsPageViewController(updateCheckPreference: ObservedPreference(enabled))
        page.loadView()
        #expect(page.automaticUpdateChecksSwitch.state == (enabled ? .on : .off))
        #expect(page.automaticUpdateChecksSwitch.identifier == AboutSettingsPageViewController.automaticUpdateChecksIdentifier)
    }

    @Test("Turning the switch off and on writes the setting")
    func switchWritesSetting() {
        let preference = ObservedPreference(true)
        let page = AboutSettingsPageViewController(updateCheckPreference: preference)
        page.loadView()
        let toggle = page.automaticUpdateChecksSwitch

        toggle.state = .off
        page.automaticUpdateChecksChanged(toggle)
        #expect(preference.automaticallyChecksForUpdates == false)

        toggle.state = .on
        page.automaticUpdateChecksChanged(toggle)
        #expect(preference.automaticallyChecksForUpdates == true)
        #expect(preference.writes == [false, true])
    }

    @Test("A change made elsewhere shows when the page appears again")
    func pageRefreshesOnAppear() {
        let preference = ObservedPreference(true)
        let page = AboutSettingsPageViewController(updateCheckPreference: preference)
        page.loadView()
        preference.automaticallyChecksForUpdates = false
        page.viewWillAppear()
        #expect(page.automaticUpdateChecksSwitch.state == .off)
    }

    @Test("Without an updater the page shows no update setting")
    func noUpdaterNoSwitch() {
        let page = AboutSettingsPageViewController(updateCheckPreference: nil)
        page.loadView()
        #expect(page.automaticUpdateChecksSwitch.superview == nil)
    }

    /// Sparkle stores the setting as SUEnableAutomaticChecks. A host bundle other than
    /// the app keeps it in that bundle's own defaults suite, so the installed clemii on
    /// this Mac is never touched.
    @Test("Sparkle's updater stores the setting as SUEnableAutomaticChecks")
    func sparkleStoresSetting() throws {
        final class BundleMarker {}
        let hostBundle = Bundle(for: BundleMarker.self)
        let suite = try #require(hostBundle.bundleIdentifier)
        #expect(suite != Bundle.main.bundleIdentifier)
        UserDefaults.standard.removePersistentDomain(forName: suite)
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }

        let updater = SPUUpdater(
            hostBundle: hostBundle,
            applicationBundle: .main,
            userDriver: SPUStandardUserDriver(hostBundle: hostBundle, delegate: nil),
            delegate: nil
        )
        let preference: UpdateCheckPreference = updater
        let defaults = try #require(UserDefaults(suiteName: suite))

        preference.automaticallyChecksForUpdates = false
        #expect(preference.automaticallyChecksForUpdates == false)
        #expect(defaults.object(forKey: "SUEnableAutomaticChecks") as? Bool == false)

        preference.automaticallyChecksForUpdates = true
        #expect(preference.automaticallyChecksForUpdates == true)
        #expect(defaults.object(forKey: "SUEnableAutomaticChecks") as? Bool == true)
    }
}

/// UPDATE-05: a ready update shows in the menu bar and never interrupts a dictation.
@Suite("Update ready in the menu bar")
@MainActor
struct UpdateReadyTests {
    @Test("Sparkle preparing an update for quit makes it ready")
    func preparedUpdateIsReady() {
        #expect(UpdateReadiness.none.preparedForInstallOnQuit(version: "0.1.0-alpha.19") == .ready(version: "0.1.0-alpha.19"))
        #expect(UpdateReadiness.ready(version: "0.1.0-alpha.19").showsDot)
        #expect(UpdateReadiness.available(version: "0.1.0-alpha.19").showsDot)
        #expect(!UpdateReadiness.none.showsDot)
    }

    @Test("A scheduled check sets the reminder by stage; a check the user started does not")
    func gentleReminderFollowsStage() {
        let none = UpdateReadiness.none
        #expect(none.foundUpdate(version: "1", stage: .notDownloaded, userInitiated: false) == .available(version: "1"))
        #expect(none.foundUpdate(version: "1", stage: .downloaded, userInitiated: false) == .ready(version: "1"))
        #expect(none.foundUpdate(version: "1", stage: .installing, userInitiated: false) == .ready(version: "1"))
        #expect(none.foundUpdate(version: "1", stage: .installing, userInitiated: true) == .none)
    }

    @Test("Skipping clears the signal; dismissing a ready update keeps it for quit")
    func userChoices() {
        let ready = UpdateReadiness.ready(version: "1")
        let available = UpdateReadiness.available(version: "1")
        #expect(ready.userChose(.skip, stage: .installing) == .none)
        #expect(available.userChose(.skip, stage: .notDownloaded) == .none)
        #expect(ready.userChose(.dismiss, stage: .installing) == ready)
        #expect(available.userChose(.dismiss, stage: .notDownloaded) == .none)
        #expect(ready.userChose(.install, stage: .installing) == ready)
    }

    @Test("An error forgets only an update that was never downloaded")
    func abortKeepsDownloadedUpdate() {
        #expect(UpdateReadiness.ready(version: "1").updateAborted() == .ready(version: "1"))
        #expect(UpdateReadiness.available(version: "1").updateAborted() == .none)
        #expect(UpdateReadiness.none.updateAborted() == .none)
    }

    @Test("The panel row reads by state and waits for the dictation")
    func rowPresentation() {
        #expect(UpdateRowPresentation.make(readiness: .none, pipelineIsIdle: true)
            == UpdateRowPresentation(title: "Check for Updates..."))
        #expect(UpdateRowPresentation.make(readiness: .none, pipelineIsIdle: false)
            == UpdateRowPresentation(title: "Check for Updates..."))
        #expect(UpdateRowPresentation.make(readiness: .ready(version: "0.1.0-alpha.19"), pipelineIsIdle: true)
            == UpdateRowPresentation(title: "Restart to Update", trailing: "0.1.0-alpha.19"))
        #expect(UpdateRowPresentation.make(readiness: .ready(version: "0.1.0-alpha.19"), pipelineIsIdle: false)
            == UpdateRowPresentation(title: "Restart after dictation", trailing: "0.1.0-alpha.19", isEnabled: false))
        #expect(UpdateRowPresentation.make(readiness: .available(version: "0.1.0-alpha.19"), pipelineIsIdle: true)
            == UpdateRowPresentation(title: "Update Available...", trailing: "0.1.0-alpha.19"))
        #expect(UpdateRowPresentation.make(readiness: .available(version: "0.1.0-alpha.19"), pipelineIsIdle: false)
            == UpdateRowPresentation(title: "Update after dictation", trailing: "0.1.0-alpha.19", isEnabled: false))
    }

    @Test("The version is the release name from the archive, else the appcast's")
    func displayVersion() {
        #expect(UpdateReadiness.displayVersion(archiveName: "clemii-0.1.0-alpha.19-build.28.zip", displayVersion: "0.1.0") == "0.1.0-alpha.19")
        #expect(UpdateReadiness.displayVersion(archiveName: "clemii-1.0.0-build.40.zip", displayVersion: "1.0.0") == "1.0.0")
        #expect(UpdateReadiness.displayVersion(archiveName: "clemii-build.27.zip", displayVersion: "0.1.0") == "0.1.0")
        #expect(UpdateReadiness.displayVersion(archiveName: "Other.zip", displayVersion: "0.1.0") == "0.1.0")
        #expect(UpdateReadiness.displayVersion(archiveName: nil, displayVersion: "0.1.0") == "0.1.0")
    }

    @Test("A restart into the update waits while the pipeline is busy")
    func relaunchWaitsForIdle() {
        #expect(UpdateReadiness.shouldPostponeRelaunch(pipelineIsIdle: false))
        #expect(!UpdateReadiness.shouldPostponeRelaunch(pipelineIsIdle: true))
    }

    @Test("The manager is both of Sparkle's delegates and asks for gentle reminders")
    func managerIsGentle() {
        let manager = ClemiiUpdateManager()
        #expect((manager as AnyObject) is SPUUpdaterDelegate)
        #expect((manager as AnyObject) is SPUStandardUserDriverDelegate)
        #expect(manager.supportsGentleScheduledUpdateReminders)
        #expect(manager.readiness.value == .none)
    }

    @Test("The panel row shows the presentation and whether it can be clicked")
    func panelRow() {
        let panel = MenuBarPanelView(onSettings: {}, onShortcuts: {}, onPermissions: {}, onPersona: {},
                                     onCheckForUpdates: {}, onQuit: {}, onRecent: { _ in })
        #expect(panel.updateRowState.title == "Check for Updates...")
        panel.setUpdateRow(.make(readiness: .ready(version: "0.1.0-alpha.19"), pipelineIsIdle: false))
        #expect(panel.updateRowState.title == "Restart after dictation")
        #expect(panel.updateRowState.trailing == "0.1.0-alpha.19")
        #expect(!panel.updateRowState.isEnabled)
        panel.setUpdateRow(.make(readiness: .ready(version: "0.1.0-alpha.19"), pipelineIsIdle: true))
        #expect(panel.updateRowState.title == "Restart to Update")
        #expect(panel.updateRowState.isEnabled)
    }

    @Test("Waiting for an idle pipeline runs at once when nothing is dictated")
    func idlePipelineRunsAtOnce() {
        let coordinator = DictationCoordinator(makeTranscriber: { _ in MockTranscriber() })
        var ran = false
        #expect(coordinator.isPipelineIdle)
        #expect(coordinator.pipelineIsIdle.value)
        coordinator.whenPipelineIdle { ran = true }
        #expect(ran)
    }
}
