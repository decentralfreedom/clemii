import AppKit
import SwiftUI

/// Every screen of the first run. The two brothers are on all of them and fly from one to the next,
/// so it feels like one place and not like five pages.
struct OnboardingView: View {
    static let size = NSSize(width: 860, height: 680)
    @ObservedObject var flow: OnboardingFlowModel

    private var isOneMoreThing: Bool { flow.page == .verified && !flow.isRevealed }
    /// One screen has scenes below its title and one has nothing else; all others have a picture above it.
    private var titleTop: CGFloat { flow.page == .more ? 206 : isOneMoreThing ? 300 : 404 }

    var body: some View {
        ZStack(alignment: .top) {
            Color.clear
            if flow.page == .hello {
                HeroFilm().frame(width: 400, height: 400).padding(.top, 2)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
            ForEach(Brother.allCases, id: \.self) { BrotherView(brother: $0, page: flow.page, attempt: flow.attempt, isAway: isOneMoreThing) }
            picture.frame(width: 520, height: 320).padding(.top, 58)
            words
            controls
            if flow.page == .welcome { Signature(onEnd: flow.open).transition(.opacity) }
        }
        .task(id: flow.page) { if flow.page == .verified { await flow.reveal() } }
        .frame(width: Self.size.width, height: Self.size.height)
        .overlay(alignment: .topLeading) {
            if flow.page != .hello, flow.page != .welcome {
                Button(action: flow.goBack) { Image(systemName: "chevron.left").font(.system(size: 15, weight: .semibold)).frame(width: 32, height: 32).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Back")
                    .accessibilityIdentifier("clemii.onboarding.back")
                    .padding(.leading, 18).padding(.top, 42)
            }
        }
        .ignoresSafeArea()
    }

    @ViewBuilder private var picture: some View {
        switch flow.page {
        case .firstTry: Conversation(flow: flow).transition(.blurReplace)
        case .everywhere: SwitchPicture(isOn: flow.canType).offset(y: 68).transition(.blurReplace)
        case .verified where flow.isRevealed: SealPicture().transition(.scale(scale: 0.6).combined(with: .opacity))
        case .hello, .microphone, .more, .verified, .welcome: Color.clear
        }
    }

    private var words: some View {
        VStack(spacing: 12) {
            Text(flow.title).font(.system(size: 40, weight: .bold)).accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("clemii.onboarding.title")
                .id(flow.title).transition(.blurReplace)
            Text(flow.detail).font(.system(size: 17)).foregroundStyle(.secondary).frame(maxWidth: 460)
                .accessibilityIdentifier("clemii.onboarding.detail")
                .id(flow.detail).transition(.opacity)
            if flow.page == .more { MoreScenes().padding(.top, 6).transition(.opacity) }
        }
        .multilineTextAlignment(.center)
        .padding(.top, titleTop)
    }

    /// The button, the progress and the way past them share fixed places, so nothing jumps.
    private var controls: some View {
        VStack(spacing: 0) {
            ZStack {
                if let button = flow.button {
                    Button(action: flow.press) { Text(button).frame(width: 220) }
                        .buttonStyle(.borderedProminent).controlSize(.extraLarge).keyboardShortcut(.defaultAction)
                        .accessibilityIdentifier("clemii.onboarding.primary")
                        .transition(.opacity)
                } else if flow.page == .firstTry, case .preparing(let part) = flow.attempt {
                    ProgressView(value: part).frame(width: 220).accessibilityLabel("Getting ready")
                }
            }
            .frame(height: 44)
            ZStack {
                if flow.canSkip {
                    Button("Later", action: flow.skip).buttonStyle(.plain).foregroundStyle(.secondary)
                        .accessibilityIdentifier("clemii.onboarding.later")
                } else if flow.page == .more {
                    Toggle("Open clemii at login", isOn: $flow.openAtLogin).toggleStyle(.checkbox).foregroundStyle(.secondary)
                        .accessibilityIdentifier("clemii.onboarding.openAtLogin")
                }
            }
            .font(.system(size: 13))
            .frame(height: 52)
        }
        .padding(.top, 540)
    }
}

// MARK: - The brothers

private enum Brother: CaseIterable {
    case big, little

    enum Pose { case listening, waving }

    /// Both stand in one picture of the scene; this is where each of them is in it.
    @MainActor private static let pictures: [String: NSImage] = {
        let places = [
            "setup-listen-big": CGRect(x: 0, y: 0, width: 566, height: 663), "setup-listen-little": CGRect(x: 531, y: 81, width: 429, height: 574),
            "setup-wave-big": CGRect(x: 0, y: 0, width: 440, height: 639), "setup-wave-little": CGRect(x: 488, y: 76, width: 472, height: 555),
        ]
        return places.reduce(into: [:]) { pictures, place in
            guard let url = Bundle.main.url(forResource: place.key, withExtension: "webp"),
                  let whole = NSImage(contentsOf: url)?.cgImage(forProposedRect: nil, context: nil, hints: nil),
                  let own = whole.cropping(to: place.value) else { return }
            pictures[place.key] = NSImage(cgImage: own, size: place.value.size)
        }
    }()

    @MainActor func picture(_ pose: Pose) -> NSImage? { Self.pictures["setup-\(pose == .waving ? "wave" : "listen")-\(self == .big ? "big" : "little")"] }

    /// Where he is on a screen, and how tall.
    func place(on page: OnboardingFlowModel.Page) -> (x: CGFloat, y: CGFloat, height: CGFloat) {
        switch (page, self) {
        case (.hello, .big): (430, 290, 90)
        case (.hello, .little): (430, 120, 70)
        case (.microphone, .big): (331, 218, 331)
        case (.microphone, .little): (563, 236, 287)
        case (.firstTry, .big): (296, 326, 112)
        case (.firstTry, .little): (560, 331, 97)
        case (.everywhere, .big): (340, 170, 250)
        case (.everywhere, .little): (532, 186, 216)
        case (.verified, .big), (.welcome, .big): (334, 304, 164)
        case (.verified, .little), (.welcome, .little): (534, 311, 142)
        case (.more, .big): (376, 126, 146)
        case (.more, .little): (482, 133, 127)
        }
    }
}

/// One of the brothers. He floats a little, leans in while clemii listens and jumps for joy when it is written.
private struct BrotherView: View {
    let brother: Brother, page: OnboardingFlowModel.Page, attempt: OnboardingFlowModel.Try, isAway: Bool
    @Environment(\.accessibilityReduceMotion) private var isStill
    @State private var joy = 0
    private static let tallest: CGFloat = 331

    private var isListening: Bool { page == .firstTry && attempt == .listening }
    private var pose: Brother.Pose { page == .verified || page == .more || (page == .firstTry && attempt == .written) ? .waving : .listening }

    var body: some View {
        let place = brother.place(on: page), side: Double = brother == .big ? 1 : -1
        ZStack {
            ForEach([Brother.Pose.listening, .waving], id: \.self) { each in
                if let picture = brother.picture(each) {
                    Image(nsImage: picture).resizable().scaledToFit().opacity(each == pose ? 1 : 0)
                }
            }
        }
        .frame(height: Self.tallest)
        .rotationEffect(.degrees(isListening ? 7 * side : 0), anchor: .bottom)
        .keyframeAnimator(initialValue: CGFloat.zero, trigger: joy) { $0.offset(y: $1) } keyframes: { _ in
            CubicKeyframe(-70, duration: 0.24)
            SpringKeyframe(0, duration: 0.55, spring: .bouncy)
        }
        .phaseAnimator(isStill ? [0] : [-5, 5]) { $0.offset(y: $1) } animation: { _ in .easeInOut(duration: brother == .big ? 2.4 : 1.9) }
        // Drawn smaller and elsewhere, not laid out again: size and place stay together in flight.
        .scaleEffect(place.height / Self.tallest)
        .offset(x: place.x - OnboardingView.size.width / 2, y: place.y - Self.tallest / 2 + (isAway ? 90 : 0))
        .opacity(page == .hello || page == .welcome || isAway ? 0 : 1)
        .animation(isStill ? .smooth(duration: 0.3) : .spring(duration: 0.85, bounce: 0.24).delay(brother == .big ? 0 : 0.08), value: page)
        .animation(isStill ? nil : .spring(duration: 0.8, bounce: 0.3), value: isAway)
        .animation(.spring(duration: 0.45, bounce: 0.3), value: attempt)
        .accessibilityHidden(true)
        .onChange(of: attempt) { if attempt == .written, page == .firstTry, !isStill { joy += 1 } }
    }
}

// MARK: - The first try

/// A chat with Anna. The answer is spoken: it is a voice at first, then it is being written, then it is sent.
private struct Conversation: View {
    @ObservedObject var flow: OnboardingFlowModel
    private var isSpeaking: Bool { flow.attempt == .listening }
    private var isDraft: Bool { isSpeaking || flow.attempt == .writing }

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 7) {
                    Text("Anna").font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary).padding(.bottom, 2)
                    anna(flow.question, "Hey! I heard you can talk to your Mac now?")
                    ForEach(Array(flow.messages.enumerated()), id: \.offset) { number, message in
                        Bubble(isMine: true) { Written(text: message) }
                            .accessibilityIdentifier("clemii.onboarding.message")
                            .transition(.asymmetric(insertion: .identity, removal: .opacity))
                        if number == 0 { anna(flow.reply, "Wow, that was fast!") }
                    }
                    if isDraft {
                        Bubble(isMine: true) {
                            if isSpeaking { Wave(voice: flow.voice) } else { Dots(color: .white) }
                        }
                        .transition(.asymmetric(insertion: .scale(scale: 0.3, anchor: .bottomTrailing).combined(with: .opacity), removal: .identity))
                    }
                }
                .frame(maxWidth: .infinity).padding(.horizontal, 10).padding(.vertical, 4)
            }
            .scrollIndicators(.never)
            .defaultScrollAnchor(.bottom, for: .sizeChanges)
            .frame(height: 214)
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                ForEach(Array(flow.keys.enumerated()), id: \.offset) { KeyCap(name: $0.element, isDown: isSpeaking, showsHow: flow.attempt == .ready && flow.question == .sent) }
            }
            .background { Ripples(isOn: isSpeaking) }
        }
        .frame(width: 440)
        .animation(.spring(duration: 0.4, bounce: 0.28), value: flow.attempt)
        .task { await flow.anna(\.question, after: 0.9) }
        .task(id: flow.messages.isEmpty) { if !flow.messages.isEmpty { await flow.anna(\.reply, after: 1.6) } }
    }

    /// Dots that open into her message.
    @ViewBuilder private func anna(_ line: OnboardingFlowModel.Line, _ text: String) -> some View {
        if line != .none {
            Bubble(isMine: false) {
                if line == .writing { Dots(color: .secondary).transition(.opacity) } else { Text(text).transition(.opacity) }
            }
            .transition(.scale(scale: 0.3, anchor: .bottomLeading).combined(with: .opacity))
        }
    }
}

