import AppKit
import Combine
import Sparkle

/// The "Check for updates automatically" setting a settings page shows and changes.
///
/// `SPUUpdater` provides it through Sparkle's documented `automaticallyChecksForUpdates`
/// property, which Sparkle stores as `SUEnableAutomaticChecks` in the app's defaults.
protocol UpdateCheckPreference: AnyObject {
    var automaticallyChecksForUpdates: Bool { get set }
}

extension SPUUpdater: UpdateCheckPreference {}

/// Keeps the setting in memory, for previews and UI journeys that must not change
/// the automatic checks of a clemii installed on the same Mac.
final class InMemoryUpdateCheckPreference: UpdateCheckPreference {
    var automaticallyChecksForUpdates: Bool

    init(automaticallyChecksForUpdates: Bool = true) {
        self.automaticallyChecksForUpdates = automaticallyChecksForUpdates
    }
}

/// Owns clemii's native macOS update lifecycle.
///
/// Sparkle validates every archive with the public EdDSA key embedded in the
/// app. Apple code signing and notarization remain release-pipeline concerns,
/// so enabling notarization later does not change this runtime integration.
///
/// clemii lives in the menu bar, so updates use Sparkle's gentle reminders (UPDATE-05):
/// a scheduled check never opens a window. A ready update shows as a dot on the
/// menu-bar icon and a **Restart to Update** row, and Sparkle's standard window opens
/// only when the user asks. This manager is both of Sparkle's delegates; Sparkle holds
/// them weakly, so it lives as long as the app delegate keeps it.
@MainActor
final class ClemiiUpdateManager: NSObject {
    private var updaterController: SPUStandardUpdaterController!

    /// Whether an update waits for the user, for the menu bar. Kept in memory only.
    let readiness = CurrentValueSubject<UpdateReadiness, Never>(.none)

    /// Whether the dictation pipeline is idle, and a way to wait until it is. Sparkle may
    /// restart clemii into an update only then, so a dictation is never cut off.
    var isPipelineIdle: () -> Bool = { true }
    var whenPipelineIdle: (@escaping () -> Void) -> Void = { $0() }

    /// The automatic update check setting, shown in Settings > About.
    var updateCheckPreference: UpdateCheckPreference { updaterController.updater }

    /// The User-Agent every update check and download sends.
    var userAgent: String { updaterController.updater.userAgentString }

    override init() {
        super.init()
        // Start only after the User-Agent is set, so the first check already carries it.
        updaterController = SPUStandardUpdaterController(
            startingUpdater: false,
            updaterDelegate: self,
            userDriverDelegate: self
        )
        let info = Bundle.main.infoDictionary ?? [:]
        updaterController.updater.userAgentString = Self.userAgent(
            marketingVersion: info["CFBundleShortVersionString"] as? String ?? "",
            releaseSlug: info["ClemiiReleaseSlug"] as? String,
            build: info["CFBundleVersion"] as? String,
            sparkleVersion: Bundle(for: SPUUpdater.self).infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        )
        #if DEBUG
        // Debug builds never start Sparkle. A UI journey can still show the ready state.
        if ProcessInfo.processInfo.arguments.contains("--update-ready-ui-test") {
            readiness.send(.ready(version: "0.1.0-alpha.19"))
        }
        #else
        updaterController.startUpdater()
        #endif
    }

    /// The User-Agent of an update check, for example `clemii/0.1.0-alpha.16 (25) Sparkle/2.9.5`.
    ///
    /// It names the exact release, so daily update checks can be counted per version.
    /// A stable release has no slug, and the `dev` placeholder of a build without a
    /// release tag is left out, so both send the plain marketing version.
    nonisolated static func userAgent(
        marketingVersion: String,
        releaseSlug: String?,
        build: String?,
        sparkleVersion: String
    ) -> String {
        let slug = releaseSlug?.trimmingCharacters(in: .whitespaces) ?? ""
        var version = marketingVersion.isEmpty ? "?" : marketingVersion
        if !slug.isEmpty, slug != "dev" { version += "-\(slug)" }
        let build = build?.trimmingCharacters(in: .whitespaces) ?? ""
        let buildPart = build.isEmpty ? "" : " (\(build))"
        return "clemii/\(version)\(buildPart) Sparkle/\(sparkleVersion)"
    }

