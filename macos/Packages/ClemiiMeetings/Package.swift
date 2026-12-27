// swift-tools-version: 6.1

import PackageDescription

let package = Package(
    name: "ClemiiMeetings",
    platforms: [.macOS(.v15)],
    products: [
        .library(name: "ClemiiMeetings", targets: ["ClemiiMeetings"]),
    ],
    targets: [
        .target(name: "ClemiiMeetings"),
        .executableTarget(name: "MeetingsPreview", dependencies: ["ClemiiMeetings"]),
        .testTarget(name: "ClemiiMeetingsTests", dependencies: ["ClemiiMeetings"], exclude: ["own-voice.json"]),
    ]
)
