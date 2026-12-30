import SwiftUI

/// Orange means one thing: this is set, this is moving.
let ember = Color(red: 1, green: 0.54, blue: 0.11)
private let glow = Color(red: 1, green: 0.86, blue: 0.68)

// MARK: - Space

/// Orbit's room: stars, and the ring that closes while clemii learns. Entering Orbit is a flight through them.
struct SpaceScene: View {
    /// How far the download is; without one the orbits are shown.
    let amount: Double?, flight: Date, isPaused: Bool
    /// The middle of what happens, and how large it is drawn.
    let heart: CGPoint, scale: CGFloat
    @Environment(\.accessibilityReduceMotion) private var isStill

    private static let stars: [Stars.Star] = {
        var seed: UInt64 = 7
        func next() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 33) / Double(UInt32.max >> 1) }
        return (0..<260).map { _ in Stars.Star(x: next(), y: next(), size: 0.7 + pow(next(), 4) * 1.9, light: 0.25 + next() * 0.65) }
    }()
    private static let far = stars.filter { $0.size < 1.2 }, near = stars.filter { $0.size >= 1.2 }
    private static let long = 1.7
    /// How much of the way is still ahead. Fast from the first moment, braking softly.
    private func ahead(_ seconds: Double) -> Double { 2.6 * pow(1 - min(1, max(0, seconds) / Self.long), 3) }
    /// The flight that has begun to arrive, and the one that is over.
    @State private var arriving = Date.distantPast
    @State private var landed = Date.distantPast
    private var isOver: Bool { isStill || Date.now.timeIntervalSince(flight) > Self.long }

    // Drawn frame by frame only during the flight; everything else is painted once and moved by Core Animation.
    var body: some View {
        let isFlying = landed != flight && !isOver, isHere = arriving == flight || isOver
        ZStack {
            Color(red: 0.02, green: 0.022, blue: 0.035)
            Group {
                if isFlying { TimelineView(.animation(minimumInterval: 1 / 60, paused: isPaused)) { flying($0.date) } } else { Stars(far: Self.far, near: Self.near, moves: !isStill && !isPaused) }
            }
            .transition(.identity)
            Group {
                if let amount { ring(amount) } else { orbits.scaleEffect(isHere ? 1 : 0.04).opacity(isHere ? 1 : 0) }
            }
            .scaleEffect(scale).position(heart)
        }
        .task(id: flight) {
            guard !isOver else { (arriving, landed) = (flight, flight); return }
            withAnimation(.timingCurve(0.215, 0.61, 0.355, 1, duration: Self.long)) { arriving = flight }
            guard (try? await Task.sleep(for: .seconds(Self.long))) != nil else { return }
            landed = flight
        }
        .accessibilityHidden(true)
    }

    private func flying(_ date: Date) -> some View {
        let since = date.timeIntervalSince(flight)
        return Canvas { context, size in
            // The light of the last moment is still in the eye: fast stars are lines, one that has arrived is a dot.
            let here = ahead(since), before = ahead(since - 0.055)
            for (number, star) in Self.stars.enumerated() {
                // Each has its own distance. Whoever flies past begins again far away, and all end on their place.
                let end = 0.3 + Double(number % 53) / 53 * 0.5
                func away(_ way: Double) -> Double { 0.06 + (end - 0.06 + way).truncatingRemainder(dividingBy: 0.94) }
                let to = away(here), from = min(1, to + before - here)
                let x = star.x * size.width - heart.x, y = star.y * size.height - heart.y
                var path = Path()
                path.move(to: .init(x: heart.x + x * end / from, y: heart.y + y * end / from))
                path.addLine(to: .init(x: heart.x + x * end / to + 0.01, y: heart.y + y * end / to))
                context.stroke(path, with: .color(.white.opacity(star.light * min(1, (1 - to) * 5))), style: .init(lineWidth: star.size * min(2.2, max(1, end / to)), lineCap: .round))
            }
        }
    }

    /// The orbits around what clemii does, seen from the side.
    private static let rounds = [Round(radius: 320, flat: 0.276, tilt: -14, moon: 14, pace: 16, start: 0), Round(radius: 450, flat: 0.276, tilt: -14, moon: 10, pace: 9, start: 140), Round(radius: 620, flat: 0.276, tilt: -14, moon: 12, pace: 5, start: 280)]
    private var orbits: some View {
        ZStack {
            Ellipse().fill(RadialGradient(colors: [ember.opacity(0.2), .clear], center: .center, startRadius: 40, endRadius: 330)).frame(width: 760, height: 620)
            Canvas { context, size in
                for (number, round) in Self.rounds.enumerated() { round.draw(in: context, size, line: number == 0 ? 1.5 : 1, color: number == 0 ? ember.opacity(0.55) : .white.opacity(0.13)) }
            }
            .frame(width: 1280, height: 760)
            moons(Self.rounds)
        }
        .frame(width: 10, height: 10)
    }
    private func moons(_ rounds: [Round]) -> some View {
        Moons(moons: rounds.enumerated().map { number, round in
            .init(size: round.moon, color: number == 0 && rounds.count > 1 ? NSColor(glow) : .white, seconds: 360 / round.pace, way: (0...90).map { round.place(Double($0) * 4) })
        }, moves: !isStill && !isPaused)
    }

    /// A circle seen from the side, with something small going round on it.
    private struct Round {
        let radius, flat, tilt, moon, pace, start: Double
        func place(_ degrees: Double) -> CGPoint {
            let angle = (degrees + start) * .pi / 180, turn = tilt * .pi / 180, x = cos(angle) * radius, y = sin(angle) * radius * flat
            return CGPoint(x: x * cos(turn) - y * sin(turn), y: x * sin(turn) + y * cos(turn))
        }
        func draw(in context: GraphicsContext, _ size: CGSize, line: Double, color: Color) {
            var context = context
            context.translateBy(x: size.width / 2, y: size.height / 2)
            context.rotate(by: .degrees(tilt))
            context.stroke(Path(ellipseIn: CGRect(x: -radius, y: -radius * flat, width: radius * 2, height: radius * 2 * flat)), with: .color(color), lineWidth: line)
        }
    }

    private static let ringway = Round(radius: 185, flat: 0.24, tilt: -16, moon: 9, pace: 26, start: 0)
    private func ring(_ amount: Double) -> some View {
        ZStack {
            Canvas { Self.ringway.draw(in: $0, $1, line: 1, color: .white.opacity(0.22)) }.frame(width: 420, height: 260)
            Circle().stroke(.white.opacity(0.14), lineWidth: 2).frame(width: 232, height: 232)
            // Light in three soft steps: a real blur would be worked out again in every frame.
            ForEach([20.0, 12, 7, 3], id: \.self) { wide in
                Circle().trim(from: 0, to: amount).stroke(wide == 3 ? glow : ember.opacity(0.1 + (20 - wide) * 0.012), style: .init(lineWidth: wide, lineCap: .round))
                    .rotationEffect(.degrees(-90)).frame(width: 232, height: 232)
            }
            moons([Self.ringway])
        }
    }
}

