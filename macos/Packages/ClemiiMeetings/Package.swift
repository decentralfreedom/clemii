// swift-tools-version: 6.1

import PackageDescription

let package = Package(
    name: "ClemiiMeetings",
    platforms: [.macOS(.v15)],
    products: [
        .library(name: "ClemiiMeetings", targets: ["ClemiiMeetings"]),
    ],
    targets: [
        .target(name: "ClemiiMeetings", dependencies: ["LocalVQE"], resources: [.copy("Resources/localvqe-v1.4-aec-200K-f32.gguf")]),
        // Removes the call from the microphone. Optimised in Debug too: it is 6 times slower without.
        .target(name: "LocalVQE", exclude: ["LICENSE", "README.md"], cxxSettings: [.define("ACCELERATE_NEW_LAPACK"), .unsafeFlags(["-O2"])], linkerSettings: [.linkedFramework("Accelerate")]),
        .executableTarget(name: "MeetingsPreview", dependencies: ["ClemiiMeetings"]),
        .testTarget(name: "ClemiiMeetingsTests", dependencies: ["ClemiiMeetings", "LocalVQE"], exclude: ["own-voice.json", "echo-reference.raw"]),
    ],
    cxxLanguageStandard: .cxx17
)