/// The words appear one after the other, quickly, as if they were being written. The text has its
/// full size from the start, so nothing moves.
private struct Written: View {
    let text: String
    @Environment(\.accessibilityReduceMotion) private var isStill
    @State private var count = 0

    var body: some View {
        let words = text.split(separator: " ", omittingEmptySubsequences: false)
        let shown = isStill ? words.count : count
        (Text(words.prefix(shown).joined(separator: " ")) + Text((shown > 0 ? " " : "") + words.dropFirst(shown).joined(separator: " ")).foregroundStyle(.clear))
            .accessibilityLabel(text)
            .task {
                for number in 1...max(words.count, 1) {
                    count = number
                    do { try await Task.sleep(for: .seconds(min(0.07, 1.2 / Double(words.count)))) } catch { count = words.count; return }
                }
            }
    }
}

/// A message as in Messages, with its little tail.
private struct Bubble<Content: View>: View {
    let isMine: Bool
    var scale: CGFloat = 1
    @ViewBuilder let content: Content

    var body: some View {
        content
            .font(.system(size: 16 * scale)).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(isMine ? AnyShapeStyle(Color.white) : AnyShapeStyle(.primary))
            .padding(.horizontal, 14 * scale).padding(.vertical, 8 * scale)
            .frame(minHeight: 36 * scale)
            .background { Shape(isMine: isMine, scale: scale).fill(isMine ? Color.blue : Color(nsColor: .quaternaryLabelColor)) }
            .frame(maxWidth: 320 * scale, alignment: isMine ? .trailing : .leading)
            .frame(maxWidth: .infinity, alignment: isMine ? .trailing : .leading)
    }