// MARK: - Air

/// Air that rises: Updraft's own room. It blows harder while you talk.
struct AirScene: View {
    let isStrong: Bool, isPaused: Bool
    @Environment(\.accessibilityReduceMotion) private var isStill
    var body: some View {
        RisingAir(moves: !isStill && !isPaused)
        .opacity(isStrong ? 1 : 0.5).accessibilityHidden(true)
    }
}

// MARK: - Updraft

/// The very words that were said fly together into the text. What nobody needs blows away.
struct UpdraftScene: View {
    let progress: Double, said: Int
    struct Word { let text: String; let rough: Spot?, final: Spot?; let at: Double }
    struct Spot: Equatable { let line: Int, order: Int; var isTight = false }
    static let words: [Word] = [
        .init(text: "uh,", rough: .init(line: 0, order: 0), final: nil, at: 0.08),
        .init(text: "tell", rough: .init(line: 0, order: 1), final: nil, at: 0.16),
        .init(text: "Tom", rough: .init(line: 0, order: 2), final: .init(line: 0, order: 1), at: 0.34),
        .init(text: "I\u{2019}m,", rough: .init(line: 1, order: 0), final: .init(line: 1, order: 0), at: 0.46),
        .init(text: "like,", rough: .init(line: 1, order: 1), final: nil, at: 0.24),
        .init(text: "ten", rough: .init(line: 2, order: 0), final: .init(line: 1, order: 1), at: 0.52),
        .init(text: "minutes", rough: .init(line: 2, order: 1), final: .init(line: 1, order: 2), at: 0.58),
        .init(text: "late", rough: .init(line: 2, order: 2), final: .init(line: 1, order: 3), at: 0.64),
        .init(text: "Hi", rough: nil, final: .init(line: 0, order: 0), at: 0.36),
        .init(text: ",", rough: nil, final: .init(line: 0, order: 2, isTight: true), at: 0.38),
        .init(text: ".", rough: nil, final: .init(line: 1, order: 4, isTight: true), at: 0.68),
        .init(text: "See", rough: nil, final: .init(line: 2, order: 0), at: 0.78),
        .init(text: "you", rough: nil, final: .init(line: 2, order: 1), at: 0.84),
        .init(text: "soon!", rough: nil, final: .init(line: 2, order: 2), at: 0.9),
    ]
    /// The moments at which something changes. Between them nothing has to be worked out.
    static let steps = ([0.041, 0.98, 1] + words.map(\.at)).sorted()
    private var hasPaper: Bool { progress > 0.04 }

