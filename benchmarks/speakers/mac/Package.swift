// swift-tools-version: 6.0
import PackageDescription

// The same FluidAudio version as the Mac app.
let package = Package(
    name: "diarize",
    platforms: [.macOS(.v15)],
    dependencies: [.package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.7")],
    targets: [.executableTarget(name: "diarize", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")], swiftSettings: [.swiftLanguageMode(.v5)])]
)
