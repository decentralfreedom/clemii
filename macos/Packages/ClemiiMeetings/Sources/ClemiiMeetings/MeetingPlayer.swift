import AVFoundation

/// Plays the sound of a meeting; the microphone and the call are two files heard as one.
@MainActor
final class MeetingPlayer {
    private var player: AVPlayer?
    private(set) var seconds = 0.0
    private var end: (any NSObjectProtocol)?
    var onEnd: (() -> Void)?

    var isReady: Bool { player != nil }
    var isPlaying: Bool { (player?.rate ?? 0) > 0 }
    var time: Double { player.map { $0.currentTime().seconds } ?? 0 }

    func load(_ files: [URL]) async {
        let whole = AVMutableComposition()
        var levels: [AVMutableAudioMixInputParameters] = []
        for file in files {
            let asset = AVURLAsset(url: file)
            guard let track = try? await asset.loadTracks(withMediaType: .audio).first, let range = try? await track.load(.timeRange),
                  let into = whole.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            try? into.insertTimeRange(range, of: track, at: .zero)
            let level = AVMutableAudioMixInputParameters(track: into)
            level.setVolume(await Task.detached { PlayLevel.factor(file) }.value, at: .zero)
            levels.append(level)
        }
        guard !whole.tracks.isEmpty else { return }
        seconds = whole.duration.seconds
        let item = AVPlayerItem(asset: whole)
        let mix = AVMutableAudioMix()
        mix.inputParameters = levels
        item.audioMix = mix
        player = AVPlayer(playerItem: item)
        end = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.onEnd?() }
        }
    }

    func play() { player?.play() }
    func pause() { player?.pause() }
    func seek(_ seconds: Double) { player?.seek(to: CMTime(seconds: max(0, seconds), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) }
    func close() {
        pause()
        if let end { NotificationCenter.default.removeObserver(end) }
        player = nil
    }
}