    var body: some View {
        ZStack {
            Color.clear.modifier(Paper(radius: 26)).frame(width: 372, height: 236).scaleEffect(hasPaper ? 1 : 0.8).opacity(hasPaper ? 1 : 0)
            ZStack(alignment: .leading) {
                ForEach(Array(Self.words.enumerated()), id: \.offset) { number, word in
                    let isFinal = progress >= word.at, isThere = isFinal ? word.final != nil : word.rough != nil && number < said
                    // "I'm," loses its comma on the way.
                    Text(number == 3 && isFinal ? "I\u{2019}m" : word.text)
                        .font(.system(size: 28, weight: isFinal ? .medium : .regular)).fixedSize()
                        .foregroundStyle(isFinal ? .primary : .secondary)
                        // Place, size and light are moved by the graphics card; a blur would be worked out in every frame.
                        .opacity(isThere ? 1 : 0)
                        .offset(y: isThere ? 0 : word.final == nil && isFinal ? -46 : 22)
                        .scaleEffect(isThere ? 1 : 0.8)
                        .rotationEffect(.degrees(isFinal ? 0 : [-3, 2, -2, 3, -3, 2, -2, 3][min(number, 7)]))
                        .offset(isFinal ? Self.places[number].final : Self.places[number].rough)
                }
            }
            .frame(width: Self.wide, alignment: .leading)
        }
        .accessibilityHidden(true)
    }
}

extension UpdraftScene {
    private static let wide: CGFloat = 460
    /// Two places for every word: where it was said and where it is written. They never change, so they are worked out once.
    private static let places: [(rough: CGSize, final: CGSize)] = {
        func widths(_ weight: NSFont.Weight) -> [CGFloat] {
            words.map { ($0.text as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 28, weight: weight)]).width }
        }
        func all(_ spot: (Word) -> Spot?, _ widths: [CGFloat], spacing: CGFloat, height: CGFloat, left: CGFloat?) -> [Int: CGSize] {
            var out: [Int: CGSize] = [:]
            for line in 0..<3 {
                let own = words.indices.filter { spot(words[$0])?.line == line }.sorted { spot(words[$0])!.order < spot(words[$1])!.order }
                func gap(_ index: Int) -> CGFloat { index == own.first || spot(words[index])!.isTight ? 0 : spacing }
                var x = left ?? (wide - own.reduce(0) { $0 + widths[$1] + gap($1) }) / 2
                for index in own {
                    x += gap(index)
                    out[index] = CGSize(width: x, height: CGFloat(line - 1) * height)
                    x += widths[index]
                }
            }
            return out
        }
        var medium = widths(.medium)
        // "I'm," loses its comma on the way.
        medium[3] = ("I\u{2019}m" as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 28, weight: .medium)]).width
        let rough = all(\.rough, widths(.regular), spacing: 18, height: 66, left: nil), final = all(\.final, medium, spacing: 7, height: 52, left: (wide - 372) / 2 + 40)
        return words.indices.map { (rough[$0] ?? final[$0] ?? .zero, final[$0] ?? rough[$0] ?? .zero) }
    }()
}

// MARK: - Orbit