    private struct Shape: SwiftUI.Shape {
        let isMine: Bool, scale: CGFloat

        func path(in whole: CGRect) -> Path {
            path(of: CGRect(x: whole.minX / scale, y: whole.minY / scale, width: whole.width / scale, height: whole.height / scale)).applying(.init(scaleX: scale, y: scale))
        }

        private func path(of box: CGRect) -> Path {
            let (x, y) = (box.maxX, box.maxY)
            var tail = Path()
            tail.move(to: CGPoint(x: x - 1, y: y - 18))
            tail.addQuadCurve(to: CGPoint(x: x + 6, y: y), control: CGPoint(x: x - 1, y: y - 4))
            tail.addQuadCurve(to: CGPoint(x: x - 13, y: y - 4), control: CGPoint(x: x - 5, y: y + 1))
            tail.closeSubpath()
            let whole = Path(roundedRect: box, cornerRadius: 18, style: .continuous).union(tail)
            return isMine ? whole : whole.applying(CGAffineTransform(translationX: box.minX + box.maxX, y: 0).scaledBy(x: -1, y: 1))
        }
    }
}

/// Somebody is writing.
private struct Dots: View {
    let color: Color
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        TimelineView(.animation(paused: isStill)) { time in
            HStack(spacing: 5) {
                ForEach(0..<3) { number in
                    let part = (sin(time.date.timeIntervalSinceReferenceDate * 5 - Double(number) * 0.9) + 1) / 2
                    Circle().fill(color.opacity(0.45 + 0.55 * part)).frame(width: 8, height: 8).offset(y: isStill ? 0 : -2 * part)
                }
            }
        }
        .frame(height: 20)
        .accessibilityLabel("Writing")
    }
}

