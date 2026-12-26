// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Who speaks when, the way the Mac app would find out. Writes one RTTM per meeting and setting.
import FluidAudio
import Foundation

let arguments = CommandLine.arguments
guard arguments.count >= 5 else {
    print("usage: diarize <data> <dev|test> <output folder> <fa0.07|fa0.1|nemotron-offline|nemotron-fast128> ...")
    exit(2)
}
let data = URL(fileURLWithPath: arguments[1]), split = arguments[2], out = URL(fileURLWithPath: arguments[3])
let meetings = try String(contentsOf: data.appendingPathComponent("setup/lists/\(split).meetings.txt"), encoding: .utf8)
    .split(separator: "\n").map(String.init)

func write(_ turns: [(start: Float, end: Float, who: String)], _ meeting: String, to folder: URL) throws {
    let lines = turns.map { "SPEAKER \(meeting) 1 \($0.start) \($0.end - $0.start) <NA> <NA> \($0.who) <NA> <NA>" }
    try (lines.joined(separator: "\n") + "\n").write(to: folder.appendingPathComponent("\(meeting).rttm"), atomically: true, encoding: .utf8)
}

for value in arguments[4...] {
    let folder = out.appendingPathComponent("mac-\(split)-\(value)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let find: (URL) async throws -> [(start: Float, end: Float, who: String)]
    if value.hasPrefix("fa") {
        let manager = OfflineDiarizerManager(config: OfflineDiarizerConfig(Fa: Double(value.dropFirst(2))!))
        manager.initialize(models: try await OfflineDiarizerModels.load(from: data.appendingPathComponent("models")))
        find = { try await manager.process($0).segments.map { ($0.startTimeSeconds, $0.endTimeSeconds, $0.speakerId) } }
    } else {
        // NVIDIA's own settings for finished recordings, or FluidAudio's for the Neural Engine.
        let config = value == "nemotron-offline" ? Nemotron3Config.offline : .fast128
        let models = try await Nemotron3Models.loadFromHuggingFace(config: config, cacheDirectory: data.appendingPathComponent("models"))
        let diarizer = Nemotron3Diarizer(config: config, models: models)
        find = { file in
            let (probabilities, frames) = try diarizer.processComplete(try AudioConverter().resampleAudioFile(file))
            return Nemotron3Diarizer.segments(probabilities: probabilities, frameCount: frames).map { ($0.startSeconds, $0.endSeconds, "\($0.speakerIndex)") }
        }
    }
    let began = Date()
    for meeting in meetings { try write(try await find(data.appendingPathComponent("wav/\(meeting).wav")), meeting, to: folder) }
    print("\(split), \(value): \(Int(Date().timeIntervalSince(began))) s")
}