/// What was asked for happens in the window below. Only what clemii can do today: open an app at once,
/// without any model, and search a page before your eyes with its own pointer.
struct OrbitScene: View {
    let progress: Double, said: Int, example: AIPlaceModel.Example
    private var request: [String] { example == .instant ? ["\u{201C}Open", "System", "Settings\u{201D}"] : ["\u{201C}Find", "me", "a", "train", "to", "Berlin\u{201D}"] }
    private static let rows = [("09:04", "Direct, 4 h 2 min"), ("10:31", "One change"), ("12:04", "Direct, 3 h 58 min")]
    static let letters = (1...16).map { 0.3001 + 0.25 * Double($0) / 16 }
    static func steps(_ example: AIPlaceModel.Example) -> [Double] { example == .instant ? [0.051, 1] : ([0.1, 0.24, 0.62, 0.7, 0.78, 0.86, 0.97, 1] + letters).sorted() }
    private static let settingsIcon = NSWorkspace.shared.icon(forFile: "/System/Applications/System Settings.app")
    private var typed: String { String("Trains to Berlin".prefix(Int(max(0, min(1, (progress - 0.3) / 0.25)) * 16))) }

    var body: some View {
        VStack(spacing: 20) {
            VStack(spacing: 6) {
                // Without it the sentence reads as if clemii were asking for something.
                Text("Say, for example").font(.system(size: 15)).foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    ForEach(Array(request.enumerated()), id: \.offset) { number, word in
                        Text(word).opacity(number < said ? 1 : 0).offset(y: number < said ? 0 : 14)
                    }
                }
                .id(example).transition(.opacity)
                .font(.system(size: 28, weight: .medium)).frame(height: 40)
            }
            ZStack {
                if example == .instant { settings.transition(.opacity) } else { search.transition(.opacity) }
            }
            .frame(width: 416, height: 224)
        }
        .accessibilityHidden(true)
    }

    /// The real System Settings, there the moment you stop talking.
    private var settings: some View {
        let isHere = progress > 0.05
        return window {
            VStack(spacing: 12) {
                Image(nsImage: Self.settingsIcon).resizable().frame(width: 84, height: 84)
                Text("System Settings").font(.system(size: 16, weight: .medium))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, 14)
        }
        .scaleEffect(isHere ? 1 : 0.7).opacity(isHere ? 1 : 0)
    }

    private var search: some View {
        window {
            HStack(spacing: 9) { Image(systemName: "magnifyingglass").foregroundStyle(.secondary); Text(typed) }
                .font(.system(size: 16)).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).frame(height: 38).background(.quaternary, in: .capsule).padding(.bottom, 10)
            ForEach(0..<3) { number in
                HStack(spacing: 14) {
                    if progress >= 0.7 + Double(number) * 0.08 {
                        Group { Text(Self.rows[number].0).fontWeight(.semibold).monospacedDigit(); Text(Self.rows[number].1).foregroundStyle(.secondary) }.transition(.opacity)
                    } else { Capsule().fill(.quaternary).frame(width: [210, 160, 230][number], height: 9).transition(.opacity) }
                    Spacer()
                }
                .font(.system(size: 15)).padding(.horizontal, 12).frame(height: 34)
            }
        }
        .overlay(alignment: .topLeading) { pointer }
        .overlay(alignment: .bottom) {
            if progress >= 0.97 {
                Text("Here are your trains.").font(.system(size: 15, weight: .medium)).foregroundStyle(.white).fixedSize()
                    .padding(.horizontal, 16).frame(height: 38).background(.blue, in: .capsule).shadow(color: .black.opacity(0.18), radius: 10, y: 5)
                    .offset(y: 17).transition(.scale(scale: 0.6).combined(with: .opacity))
            }
        }
    }

    /// clemii's pointer is blue and carries its name, so nobody takes it for their own.
    private var pointer: some View {
        let place: CGPoint = progress >= 0.62 ? .init(x: 330, y: 150) : progress >= 0.1 ? .init(x: 236, y: 56) : .init(x: 340, y: 176), clicks = progress >= 0.24 ? 1 : 0
        return ZStack(alignment: .topLeading) {
            Circle().stroke(.blue, lineWidth: 3).frame(width: 44, height: 44)
                .keyframeAnimator(initialValue: 1.0, trigger: clicks) { $0.scaleEffect(0.2 + $1).opacity(clicks == 0 ? 0 : 1 - $1) } keyframes: { _ in
                    MoveKeyframe(0); CubicKeyframe(1, duration: 0.55)
                }
                .offset(x: -15, y: -18)
            OrbitPointer()
        }
        .offset(x: place.x, y: place.y).animation(.spring(duration: 0.9, bounce: 0.12), value: place)
    }

    private func window(@ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) { ForEach([Color.red, .yellow, .green], id: \.self) { Circle().fill($0.opacity(0.75)).frame(width: 10, height: 10) } }.padding(.bottom, 14)
            content()
        }
        .padding(18).frame(width: 416, height: 224, alignment: .topLeading).modifier(Paper(radius: 22))
    }
}

