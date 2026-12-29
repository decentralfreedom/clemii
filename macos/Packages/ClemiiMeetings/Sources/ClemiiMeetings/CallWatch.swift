import AppKit
import CoreAudio

/// A program people hold calls in. Browsers count: Meet and others live there.
public struct CallApp: Hashable, Sendable {
    public let id: String, name: String

    /// Only programs from this list are asked about. Much else holds the microphone, some of it for
    /// hours: dictation, Siri, remote desktops, recorders.
    static let known: [CallApp] = [
        ("us.zoom", "Zoom"), ("com.microsoft.teams2", "Teams"), ("com.microsoft.teams", "Teams"),
        ("com.apple.FaceTime", "FaceTime"), ("com.apple.avconferenced", "FaceTime"),
        ("com.tinyspeck.slackmacgap", "Slack"), ("com.hnc.Discord", "Discord"), ("net.whatsapp.WhatsApp", "WhatsApp"),
        ("com.cisco.webexmeetingsapp", "Webex"), ("com.webex.meetingmanager", "Webex"), ("Cisco-Systems.Spark", "Webex"),
        ("com.apple.Safari", "Safari"), ("com.google.Chrome", "Chrome"), ("com.microsoft.edgemac", "Edge"),
        ("com.brave.Browser", "Brave"), ("company.thebrowser.Browser", "Arc"), ("company.thebrowser.dia", "Dia"),
        ("org.mozilla.firefox", "Firefox"), ("com.vivaldi.Vivaldi", "Vivaldi"), ("com.operasoftware.Opera", "Opera"),
    ].map { CallApp(id: $0.0, name: $0.1) }

    /// The names people know them by.
    public static var names: Set<String> { Set(known.map(\.name)) }

    /// The program a process belongs to: calls run in helpers such as `com.google.Chrome.helper`.
    static func of(_ bundleID: String) -> CallApp? {
        let id = bundleID.lowercased()
        guard let app = known.first(where: { id == $0.id.lowercased() || id.hasPrefix($0.id.lowercased() + ".") }) else { return nil }
        // Several programs of one maker are one: the answer "never" is kept for all of them.
        return known.first { $0.name == app.name }
    }
}

/// Decides from what programs do with sound when a call begins and when it is over.
struct CallWatch {
    enum Change: Equatable, Sendable { case began(CallApp), over(CallApp) }

    /// Looks in a row, two seconds apart: a call listens and plays. A voice message only listens,
    /// a film only plays.
    static let beginning = 3
    /// Programs let go of sound for a moment when a device changes, and of the microphone alone when
    /// muted. Only this long without either is the end.
    static let ending = 5

    private var counts: [CallApp: (sure: Int, quiet: Int, running: Bool)] = [:]
    var running: [CallApp] { counts.filter(\.value.running).keys.sorted { $0.name < $1.name } }

    mutating func see(listening: Set<CallApp>, playing: Set<CallApp>) -> [Change] {
        var changes: [Change] = []
        for app in Set(counts.keys).union(listening).sorted(by: { $0.name < $1.name }) {
            var count = counts[app] ?? (0, 0, false)
            let listens = listening.contains(app), plays = playing.contains(app)
            count.sure = listens && plays ? count.sure + 1 : 0
            count.quiet = listens || plays ? 0 : count.quiet + 1
            if !count.running, count.sure >= Self.beginning { count.running = true; changes.append(.began(app)) }
            if count.running, count.quiet >= Self.ending { count.running = false; changes.append(.over(app)) }
            counts[app] = count.running || listens ? count : nil
        }
        return changes
    }
}

/// Looks for calls all the time. It asks macOS which programs use sound, never what is heard.
@MainActor
public final class CallWatcher {
    private let began: (CallApp) -> Void, over: (CallApp) -> Void
    private var watch = CallWatch(), task: Task<Void, Never>?

    public init(began: @escaping (CallApp) -> Void, over: @escaping (CallApp) -> Void) {
        self.began = began
        self.over = over
    }

    /// Programs in a call right now.
    public var running: [CallApp] { watch.running }

    public func start() {
        guard task == nil else { return }
        task = Task.detached(priority: .utility) { [weak self] in
            while !Task.isCancelled {
                let (listening, playing) = Self.look()
                await self?.see(listening, playing)
                try? await Task.sleep(for: .seconds(2), tolerance: .milliseconds(500))
            }
        }
    }

    public func stop() {
        task?.cancel()
        task = nil
    }

    private func see(_ listening: Set<CallApp>, _ playing: Set<CallApp>) {
        for change in watch.see(listening: listening, playing: playing) {
            switch change {
            case .began(let app): began(app)
            case .over(let app): over(app)
            }
        }
    }

    nonisolated static func look() -> (listening: Set<CallApp>, playing: Set<CallApp>) {
        var listening: Set<CallApp> = [], playing: Set<CallApp> = []
        for process in Sound.list(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList) {
            // Nearly every program is silent: ask for its name only if not.
            let listens = Sound.value(process, kAudioProcessPropertyIsRunningInput, UInt32(0)) == 1
            let plays = Sound.value(process, kAudioProcessPropertyIsRunningOutput, UInt32(0)) == 1
            guard listens || plays, let app = app(process) else { continue }
            if listens { listening.insert(app) }
            if plays { playing.insert(app) }
        }
        return (listening, playing)
    }

    private nonisolated static func app(_ process: AudioObjectID) -> CallApp? {
        let pid = Sound.value(process, kAudioProcessPropertyPID, pid_t(-1))
        guard pid > 0, pid != getpid() else { return nil }
        let id = Sound.string(process, kAudioProcessPropertyBundleID)
        // Safari's sound comes from a helper that every program with a web page in it uses as well.
        guard id == "com.apple.WebKit.GPU" else { return CallApp.of(id) }
        guard let owner = responsible?(pid), owner != getpid() else { return nil }
        return NSRunningApplication(processIdentifier: owner)?.bundleIdentifier.flatMap(CallApp.of)
    }

    /// Which program macOS holds responsible for a helper. Not a documented call: without it, calls
    /// in Safari are not noticed and everything else works.
    private nonisolated static let responsible: (@convention(c) (pid_t) -> pid_t)? = {
        dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid").map { unsafeBitCast($0, to: (@convention(c) (pid_t) -> pid_t).self) }
    }()
}