    func checkForUpdates() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--update-ui-test") {
            let alert = NSAlert()
            alert.messageText = "clemii updates are ready"
            alert.informativeText = "Release builds check updates.clemii.com and verify every update before installation."
            alert.addButton(withTitle: "OK")
            alert.runModal()
            return
        }
        #endif
        updaterController.checkForUpdates(nil)
    }

    nonisolated private static func version(of item: SUAppcastItem) -> String {
        UpdateReadiness.displayVersion(archiveName: item.fileURL?.lastPathComponent, displayVersion: item.displayVersionString)
    }

    nonisolated private static func stage(_ stage: SPUUserUpdateStage) -> UpdateReadiness.Stage {
        switch stage {
        case .notDownloaded: return .notDownloaded
        case .downloaded: return .downloaded
        case .installing: return .installing
        @unknown default: return .notDownloaded
        }
    }

    private func update(_ next: UpdateReadiness) {
        if readiness.value != next { readiness.send(next) }
    }
}

extension ClemiiUpdateManager: SPUUpdaterDelegate {
    /// Sparkle downloaded and verified an update that installs when clemii quits. Returning
    /// false keeps Sparkle in charge of that install and of later update cycles; clemii only
    /// shows that the update is ready.
    nonisolated func updater(
        _ updater: SPUUpdater,
        willInstallUpdateOnQuit item: SUAppcastItem,
        immediateInstallationBlock immediateInstallHandler: @escaping () -> Void
    ) -> Bool {
        let version = Self.version(of: item)
        MainActor.assumeIsolated { update(readiness.value.preparedForInstallOnQuit(version: version)) }
        return false
    }

    /// The restart into an update waits until no dictation is under way (R8).
    nonisolated func updater(
        _ updater: SPUUpdater,
        shouldPostponeRelaunchForUpdate item: SUAppcastItem,
        untilInvokingBlock installHandler: @escaping () -> Void
    ) -> Bool {
        MainActor.assumeIsolated {
            guard UpdateReadiness.shouldPostponeRelaunch(pipelineIsIdle: isPipelineIdle()) else { return false }
            whenPipelineIdle(installHandler)
            return true
        }
    }

    nonisolated func updater(
        _ updater: SPUUpdater,
        userDidMake choice: SPUUserUpdateChoice,
        forUpdate updateItem: SUAppcastItem,
        state: SPUUserUpdateState
    ) {
        let answer: UpdateReadiness.Choice = switch choice {
        case .install: .install
        case .skip: .skip
        default: .dismiss
        }
        let stage = Self.stage(state.stage)
        MainActor.assumeIsolated { update(readiness.value.userChose(answer, stage: stage)) }
    }

    nonisolated func updater(_ updater: SPUUpdater, didAbortWithError error: Error) {
        MainActor.assumeIsolated { update(readiness.value.updateAborted()) }
    }
}

extension ClemiiUpdateManager: SPUStandardUserDriverDelegate {
    nonisolated var supportsGentleScheduledUpdateReminders: Bool { true }

    /// A scheduled check never opens Sparkle's window (R6), not even a week later or for a
    /// critical update: the window could take keyboard focus while clemii types.
    nonisolated func standardUserDriverShouldHandleShowingScheduledUpdate(
        _ update: SUAppcastItem,
        andInImmediateFocus immediateFocus: Bool
    ) -> Bool {
        false
    }

    nonisolated func standardUserDriverWillHandleShowingUpdate(
        _ handleShowingUpdate: Bool,
        forUpdate update: SUAppcastItem,
        state: SPUUserUpdateState
    ) {
        let version = Self.version(of: update)
        let stage = Self.stage(state.stage)
        let userInitiated = state.userInitiated
        MainActor.assumeIsolated {
            self.update(readiness.value.foundUpdate(version: version, stage: stage, userInitiated: userInitiated))
        }
    }
}
