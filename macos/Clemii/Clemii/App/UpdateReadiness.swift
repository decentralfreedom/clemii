// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 clemii contributors

import Foundation

/// Whether an update waits for the user (UPDATE-05), as the menu bar shows it.
///
/// Sparkle remains the single source of truth: this is the in-memory reflection of its
/// delegate calls, kept free of Sparkle types so the decisions can be tested on their own.
enum UpdateReadiness: Equatable {
    /// Nothing waits. The panel offers **Check for Updates...**.
    case none
    /// A newer version was found but is not downloaded yet.
    case available(version: String)
    /// A newer version is downloaded and verified, and installs on quit.
    case ready(version: String)

    /// Sparkle's stage of an update shown to the user, without Sparkle's type.
    enum Stage: Equatable {
        case notDownloaded
        case downloaded
        case installing
    }

    /// The user's answer in Sparkle's update window, without Sparkle's type.
    enum Choice: Equatable {
        case install
        case dismiss
        case skip
    }

    var showsDot: Bool { self != .none }

    /// Sparkle prepared the update and will install it when clemii quits.
    func preparedForInstallOnQuit(version: String) -> UpdateReadiness {
        .ready(version: version)
    }

    /// A scheduled check found an update and left showing it to clemii (gentle reminder).
    /// A check the user started shows Sparkle's window instead, so it changes nothing.
    func foundUpdate(version: String, stage: Stage, userInitiated: Bool) -> UpdateReadiness {
        guard !userInitiated else { return self }
        switch stage {
        case .notDownloaded: return .available(version: version)
        case .downloaded, .installing: return .ready(version: version)
        }
    }

    /// The user answered Sparkle's window. Skipping drops the update. Dismissing an update
    /// that is ready keeps it waiting for quit, as Sparkle does; dismissing one that is not
    /// downloaded leaves it to the next scheduled check.
    func userChose(_ choice: Choice, stage: Stage) -> UpdateReadiness {
        switch choice {
        case .skip:
            return .none
        case .dismiss:
            return stage == .installing ? self : .none
        case .install:
            return self
        }
    }

    /// Sparkle's update cycle ended with an error. A downloaded update still installs on
    /// quit, so only an update that was never downloaded is forgotten.
    func updateAborted() -> UpdateReadiness {
        if case .available = self { return .none }
        return self
    }
}

/// How the update row of the menu-bar panel reads (UPDATE-02, UPDATE-05).
struct UpdateRowPresentation: Equatable {
    let title: String
    /// The version, shown on the right like a keyboard shortcut.
    let trailing: String
    let isEnabled: Bool

    init(title: String, trailing: String = "", isEnabled: Bool = true) {
        self.title = title
        self.trailing = trailing
        self.isEnabled = isEnabled
    }

    static func make(readiness: UpdateReadiness, pipelineIsIdle: Bool) -> UpdateRowPresentation {
        switch readiness {
        case .none:
            return UpdateRowPresentation(title: "Check for Updates...")
        case .available(let version):
            return pipelineIsIdle
                ? UpdateRowPresentation(title: "Update Available...", trailing: version)
                : UpdateRowPresentation(title: "Update after dictation", trailing: version, isEnabled: false)
        case .ready(let version):
            return pipelineIsIdle
                ? UpdateRowPresentation(title: "Restart to Update", trailing: version)
                : UpdateRowPresentation(title: "Restart after dictation", trailing: version, isEnabled: false)
        }
    }
}

extension UpdateReadiness {
    /// The version the user knows, such as `0.1.0-alpha.19`.
    ///
    /// Every alpha carries the plain marketing version (`0.1.0`) in the appcast, so the
    /// release name is read from the archive name the release pipeline gives it,
    /// `clemii-<release>-build.<build>.zip`. Any other name falls back to the appcast's
    /// display version.
    nonisolated static func displayVersion(archiveName: String?, displayVersion: String) -> String {
        guard let archiveName, archiveName.hasPrefix("clemii-") else { return displayVersion }
        let name = archiveName.dropFirst("clemii-".count)
        guard let buildMarker = name.range(of: "-build.", options: .backwards) else { return displayVersion }
        let release = name[..<buildMarker.lowerBound]
        return release.isEmpty ? displayVersion : String(release)
    }

    /// Sparkle asks whether to restart clemii into an update now. While a dictation runs it
    /// must wait (R8): clemii types into the frontmost app and would lose the text.
    static func shouldPostponeRelaunch(pipelineIsIdle: Bool) -> Bool {
        !pipelineIsIdle
    }
}
