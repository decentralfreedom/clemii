import AppKit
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
@MainActor
final class ClemiiUpdateManager {
    private let updaterController: SPUStandardUpdaterController

    /// The automatic update check setting, shown in Settings > About.
    var updateCheckPreference: UpdateCheckPreference { updaterController.updater }

    /// The User-Agent every update check and download sends.
    var userAgent: String { updaterController.updater.userAgentString }

    init() {
        // Start only after the User-Agent is set, so the first check already carries it.
        updaterController = SPUStandardUpdaterController(
            startingUpdater: false,
            updaterDelegate: nil,
            userDriverDelegate: nil
        )
        let info = Bundle.main.infoDictionary ?? [:]
        updaterController.updater.userAgentString = Self.userAgent(
            marketingVersion: info["CFBundleShortVersionString"] as? String ?? "",
            releaseSlug: info["ClemiiReleaseSlug"] as? String,
            build: info["CFBundleVersion"] as? String,
            sparkleVersion: Bundle(for: SPUUpdater.self).infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        )
        #if !DEBUG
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
}
