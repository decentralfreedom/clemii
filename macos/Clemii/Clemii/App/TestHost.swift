import Foundation

/// Whether clemii runs as the host of its own tests, so it keeps away from the user's
/// preferences, recordings and timings and shows the onboarding film still.
///
/// `CLEMII_TEST_HOST` is a development switch: it exists only in Debug builds, which is
/// where the tests run, and `check_assistant_release.py` refuses a Release build that
/// carries it. XCTest's own variable is honoured in every build.
enum TestHost {
    nonisolated static var isActive: Bool {
        let environment = ProcessInfo.processInfo.environment
        #if DEBUG
        if environment["CLEMII_TEST_HOST"] == "1" { return true }
        #endif
        return environment["XCTestConfigurationFilePath"] != nil
    }
}