/// The user's voice: the bars follow how loud it is.
private struct Wave: View {
    @ObservedObject var voice: OnboardingFlowModel.Voice
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        TimelineView(.animation(paused: isStill)) { time in
            HStack(spacing: 3) {
                ForEach(0..<18) { number in
                    let sway = isStill ? 0.7 : (sin(time.date.timeIntervalSinceReferenceDate * 7 + Double(number) * 1.3) + sin(Double(number) * 2.1) + 2) / 4
                    Capsule().fill(.white).frame(width: 3, height: 4 + 17 * min(1, CGFloat(voice.level) * 1.4) * sway)
                }
            }
        }
        .frame(height: 20)
        .animation(.linear(duration: 0.1), value: voice.level)
        .accessibilityLabel("Listening")
    }
}

/// The key to hold, drawn like the one on the keyboard. It goes down with the real one, and before
/// that it shows by itself what to do.
private struct KeyCap: View {
    let name: String, isDown: Bool, showsHow: Bool
    @State private var isShowing = false
    @Environment(\.accessibilityReduceMotion) private var isStill

    private var isPressed: Bool { isDown || isShowing }

    var body: some View {
        ZStack {
            if name == "fn" {
                Text("fn").frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                Image(systemName: "globe").frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            } else {
                Text(name)
            }
        }
        .font(.system(size: 21, weight: .medium))
        .foregroundStyle(isDown ? AnyShapeStyle(Color.white) : AnyShapeStyle(.primary))
        .padding(13)
        .frame(minWidth: 90).frame(height: 90).fixedSize()
        .background(isDown ? AnyShapeStyle(Color.blue) : AnyShapeStyle(Color(nsColor: .controlColor)), in: .rect(cornerRadius: 18, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(.separator) }
        .shadow(color: .black.opacity(isPressed ? 0.08 : 0.2), radius: isPressed ? 2 : 9, y: isPressed ? 1 : 6)
        .scaleEffect(isPressed ? 0.92 : 1)
        .animation(.spring(duration: 0.28, bounce: 0.3), value: isPressed)
        .accessibilityElement().accessibilityLabel("\(name) key")
        .task(id: showsHow) {
            isShowing = false
            guard showsHow, !isStill else { return }
            defer { isShowing = false }
            while (try? await Task.sleep(for: .seconds(1.6))) != nil {
                isShowing = true
                guard (try? await Task.sleep(for: .seconds(0.9))) != nil else { return }
                isShowing = false
            }
        }
    }
}

/// Soft rings that leave the key while clemii listens, like a voice in a room.
private struct Ripples: View {
    let isOn: Bool
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        TimelineView(.animation(paused: !isOn || isStill)) { time in
            ZStack {
                ForEach(0..<2) { number in
                    let part = isStill ? 0.4 : (time.date.timeIntervalSinceReferenceDate / 2.4 + Double(number) / 2).truncatingRemainder(dividingBy: 1)
                    RoundedRectangle(cornerRadius: 18 + 22 * part, style: .continuous)
                        .stroke(Color.blue.opacity(0.45 * (1 - part)), lineWidth: 1.5)
                        .padding(-26 * part)
                }
            }
        }
        .opacity(isOn ? 1 : 0)
        .animation(.easeOut(duration: 0.3), value: isOn)
        .accessibilityHidden(true)
    }
}

