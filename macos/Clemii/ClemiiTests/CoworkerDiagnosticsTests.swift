#if DEBUG
import AppKit
import Testing
@testable import Clemii

@Suite("Development-only coworker diagnostics", .serialized)
@MainActor
struct CoworkerDiagnosticsTests {
    @Test("Each sequence step preserves its own inputs under the same storage limit")
    func stepEvidence() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("clemii-trace-test-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let trace = CoworkerTrace(id: UUID(), root: root)
        trace.artifact(.context, text: "first observation")
        trace.beginStep(1)
        trace.artifact(.context, text: "second observation")
        await trace.flush()
        #expect(try String(contentsOf: trace.directory.appendingPathComponent("context.json"), encoding: .utf8) == "first observation")
        #expect(try String(contentsOf: trace.directory.appendingPathComponent("step-2-context.json"), encoding: .utf8) == "second observation")
    }

    @Test("Disabled diagnostics create no trace")
    func disabled() {
        let recorder = CoworkerDiagnostics()
        recorder.enabled = false
        #expect(recorder.begin(id: UUID(), application: nil) == nil)
    }

    @Test("A trace preserves inputs, exact failure, event order, and restrictive file permissions")
    func failureEvidence() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("clemii-trace-test-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let trace = CoworkerTrace(id: UUID(), root: root)
        trace.event("turn.started")
        trace.artifact(.transcript, text: "Write an email to my mother.")
        trace.failure("action.failed", CoworkerError.changedContext)
        trace.finish("failed")
        await trace.flush()
        let report = try JSONSerialization.jsonObject(with: Data(contentsOf: trace.directory.appendingPathComponent("trace.json"))) as! [String: Any]
        let events = report["events"] as! [[String: Any]]
        #expect(events.map { $0["stage"] as! String } == ["turn.started", "action.failed", "turn.finished"])
        let failure = events[1]["fields"] as! [String: String]
        #expect(failure["error"] == "changedContext")
        #expect(failure["description"] == CoworkerError.changedContext.localizedDescription)
        #expect(try String(contentsOf: trace.directory.appendingPathComponent("transcript.txt"), encoding: .utf8) == "Write an email to my mother.")
        let attributes = try FileManager.default.attributesOfItem(atPath: trace.directory.appendingPathComponent("trace.json").path)
        #expect((attributes[.posixPermissions] as? NSNumber)?.intValue == 0o600)
        #expect(try FileManager.default.contentsOfDirectory(atPath: trace.directory.path).allSatisfy { !$0.hasSuffix("wav") })
    }

    @Test("Retention bounds turn count and oversized artifacts are explicitly omitted")
    func retention() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("clemii-trace-test-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        for _ in 0..<7 {
            let trace = CoworkerTrace(id: UUID(), root: root)
            trace.event("turn.started"); trace.finish("answered"); await trace.flush()
        }
        #expect(try FileManager.default.contentsOfDirectory(atPath: root.path).count == CoworkerTrace.maximumTurns)
        let trace = CoworkerTrace(id: UUID(), root: root)
        trace.artifact(.screenshot, Data(repeating: 0, count: 3 * 1_024 * 1_024))
        await trace.flush()
        #expect(!FileManager.default.fileExists(atPath: trace.directory.appendingPathComponent("model-screen.png").path))
        let report = try String(contentsOf: trace.directory.appendingPathComponent("trace.json"), encoding: .utf8)
        #expect(report.contains("artifact.omitted"))
    }

    @Test("Turning diagnostics off rejects late model output")
    func disabling() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("clemii-trace-test-\(UUID())")
        defer { try? FileManager.default.removeItem(at: root) }
        let trace = CoworkerTrace(id: UUID(), root: root)
        trace.event("turn.started")
        trace.disable()
        trace.artifact(.rawReply, text: "Late output must not be stored")
        trace.event("should.not.exist")
        await trace.flush()
        #expect(!FileManager.default.fileExists(atPath: trace.directory.appendingPathComponent("model-output.txt").path))
        #expect(try !String(contentsOf: trace.directory.appendingPathComponent("trace.json"), encoding: .utf8).contains("should.not.exist"))
    }

    @Test("Replay retains the actual model input and rejects a missing image")
    func replay() throws {
        let request = CoworkerRequest(text: "Write a short email to my mother saying I will visit tomorrow.",
            observation: .init(application: "Mail", window: "New message", selectedText: "", visibleText: "",
                               elements: [], editable: true, limitation: nil), history: [],
            now: Date(timeIntervalSince1970: 1_793_570_000), timeZone: TimeZone(secondsFromGMT: -10_800)!)
        let original = CoworkerReplaySnapshot(request, provider: .qwen35_4b)
        let encoder = JSONEncoder(); encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(CoworkerReplaySnapshot.self, from: encoder.encode(original))
        #expect(try decoded.input(screenshot: nil).prompt == request.prompt)
        var imageRequest = request; imageRequest.screenshot = Data([1, 2, 3])
        let imageReplay = CoworkerReplaySnapshot(imageRequest, provider: .qwen35_4b)
        #expect(throws: (any Error).self) { try imageReplay.input(screenshot: nil) }
    }
}