/// The white sheet everything is shown on.
struct Paper: ViewModifier {
    let radius: CGFloat
    func body(content: Content) -> some View {
        content.background {
            RoundedRectangle(cornerRadius: radius, style: .continuous).fill(Color(nsColor: .textBackgroundColor)).shadow(color: .black.opacity(0.12), radius: 26, y: 12)
        }
        .overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.separator.opacity(0.6)) }
    }
}

// MARK: - The voice

/// One loudspeaker, like a small radio. The holes move while it speaks.
struct SpeakerScene: View {
    let voice: CoworkerVoiceChoice, isSpeaking: Bool
    @Environment(\.accessibilityReduceMotion) private var isStill
    private var pitch: Double { Double(CoworkerVoiceChoice.allCases.firstIndex(of: voice) ?? 0) }
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 60, paused: isStill || !isSpeaking)) { time in
            let now = time.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10_000)
            Canvas { context, size in
                let heart = CGPoint(x: size.width / 2, y: size.height / 2)
                for ring in 0..<8 {
                    let away = Double(ring) * 11.4, count = ring == 0 ? 1 : ring * 6
                    // A wave runs outwards; a higher voice has shorter waves.
                    let talk = 0.55 + 0.45 * sin(now * 1.7) * sin(now * 4.3 + pitch), wave = 0.5 + 0.5 * sin(now * (9 - pitch) - Double(ring) * (1.25 - pitch * 0.2))
                    let dot = 2.3 + (isSpeaking && !isStill ? wave * talk * 2.1 : 0.5)
                    for number in 0..<count {
                        let angle = Double(number) / Double(count) * 2 * .pi
                        context.fill(Path(ellipseIn: CGRect(x: heart.x + cos(angle) * away - dot, y: heart.y + sin(angle) * away - dot, width: dot * 2, height: dot * 2)), with: .color(.primary.opacity(0.72)))
                    }
                }
            }
        }
        .frame(width: 212, height: 212)
        .background { Circle().fill(Color(nsColor: .textBackgroundColor)).shadow(color: .black.opacity(0.14), radius: 24, y: 12) }
        .overlay { Circle().strokeBorder(.separator.opacity(0.7)) }
        .accessibilityHidden(true)
    }
}

/// One slide, a few stops, one orange dot.
struct StopSlide<Item: Hashable>: View {
    let name: String, items: [Item], label: (Item) -> String
    @Binding var chosen: Item
    var step: CGFloat = 92
    private var number: Int { items.firstIndex(of: chosen) ?? 0 }
    private func offset(_ index: Int) -> CGFloat { (CGFloat(index) - CGFloat(items.count - 1) / 2) * step }
    private func choose(_ next: Item) { if next != chosen { withAnimation(.spring(duration: 0.35, bounce: 0.2)) { chosen = next } } }
    var body: some View {
        VStack(spacing: 9) {
            ZStack {
                Capsule().fill(.quaternary)
                ForEach(items.indices, id: \.self) { Circle().fill(.tertiary).frame(width: 5, height: 5).offset(x: offset($0)) }
                Circle().fill(.white).frame(width: 28, height: 28).shadow(color: .black.opacity(0.28), radius: 3, y: 1.5)
                    .overlay { Circle().fill(ember).frame(width: 8, height: 8) }.offset(x: offset(number))
            }
            .frame(width: step * CGFloat(items.count - 1) + 34, height: 34).contentShape(.rect)
            .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .local).onChanged { choose(items[min(items.count - 1, max(0, Int((($0.location.x - 17) / step).rounded())))]) })
            HStack(spacing: 0) {
                ForEach(items, id: \.self) { next in
                    Text(label(next)).font(.system(size: 13, weight: next == chosen ? .semibold : .regular)).foregroundStyle(next == chosen ? .primary : .secondary).frame(width: step)
                        .contentShape(.rect).onTapGesture { choose(next) }
                }
            }
        }
        .focusable().onMoveCommand { direction in
            if direction == .left, number > 0 { choose(items[number - 1]) }
            if direction == .right, number < items.count - 1 { choose(items[number + 1]) }
        }
        .accessibilityRepresentation { Picker(name, selection: $chosen) { ForEach(items, id: \.self) { Text(label($0)).tag($0) } } }
    }
}

