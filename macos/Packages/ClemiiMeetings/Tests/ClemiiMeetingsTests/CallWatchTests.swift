import Testing
@testable import ClemiiMeetings

@Suite struct CallWatchTests {
    private let zoom = CallApp.of("us.zoom.xos")!, chrome = CallApp.of("com.google.Chrome")!

    @Test(arguments: [
        ("us.zoom.CptHost", "Zoom"), ("com.google.Chrome.helper.Renderer", "Chrome"), ("com.microsoft.teams2.modulehost", "Teams"),
        ("com.apple.avconferenced", "FaceTime"), ("com.hnc.Discord.helper", "Discord"), ("Cisco-Systems.Spark", "Webex"),
        ("us.zoomify.app", nil), ("com.apple.CoreSpeech", nil), ("com.apple.WebKit.GPU", nil), ("com.microsoft.teamsfake", nil), ("", nil),
    ]) func namesTheProgram(_ id: String, _ name: String?) { #expect(CallApp.of(id)?.name == name) }

    /// Each letter is one look: l listens, p plays, b both, - nothing.
    private func run(_ looks: String) -> String {
        var watch = CallWatch()
        return looks.enumerated().reduce(into: "") { out, look in
            let changes = watch.see(listening: "lb".contains(look.element) ? [zoom] : [], playing: "pb".contains(look.element) ? [zoom] : [])
            for change in changes { out += "\(change == .began(zoom) ? "began" : "over")@\(look.offset) " }
        }
    }

    @Test(arguments: [
        ("bbbbb", "began@2 "), ("llllllll", ""), ("pppppppp", ""), ("bb-bb-bb", ""),
        ("bbb----b", "began@2 "),  // a device changed
        ("bbbpppppppppb", "began@2 "),  // muted
        ("bbb-----", "began@2 over@7 "), ("bbb-----bbb", "began@2 over@7 began@10 "),
    ]) func knowsWhenACallBeginsAndEnds(_ looks: String, _ expected: String) { #expect(run(looks) == expected) }

    @Test func keepsTwoProgramsApart() {
        var watch = CallWatch()
        for _ in 0..<3 { _ = watch.see(listening: [zoom], playing: [zoom, chrome]) }
        #expect(watch.running == [zoom])
    }

    @Test func asksTheSystem() { _ = CallWatcher.look() }
}