// MARK: - In every app

/// What to look for in System Settings: the row with clemii, and its switch turning on.
private struct SwitchPicture: View {
    let isOn: Bool
    @State private var isShownOn = false
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        HStack(spacing: 14) {
            Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 44, height: 44)
            Text("clemii").font(.system(size: 19, weight: .medium))
            Spacer()
            Capsule().fill(isOn || isShownOn ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.quaternary)).frame(width: 54, height: 30)
                .overlay(alignment: isOn || isShownOn ? .trailing : .leading) { Circle().fill(.white).shadow(color: .black.opacity(0.18), radius: 2, y: 1).padding(3) }
        }
        .padding(.horizontal, 20)
        .frame(width: 400, height: 84)
        // Solid: the brothers stand behind it.
        .background { RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color(nsColor: .controlColor)).background(Color(nsColor: .windowBackgroundColor), in: .rect(cornerRadius: 22, style: .continuous)) }
        .overlay { RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(.separator) }
        .shadow(color: .black.opacity(0.1), radius: 26, y: 12)
        .accessibilityHidden(true)
        .task {
            guard !isStill else { isShownOn = true; return }
            while (try? await Task.sleep(for: .seconds(isShownOn ? 2.6 : 1.2))) != nil {
                withAnimation(.smooth(duration: 0.4)) { isShownOn.toggle() }
            }
        }
    }
}

// MARK: - Verified Messages

/// An example of a signed message: the seal lands on it, and the link to check it appears below.
/// It never shows the user's own words, because those have not been signed.
private struct SealPicture: View {
    @State private var isSealed = false
    @Environment(\.accessibilityReduceMotion) private var isStill

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            Bubble(isMine: true, scale: 2.2) { Text("I love this idea!") }.fixedSize()
                .background {
                    // What the seal sets off when it lands.
                    RoundedRectangle(cornerRadius: 40, style: .continuous).stroke(.green, lineWidth: 2)
                        .keyframeAnimator(initialValue: 1.0, trigger: isSealed) { ring, part in
                            ring.padding(-46 * part).opacity(isStill ? 0 : 0.7 * (1 - part))
                        } keyframes: { _ in
                            MoveKeyframe(0)
                            CubicKeyframe(1, duration: 1.1)
                        }
                }
                .overlay(alignment: .topLeading) {
                    Image(systemName: "checkmark.seal.fill").font(.system(size: 62)).symbolRenderingMode(.palette).foregroundStyle(.white, .green)
                        .shadow(color: .black.opacity(0.2), radius: 5, y: 2)
                        .rotationEffect(.degrees(isSealed ? -10 : 30)).scaleEffect(isSealed ? 1 : 2.6).opacity(isSealed ? 1 : 0)
                        .offset(x: -44, y: -34)
                }
            Text("-typed with clemii").font(.system(size: 20)).foregroundStyle(.secondary)
                .opacity(isSealed ? 1 : 0).offset(y: isSealed ? 0 : -12)
        }
        .frame(maxHeight: .infinity, alignment: .top).padding(.top, 26)
        .accessibilityHidden(true)
        .task {
            if !isStill { guard (try? await Task.sleep(for: .seconds(1.1))) != nil else { return } }
            withAnimation(isStill ? nil : .spring(duration: 0.5, bounce: 0.35)) { isSealed = true }
        }
    }
}

// MARK: - Welcome

/// clemii writes its name in one line, by hand, and the app opens.
private struct Signature: View {
    let onEnd: () -> Void
    @Environment(\.accessibilityReduceMotion) private var isStill
    @State private var written: CGFloat = 0
    @State private var hasDots = false
    @State private var isOver = false