// MARK: - The brothers

/// Pictures that are unpacked once and in the size they are shown in, not while something moves.
enum Pictures {
    nonisolated static func unpacked(_ url: URL, longest: Int = 1000) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceShouldCacheImmediately: true,
                                                               kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: longest] as CFDictionary)
    }
    @MainActor static func ready(_ names: [String], prefix: String) -> [String: NSImage] {
        names.reduce(into: [:]) { all, name in
            guard let url = Bundle.main.url(forResource: prefix + name, withExtension: "webp"), let image = unpacked(url) else { return }
            all[name] = NSImage(cgImage: image, size: NSSize(width: image.width, height: image.height))
        }
    }
}

extension Brother {
    @MainActor private static let suits: [String: NSImage] = Pictures.ready(["float-big", "float-little", "cheer-big", "cheer-little"], prefix: "space-")
    /// In space they wear their suits; the picture has air round the figure.
    @MainActor func suit(isCheering: Bool) -> NSImage? { Self.suits["\(isCheering ? "cheer" : "float")-\(self == .big ? "big" : "little")"] }
}

/// They stand on both sides of what happens, lean in while you talk and jump when it is done.
struct AIBrother: View {
    let brother: Brother
    let model: AIPlaceModel
    @Environment(\.accessibilityReduceMotion) private var isStill
    private var isWaving: Bool { model.stage == .learning ? model.amount >= 1 : model.progress >= 0.98 && model.stage != .allow && model.stage != .voice }
    private var place: (x: CGFloat, y: CGFloat, height: CGFloat) {
        if model.stage == .learning { return brother == .big ? (142, 250, 250) : (718, 348, 216) }
        let nearer: CGFloat = model.isListening ? 14 : 0
        return brother == .big ? (118 + nearer, 268, 218) : (742 - nearer, 280, 188)
    }
    var body: some View {
        let place = place, side: Double = brother == .big ? 1 : -1, floats = model.isDark, moves = !isStill && model.isSeen
        Drifting(way: .init(rise: moves ? 6 : 0, rising: brother == .big ? 2.4 : 1.9, lean: moves && floats ? 13 : 0, leaning: brother == .big ? 7 : 5.5, middle: floats ? -6 * side : 0)) { ZStack {
            ForEach([false, true], id: \.self) { waving in
                if let suit = brother.suit(isCheering: waving) {
                    Image(nsImage: suit).resizable().interpolation(.high).frame(width: 390, height: 390).opacity(floats && waving == isWaving ? 1 : 0)
                }
                if let image = brother.picture(waving ? .waving : .listening) {
                    Image(nsImage: image).resizable().interpolation(.high).scaledToFit().frame(height: 320).opacity(!floats && waving == isWaving ? 1 : 0)
                }
            }
        }
        .animation(.smooth(duration: 0.3), value: isWaving).animation(.smooth(duration: 0.8), value: floats)
        .frame(width: 390, height: 390) }
        .frame(width: 390, height: 390).padding(.vertical, -35)
        .rotationEffect(.degrees(model.isListening ? 8 * side : 0), anchor: .bottom)
        .keyframeAnimator(initialValue: CGFloat.zero, trigger: model.joy) { $0.offset(y: isStill ? 0 : $1) } keyframes: { _ in
            CubicKeyframe(-46, duration: 0.24)
            SpringKeyframe(0, duration: 0.55, spring: .bouncy)
        }
        .saturation(model.hasFailed && model.stage == .learning ? 0.35 : 1)
        // Drawn smaller, not laid out again: size and place stay together in flight.
        .scaleEffect(place.height / 320)
        .position(x: place.x, y: place.y)
        .accessibilityHidden(true)
    }
}
