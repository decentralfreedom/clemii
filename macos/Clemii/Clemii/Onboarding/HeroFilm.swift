import AVFoundation
import AppKit
import SwiftUI

/// The website's hero, filmed (webapp/apps/web: bun scripts/generate-hero-film.ts): the globe
/// swells into place, clemii and his big brother come out of it and greet, then fly their rounds.
/// The film has an alpha channel, so it plays over the window's own background, and starts again
/// with the greeting when it ends. People who ask for less motion see the brothers in calm flight.
struct HeroFilm: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isStill: Bool {
        reduceMotion || ProcessInfo.processInfo.arguments.contains("--onboarding-ui-test")
            || TestHost.isActive
    }

    var body: some View {
        if isStill {
            if let url = Bundle.main.url(forResource: "clemii-hero", withExtension: "png"), let still = NSImage(contentsOf: url) {
                Image(nsImage: still).resizable().scaledToFit()
            }
        } else {
            HeroFilmPlayer()
        }
    }
}

private struct HeroFilmPlayer: NSViewRepresentable {
    func makeNSView(context: Context) -> HeroFilmView { HeroFilmView() }
    func updateNSView(_ view: HeroFilmView, context: Context) {}
    static func dismantleNSView(_ view: HeroFilmView, coordinator: ()) { view.stop() }
}

final class HeroFilmView: NSView {
    private let player = AVPlayer()
    private var ended: NSObjectProtocol?

    override init(frame: NSRect) {
        super.init(frame: frame)
        let film = AVPlayerLayer(player: player)
        film.videoGravity = .resizeAspect
        film.backgroundColor = .clear
        layer = film
        wantsLayer = true
        guard let url = Bundle.main.url(forResource: "clemii-hero", withExtension: "mov") else { return }
        let item = AVPlayerItem(url: url)
        player.replaceCurrentItem(with: item)
        player.isMuted = true
        player.actionAtItemEnd = .none
        ended = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.player.seek(to: .zero)
                self?.player.play()
            }
        }
        player.play()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func stop() {
        player.pause()
        if let ended { NotificationCenter.default.removeObserver(ended) }
        ended = nil
    }
}