    var body: some View {
        ZStack {
            Line().trim(from: 0, to: written).stroke(.primary, style: StrokeStyle(lineWidth: 9.5, lineCap: .round, lineJoin: .round))
            ForEach([397.0, 443], id: \.self) { x in
                Circle().frame(width: 13, height: 13).scaleEffect(hasDots ? 1 : 0).position(x: x, y: 57)
            }
        }
        .frame(width: 486, height: 156)
        .scaleEffect(isOver ? 1.25 : 1.1).opacity(isOver ? 0 : 1).blur(radius: isOver ? 8 : 0)
        .frame(maxHeight: .infinity)
        .accessibilityElement().accessibilityLabel("clemii")
        .task {
            do {
                if isStill { written = 1; hasDots = true } else {
                    try await Task.sleep(for: .seconds(0.5))
                    withAnimation(.easeInOut(duration: 2.4)) { written = 1 }
                    try await Task.sleep(for: .seconds(2.4))
                    withAnimation(.spring(duration: 0.4, bounce: 0.5)) { hasDots = true }
                }
                try await Task.sleep(for: .seconds(1.2))
                withAnimation(.easeIn(duration: 0.35)) { isOver = true }
                try await Task.sleep(for: .seconds(0.35))
                onEnd()
            } catch {}
        }
    }

    /// Our own hand: one line, leaning a little.
    private struct Line: Shape {
        private static let curves: [[CGFloat]] = [
            [47, 37, 23, 35, 10, 55], [-5, 78, 4, 102, 29, 102], [58, 102, 84, 88, 102, 62],
            [117, 32, 132, -4, 128, -28], [125, -43, 111, -39, 108, -16], [104, 14, 103, 50, 105, 76],
            [106, 94, 113, 102, 125, 102], [140, 102, 147, 91, 160, 80], [174, 68, 197, 62, 194, 47],
            [191, 35, 171, 36, 166, 56], [160, 80, 169, 102, 190, 102], [212, 102, 218, 72, 227, 52],
            [233, 38, 247, 37, 246, 54], [245, 70, 241, 86, 239, 102], [243, 76, 256, 40, 274, 40],
            [288, 40, 285, 60, 283, 74], [281, 86, 279, 94, 278, 102], [282, 76, 295, 40, 313, 40],
            [327, 40, 324, 60, 322, 76], [320, 92, 323, 102, 334, 102], [350, 102, 362, 72, 374, 42],
            [370, 60, 366, 74, 366, 86], [366, 97, 371, 102, 380, 102], [396, 102, 408, 72, 420, 42],
            [416, 60, 412, 74, 412, 86], [412, 97, 417, 102, 427, 102], [442, 102, 454, 92, 466, 74],
        ]

        func path(in _: CGRect) -> Path {
            var path = Path()
            path.move(to: CGPoint(x: 54, y: 54))
            for c in Self.curves {
                path.addCurve(to: CGPoint(x: c[4], y: c[5]), control1: CGPoint(x: c[0], y: c[1]), control2: CGPoint(x: c[2], y: c[3]))
            }
            return path.applying(CGAffineTransform(a: 1, b: 0, c: -0.2, d: 1, tx: 20, ty: 45))
        }
    }
}

// MARK: - More

/// What else a voice can do, shown and not listed: one scene after the other comes to life.
private struct MoreScenes: View {
    @Environment(\.accessibilityReduceMotion) private var isStill
    @State private var played: Set<Int> = []
    @State private var isShown = false

    var body: some View {
        HStack(spacing: 18) {
            card(0, "Live Write", "Say it roughly.\nGet the finished text.") { LiveWriteScene(isDone: $0) }
            card(1, "Meetings", "You talk.\nclemii takes the notes.") { MeetingScene(isDone: $0) }
            card(2, "clemii AI", "Say what you need.\nIt does it on your Mac.", isBeta: true) { AssistantScene(isDone: $0) }
        }
        .onAppear { isShown = true }
        .task {
            guard !isStill else { played = [0, 1, 2]; return }
            do {
                try await Task.sleep(for: .seconds(0.7))
                while true {
                    // One at a time, so there is always one thing to look at.
                    for scene in 0..<3 {
                        withAnimation(.smooth(duration: 0.4)) { _ = played.remove(scene) }
                        try await Task.sleep(for: .seconds(1.1))
                        withAnimation(.spring(duration: 0.7, bounce: 0.2)) { _ = played.insert(scene) }
                        try await Task.sleep(for: .seconds(1.7))
                    }
                }
            } catch {}
        }
    }