/// Explicit developer command only. Regenerates a response, never applies it.
@Suite("Recorded coworker model replay", .serialized,
       .enabled(if: ProcessInfo.processInfo.environment["CLEMII_REPLAY_DIRECTORY"] != nil))
@MainActor
struct CoworkerReplayTests {
    /// The same checks the app puts between the model and the person.
    private struct Model: CoworkerGenerating {
        let provider: LLMProvider
        var supportsImages: Bool { true }
        func find(for request: CoworkerRequest) async throws -> CoworkerObservation.Element? { try await LLMRuntime.shared.findControl(for: request, provider: provider) }
        func respond(to request: CoworkerRequest) async throws -> CoworkerReply {
            let reply = try await LLMRuntime.shared.generateCoworkerReply(request, provider: provider)
            print("[model-only-replay] raw \(reply.action) \(reply.message) after: \(request.validationFeedback ?? "-")")
            return reply
        }
    }

    @Test("Replay a recorded model request without any desktop action")
    func modelOnly() async throws {
        let root = URL(fileURLWithPath: try #require(ProcessInfo.processInfo.environment["CLEMII_REPLAY_DIRECTORY"]))
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        let snapshot = try decoder.decode(CoworkerReplaySnapshot.self, from: Data(contentsOf: root.appendingPathComponent("replay.json")))
        let image = snapshot.hasScreenshot ? try Data(contentsOf: root.appendingPathComponent("model-screen.png")) : nil
        let provider = try #require(LLMProvider(rawValue: snapshot.provider))
        let reply = try await Model(provider: provider).validatedResponse(to: snapshot.input(screenshot: image))
        print("[model-only-replay] \(reply)")
    }

    /// Every recorded step in the folders, one line for each: what was chosen, and how long it took.
    @Test("What the model chooses for each recorded step", .enabled(if: ProcessInfo.processInfo.environment["CLEMII_REPLAY_LIST"] != nil))
    func choices() async throws {
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        for folder in try #require(ProcessInfo.processInfo.environment["CLEMII_REPLAY_DIRECTORY"]).split(separator: ":") {
            for file in try FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: String(folder)), includingPropertiesForKeys: nil).sorted(by: { $0.path < $1.path }) where file.pathExtension == "json" {
                let snapshot = try decoder.decode(CoworkerReplaySnapshot.self, from: Data(contentsOf: file))
                guard !snapshot.hasScreenshot, let provider = LLMProvider(rawValue: snapshot.provider) else { continue }
                let input = try snapshot.input(screenshot: nil), began = Date()
                var reply: CoworkerReply?
                do { reply = try await Model(provider: provider).validatedResponse(to: input) } catch { print("[choice-error] \(error)") }
                let label = input.observation.elements.first { $0.id == reply?.target }?.label ?? "-"
                print("[choice] \(folder.split(separator: "/").last ?? "")/\(file.lastPathComponent) | \(reply?.action.rawValue ?? "none") | \(label.prefix(50)) | \(reply?.action == .answer ? reply!.message : String(reply?.content.prefix(70) ?? "")) | more \(reply?.more == true) | then \(reply?.then.map { "\($0.action.rawValue) \($0.label)=\($0.content)" } ?? []) | \(input.prompt.count) | \(String(format: "%.1f", Date().timeIntervalSince(began)))")
            }
        }
    }

    /// Every recorded step in a folder, read whole and read with the instructions remembered.
    @Test("Remembering the instructions changes the time and not the answer", .enabled(if: ProcessInfo.processInfo.environment["CLEMII_REPLAY_COMPARE"] != nil))
    func remembering() async throws {
        let root = URL(fileURLWithPath: try #require(ProcessInfo.processInfo.environment["CLEMII_REPLAY_DIRECTORY"]))
        let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
        var same = 0, all = 0
        for file in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).sorted(by: { $0.path < $1.path }) where file.pathExtension == "json" {
            let snapshot = try decoder.decode(CoworkerReplaySnapshot.self, from: Data(contentsOf: file))
            guard !snapshot.hasScreenshot, let provider = LLMProvider(rawValue: snapshot.provider) else { continue }
            let input = try snapshot.input(screenshot: nil)
            var replies: [CoworkerReply?] = [], times: [Double] = []
            for forgets in ["1", "0"] {
                setenv("CLEMII_FORGET_PROMPT", forgets, 1)
                let began = Date()
                replies.append(try? await LLMRuntime.shared.generateCoworkerReply(input, provider: provider))
                times.append(Date().timeIntervalSince(began))
            }
            all += 1; same += replies[0] == replies[1] ? 1 : 0
            print("[remember] \(file.lastPathComponent) same=\(replies[0] == replies[1]) whole=\(String(format: "%.1f", times[0]))s remembered=\(String(format: "%.1f", times[1]))s \(replies[0]?.action.rawValue ?? "-")/\(replies[1]?.action.rawValue ?? "-") \(replies.map { "\($0?.target ?? -1) \($0?.content ?? "") then=\(($0?.then ?? []).map { "\($0.action.rawValue):\($0.label):\($0.content)" })\($0?.more == true ? "+" : "")" }) \(replies[1]?.message.prefix(80) ?? "")")
        }
        print("[remember] same \(same) of \(all)")
        #expect(all > 0)
    }
}
#endif