    private func card(_ number: Int, _ title: String, _ text: String, isBeta: Bool = false, @ViewBuilder scene: (Bool) -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            scene(played.contains(number)).frame(width: 200, height: 112).accessibilityHidden(true)
            HStack(spacing: 6) {
                Text(title).font(.system(size: 15, weight: .semibold))
                if isBeta { Text("Beta").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary).padding(.horizontal, 6).padding(.vertical, 1).overlay { Capsule().strokeBorder(.tertiary) } }
            }
            .padding(.top, 14)
            Text(text).font(.system(size: 13)).foregroundStyle(.secondary).padding(.top, 3)
        }
        .multilineTextAlignment(.leading)
        .padding(16)
        .background(.quinary, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
        .opacity(isShown ? 1 : 0).offset(y: isShown || isStill ? 0 : 24)
        .animation(.spring(duration: 0.7, bounce: 0.2).delay(0.15 + 0.1 * Double(number)), value: isShown)
    }
}

/// A sheet of paper or a window in a scene.
private struct Sheet<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(12)
            .background(Color(nsColor: .controlColor), in: .rect(cornerRadius: 12, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(.separator) }
            .shadow(color: .black.opacity(0.07), radius: 8, y: 4)
    }
}

private struct LiveWriteScene: View {
    let isDone: Bool

    var body: some View {
        ZStack {
            if isDone {
                Sheet {
                    Text("Hi Tom,\nI\u{2019}m ten minutes late.\nSee you soon!").font(.system(size: 13)).lineSpacing(3)
                }
                .transition(.blurReplace)
            } else {
                VStack(spacing: 10) {
                    Image(systemName: "waveform").font(.system(size: 22, weight: .medium)).foregroundStyle(.blue).symbolEffect(.variableColor.iterative)
                    Text("\u{201C}uh, tell Tom I\u{2019}m, like, ten minutes late\u{201D}").font(.system(size: 13)).italic().foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                .transition(.blurReplace)
            }
        }
    }
}

private struct MeetingScene: View {
    let isDone: Bool

    var body: some View {
        ZStack {
            HStack(spacing: isDone ? -8 : 8) {
                ForEach(Array([Color.orange, .blue, .pink].enumerated()), id: \.offset) { number, color in
                    Circle().fill(color).overlay { Text(["A", "M", "T"][number]).font(.system(size: isDone ? 10 : 18, weight: .semibold)).foregroundStyle(.white) }
                        .overlay { Circle().strokeBorder(Color(nsColor: .controlColor), lineWidth: 1.5) }
                        .frame(width: isDone ? 24 : 48, height: isDone ? 24 : 48)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isDone ? .topTrailing : .center)
            .padding(isDone ? 10 : 0)
            .background {
                if isDone {
                    Sheet {
                        VStack(alignment: .leading, spacing: 9) {
                            Text("Summary").font(.system(size: 13, weight: .semibold)).padding(.bottom, 3)
                            ForEach(["Send the offer", "Call Mia on Friday"], id: \.self) { Label($0, systemImage: "checkmark.circle.fill").font(.system(size: 12.5)) }
                        }
                    }
                    .transition(.blurReplace)
                }
            }
        }
    }
}

private struct AssistantScene: View {
    let isDone: Bool

    var body: some View {
        Sheet {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    if isDone { Text("Trains to Berlin").transition(.blurReplace) }
                }
                .font(.system(size: 12.5))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 9).frame(height: 28)
                .background(.quaternary, in: .capsule)
                ForEach(0..<2) { number in
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 4).fill(.blue.opacity(0.75)).frame(width: 16, height: 16)
                        Capsule().fill(.quaternary).frame(width: number == 0 ? 116 : 88, height: 7)
                    }
                    .opacity(isDone ? 1 : 0).offset(y: isDone ? 0 : 6)
                }
            }
        }
        .overlay(alignment: .topLeading) {
            Image(systemName: "cursorarrow").font(.system(size: 20, weight: .semibold)).foregroundStyle(.blue)
                .shadow(color: .black.opacity(0.2), radius: 2, y: 1)
                .offset(x: isDone ? 136 : 168, y: isDone ? 28 : 88)
        }
    }
}
