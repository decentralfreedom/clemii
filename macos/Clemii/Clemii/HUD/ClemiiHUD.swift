//
//  ClemiiHUD.swift
//  clemii. - floating dictation HUD (SwiftUI)
//
//  One shape, four states: listening, processing, signing, and inserted, plus a
//  neutral notice slot for messages and errors ("Loading model...", "Copied",
//  permission prompts). Hosted in the borderless HUD panel via NSHostingView
//  (see RecordingHUDController). macOS 13+; the app targets 15.
//
//  Design spec: 380x72, corner radius 18. Everything is drawn as vectors.
//  no image assets, no external packages.
//
//  Component map:
//    ClemiiHUD          - foreground content inside Apple's AppKit material
//    ClemiiBadge        - the 42pt stateful globe, the one the clemii mark holds
//    ClemiiMark         - the voice on the globe: four bars
//    ClemiiCheck        - the inserted checkmark
//    ClemiiLabel        - two stacked lines, one slot per state
//    ClemiiWaveform     - live voice or local processing activity
//    ClemiiProofStatus  - a visually distinct encrypted-signing state
//    ClemiiSignature    - the inserted clemii attribution
//    HUDModel         - ObservableObject the AppKit controller drives
//    ClemiiHUDRoot      - binds the model to the view
//

import AppKit
import Combine
import SwiftUI

// MARK: - Design tokens (mirror the web build 1:1)

enum HUDPalette {
    static let ink    = Color(hex: 0x1D1D1F)
    static let primary = Color(nsColor: .labelColor)
    static let secondary = Color(nsColor: .secondaryLabelColor)
    static let green  = Color(hex: 0x34C759)
    static let red    = Color(hex: 0xFF3B30)
    static let proofAccent = Color(hex: 0xA99DFF)

    /// The globe of the clemii mark, drawn flat like the aurora: its blues swept round it.
    static let globe = AngularGradient(
        gradient: Gradient(colors: [
            Color(hex: 0x58B4FF), Color(hex: 0x2472E6), Color(hex: 0x2B3FB8),
            Color(hex: 0x2472E6), Color(hex: 0x58B4FF)
        ]),
        center: .center, angle: .degrees(210)
    )
    /// Aurora - "voice / thinking" moments, in soft tints of the brand's colours.
    static let aurora = AngularGradient(
        gradient: Gradient(colors: [
            Color(hex: 0x9FE3FF), Color(hex: 0xFFB3D1), Color(hex: 0xC9B8FF),
            Color(hex: 0x9EC9FF), Color(hex: 0x9FE3FF)
        ]),
        center: .center, angle: .degrees(210)
    )
    static let auroraBar = LinearGradient(
        colors: [Color(hex: 0xFFB3C7), Color(hex: 0xC9B8FF), Color(hex: 0x9EC9FF)],
        startPoint: .top, endPoint: .bottom
    )
    static let proofAura = LinearGradient(
        colors: [Color(hex: 0x9EC9FF), Color(hex: 0xC9B8FF)],
        startPoint: .bottomLeading,
        endPoint: .topTrailing
    )
}

public enum ClemiiState: Equatable { case listening, processing, signing, inserted, notice }

/// What the AI writing step shows while it runs: the engine at work, and whether the text
/// left the Mac for it. Nil means plain processing (speech to text).
public struct HUDWriting: Equatable {
    public var engine: String
    public var isCloud: Bool
    public init(engine: String, isCloud: Bool) { self.engine = engine; self.isCloud = isCloud }
}

/// A hands-free recording (DR-003): no key is held, so the HUD says how to finish it.
public struct HUDHandsFree: Equatable {
    /// The keys that insert the text, such as "fn".
    public var finishKeys: String
    /// The keys that throw the recording away: "esc".
    public var cancelKeys: String
    public init(finishKeys: String, cancelKeys: String) {
        self.finishKeys = finishKeys
        self.cancelKeys = cancelKeys
    }
}

/// The recording clock: elapsed time, and the time left once the cap is near.
enum HUDTimecode {
    /// The time left is shown from this many seconds before the cap.
    static let warningSeconds = 30

    /// "0:09", "1:05", "10:00".
    static func elapsed(_ seconds: Int) -> String {
        let seconds = max(0, seconds)
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }

    /// The elapsed time, or "0:25 left" near the cap. Nil when there is no cap.
    static func label(seconds: Int, limit: Int?) -> String {
        guard let limit, limit > 0 else { return elapsed(seconds) }
        let remaining = limit - seconds
        return remaining <= warningSeconds ? elapsed(remaining) + " left" : elapsed(seconds)
    }

    static func isNearLimit(seconds: Int, limit: Int?) -> Bool {
        guard let limit, limit > 0 else { return false }
        return limit - seconds <= warningSeconds
    }
}

// MARK: - Model (driven by RecordingHUDController)

@MainActor
final class HUDModel: ObservableObject {
    static let barCount = 28

    @Published var state: ClemiiState = .listening
    @Published var seconds: Int = 0
    @Published var wordCount: Int = 0
    @Published var targetApp: String = "your app"
    @Published var message: String = ""
    @Published var isError: Bool = false
    @Published var isVerified: Bool = false
    @Published var writing: HUDWriting?
    @Published var handsFree: HUDHandsFree?
    /// The recording cap in seconds, for the time left near the end.
    @Published var limitSeconds: Int?
    /// Bumped each time a new recording starts. Bound to the view's `.id` so
    /// SwiftUI rebuilds the HUD fresh instead of cross-fading from a lingering
    /// notice (e.g. "No speech detected") into "Listening".
    @Published var session: Int = 0
    /// Rolling history of real mic levels (newest at the end), 0…1, shaped so
    /// room silence reads as a flat line and speech pushes the bars up.
    @Published var levels: [CGFloat] = Array(repeating: 0, count: HUDModel.barCount)

    /// Feed one raw level per audio buffer. Gate + γ-curve match the old HUD so
    /// ambient noise stays flat while quiet speech still moves the bars.
    func pushLevel(_ raw: CGFloat) {
        // Gate ambient noise to a flat line, then boost: a low γ lifts quiet
        // speech and a gain term makes normal talking fill most of the bar
        // height (louder still reads clearly taller, capped at 1).
        let gate: CGFloat = 0.02
        let gain: CGFloat = 1.7
        let clamped = min(max(raw, 0), 1)
        let shaped = clamped <= gate ? 0 : min(1, pow((clamped - gate) / (1 - gate), 0.45) * gain)
        levels.removeFirst()
        levels.append(shaped)
    }

    func resetLevels() { levels = Array(repeating: 0, count: HUDModel.barCount) }
}

struct ClemiiHUDRoot: View {
    @ObservedObject var model: HUDModel
    var body: some View {
        ClemiiHUD(state: model.state, seconds: model.seconds, wordCount: model.wordCount,
                targetApp: model.targetApp, message: model.message,
                isError: model.isError, isVerified: model.isVerified, levels: model.levels,
                writing: model.writing, handsFree: model.handsFree, limitSeconds: model.limitSeconds)
            .id(model.session)
    }
}

// MARK: - Public HUD

public struct ClemiiHUD: View {
    public var state: ClemiiState
    public var seconds: Int
    public var wordCount: Int
    public var targetApp: String
    public var message: String
    public var isError: Bool
    public var isVerified: Bool
    public var levels: [CGFloat]
    public var writing: HUDWriting?
    public var handsFree: HUDHandsFree?
    public var limitSeconds: Int?

    @State private var badgeScale: CGFloat = 1

    public init(state: ClemiiState, seconds: Int = 0, wordCount: Int = 34,
                targetApp: String = "Mail", message: String = "",
                isError: Bool = false, isVerified: Bool = false, levels: [CGFloat] = [],
                writing: HUDWriting? = nil, handsFree: HUDHandsFree? = nil, limitSeconds: Int? = nil) {
        self.writing = writing
        self.handsFree = handsFree
        self.limitSeconds = limitSeconds
        self.state = state; self.seconds = seconds; self.wordCount = wordCount
        self.targetApp = targetApp; self.message = message
        self.isError = isError; self.isVerified = isVerified; self.levels = levels
    }

    public var body: some View {
        HStack(spacing: 14) {
            ClemiiBadge(state: state, isError: isError)
                .scaleEffect(badgeScale)                 // "bloom" on entering .processing

            if state == .notice {
                Text(message)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(isError ? HUDPalette.red : HUDPalette.primary)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                ClemiiLabel(state: state, seconds: seconds,
                          wordCount: wordCount, targetApp: targetApp, writing: writing,
                          isHandsFree: handsFree != nil, limitSeconds: limitSeconds)
                    .frame(width: 116, alignment: .leading)
                    .foregroundStyle(HUDPalette.primary)

                ZStack(alignment: .trailing) {
                    if state == .listening, let handsFree {
                        // No key is held: show how to finish, beside a shorter waveform.
                        HStack(spacing: 12) {
                            ClemiiWaveform(state: state, levels: Array(levels.suffix(Self.handsFreeBars)),
                                           barCount: Self.handsFreeBars)
                            HandsFreeHints(handsFree: handsFree)
                        }
                    } else {
                        ClemiiWaveform(state: state, levels: levels)
                            .opacity(state == .listening || state == .processing ? 1 : 0)
                    }
                    ClemiiProofStatus()
                        .opacity(state == .signing ? 1 : 0)
                        .offset(x: state == .signing ? 0 : 8)
                    ClemiiSignature()
                        .opacity(state == .inserted ? 1 : 0)
                        .offset(x: state == .inserted ? 0 : 8)
                }
            }
        }
        .padding(.leading, 15)
        .padding(.trailing, 18)
        .frame(width: 380, height: 72)
        .animation(.easeInOut(duration: 0.35), value: state)
        .task(id: state) {
            if state == .processing || state == .signing {
                badgeScale = 0.92
                withAnimation(.easeOut(duration: 0.6)) { badgeScale = 1 }
            } else {
                badgeScale = 1
            }
        }
    }

    static let handsFreeBars = 12
}

/// How to end a hands-free recording: the keys as caps, each with what it does.
struct HandsFreeHints: View {
    var handsFree: HUDHandsFree

    var body: some View {
        // A grid, so both key caps share one width and the words line up.
        Grid(alignment: .leading, horizontalSpacing: 6, verticalSpacing: 5) {
            hint(keys: handsFree.finishKeys, action: "insert")
            hint(keys: handsFree.cancelKeys, action: "cancel")
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Press \(handsFree.finishKeys) to insert, \(handsFree.cancelKeys) to cancel")
    }

    private func hint(keys: String, action: String) -> some View {
        GridRow {
            Text(keys)
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundColor(HUDPalette.primary)
                .padding(.horizontal, 5)
                .frame(minWidth: 20, maxWidth: .infinity, minHeight: 17)
                .background(
                    RoundedRectangle(cornerRadius: 4.5, style: .continuous)
                        .fill(HUDPalette.primary.opacity(0.08))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 4.5, style: .continuous)
                        .strokeBorder(HUDPalette.primary.opacity(0.16), lineWidth: 0.75)
                )
            Text(action)
                .font(.system(size: 11))
                .foregroundColor(HUDPalette.secondary)
        }
    }
}

// MARK: - Badge (the globe of the clemii mark, made stateful)

struct ClemiiBadge: View {
    var state: ClemiiState
    var isError: Bool = false

    var body: some View {
        ZStack {
            Circle().fill(baseFill)
            // The globe while it listens and waits, flat like the aurora that follows it.
            Circle().fill(HUDPalette.globe).opacity(isGlobe ? 1 : 0)
            AuroraFill().opacity(state == .processing ? 1 : 0)
            if state == .inserted {
                ClemiiCheck()
            } else if state == .signing {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(.white)
            } else {
                ClemiiMark(pulse: state == .processing)
            }
        }
        .frame(width: 42, height: 42)
        .clipShape(Circle())
        .overlay(
            Circle().strokeBorder(Color.white.opacity(0.08), lineWidth: 0.75)
        )
        .overlay(
            Circle()
                .strokeBorder(HUDPalette.proofAura, lineWidth: 1)
                .opacity(state == .signing ? 0.65 : 0)
        )
        .shadow(color: glowColor, radius: glowRadius)
        .animation(.easeInOut(duration: 0.45), value: state)
    }

    /// The globe shows wherever the badge is neither a result (inserted, error) nor the aurora.
    private var isGlobe: Bool {
        switch state {
        case .listening, .signing: return true
        case .notice: return !isError
        case .processing, .inserted: return false
        }
    }
    private var baseFill: Color {
        switch state {
        case .inserted: return HUDPalette.green
        case .notice:   return isError ? HUDPalette.red : HUDPalette.ink
        default:        return HUDPalette.ink
        }
    }
    private var glowColor: Color {
        switch state {
        case .processing: return Color(hex: 0xC9B8FF).opacity(0.55)
        case .signing:    return HUDPalette.proofAccent.opacity(0.5)
        case .inserted:   return HUDPalette.green.opacity(0.35)
        case .notice:     return isError ? HUDPalette.red.opacity(0.35) : .clear
        case .listening:  return .clear
        }
    }
    private var glowRadius: CGFloat { (state == .listening) ? 0 : 22 }
}

/// Rotating aurora clipped inside the badge.
private struct AuroraFill: View {
    var body: some View {
        TimelineView(.animation) { timeline in
            let angle = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 7) / 7 * 360
            Circle()
                .fill(HUDPalette.aurora)
                .frame(width: 62, height: 62)
                .rotationEffect(.degrees(angle))
        }
    }
}

// MARK: - The voice on the globe (four bars)

/// The waveform the globe carries, as the globe on the website does: four bars that move while
/// clemii works on your words.
struct ClemiiMark: View {
    var color: Color = .white
    var pulse: Bool = false
    private let ratios: [CGFloat] = [16.0/36, 36.0/36, 22.0/36, 10.0/36]
    private let maxHeight: CGFloat = 19

    var body: some View {
        TimelineView(.animation(paused: !pulse)) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2.6) {
                ForEach(0..<4, id: \.self) { i in
                    let s = pulse ? (0.72 + 0.28 * (0.5 + 0.5 * sin(t * 3.1 + Double(i) * 0.9))) : 1
                    Capsule().fill(color).frame(width: 3, height: maxHeight * ratios[i] * s)
                }
            }
            .frame(height: maxHeight)
        }
    }
}

/// Inserted checkmark, drawn on appear.
struct ClemiiCheck: View {
    @State private var progress: CGFloat = 0
    var body: some View {
        CheckShape()
            .trim(from: 0, to: progress)
            .stroke(Color.white, style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            .frame(width: 20, height: 20)
            .onAppear {
                progress = 0
                withAnimation(.easeOut(duration: 0.34).delay(0.12)) { progress = 1 }
            }
    }
    private struct CheckShape: Shape {
        func path(in rect: CGRect) -> Path {
            func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
                CGPoint(x: rect.width * x / 24, y: rect.height * y / 24)
            }
            var path = Path()
            path.move(to: p(4, 12)); path.addLine(to: p(9, 17)); path.addLine(to: p(20, 6))
            return path
        }
    }
}

// MARK: - Label (two stacked lines, one slot per state)

struct ClemiiLabel: View {
    var state: ClemiiState
    var seconds: Int
    var wordCount: Int
    var targetApp: String
    var writing: HUDWriting? = nil
    var isHandsFree = false
    var limitSeconds: Int? = nil

    var body: some View {
        ZStack(alignment: .leading) {
            listening.modifier(Slot(active: state == .listening))
            processing.modifier(Slot(active: state == .processing))
            signing.modifier(Slot(active: state == .signing))
            inserted.modifier(Slot(active: state == .inserted))
        }
    }

    private var listening: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(isHandsFree ? "Hands-free" : "Listening").font(.system(size: 14.5, weight: .semibold))
            HStack(spacing: 5) {
                RecDot()
                Text(timecode)
                    .font(.system(size: 11, weight: nearLimit ? .semibold : .regular, design: .monospaced))
                    .foregroundColor(nearLimit ? HUDPalette.red : HUDPalette.secondary)
            }
        }
    }
    private var processing: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(writing == nil ? "Processing" : "Writing").font(.system(size: 14.5, weight: .semibold))
            HStack(spacing: 4) {
                if writing?.isCloud == true {
                    Image(systemName: "cloud.fill").font(.system(size: 9, weight: .semibold))
                }
                Text(writing?.engine ?? "on-device").font(.system(size: 11)).lineLimit(1).truncationMode(.tail)
            }
            .foregroundColor(HUDPalette.secondary)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(writing.map { $0.isCloud ? "\($0.engine), sent to the cloud" : $0.engine } ?? "on-device")
        }
    }
    private var signing: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Securing proof").font(.system(size: 14.5, weight: .semibold))
            Text("on this Mac").font(.system(size: 11)).foregroundColor(HUDPalette.secondary)
        }
    }
    private var inserted: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("\(wordCount) words")
                .font(.system(size: 14.5, weight: .semibold))
                .monospacedDigit()
            Text("inserted into \(targetApp)")
                .font(.system(size: 11))
                .foregroundColor(HUDPalette.secondary)
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }
    private var timecode: String { HUDTimecode.label(seconds: seconds, limit: limitSeconds) }
    private var nearLimit: Bool { HUDTimecode.isNearLimit(seconds: seconds, limit: limitSeconds) }

    private struct Slot: ViewModifier {
        var active: Bool
        func body(content: Content) -> some View {
            content.opacity(active ? 1 : 0).offset(y: active ? 0 : 4)
        }
    }
}

/// Pulsing red recording dot.
struct RecDot: View {
    var body: some View {
        TimelineView(.animation) { timeline in
            let t = timeline.date.timeIntervalSinceReferenceDate
            Circle().fill(HUDPalette.red).frame(width: 6, height: 6)
                .opacity(0.35 + 0.65 * (0.5 + 0.5 * sin(t * 4.4)))
        }
    }
}

// MARK: - Waveform (28 bars, mic-reactive while listening and aurora while processing)

struct ClemiiWaveform: View {
    var state: ClemiiState
    /// Rolling real-mic history (used by the listening state).
    var levels: [CGFloat] = []
    /// Optional colours for surfaces outside the HUD, such as the composer sheet: loud bars
    /// while listening, and the processing sweep. Geometry and timing stay the HUD's.
    var loudTint: Color? = nil
    var processingTint: Color? = nil
    var barCount = HUDModel.barCount
    private var count: Int { barCount }

    var body: some View {
        if state == .processing {
            // Synthetic aurora sweep because there is no live audio during processing.
            TimelineView(.animation) { timeline in
                let t = timeline.date.timeIntervalSinceReferenceDate
                bars { i in
                    let v = 0.5 + 0.5 * sin(t * 3.5 - Double(i) * 0.55)
                    return 8 + CGFloat(v) * 28
                }
            }
        } else {
            // Listening: heights come straight from the real mic levels, so the
            // wave is flat in silence and rises with your voice. Smoothed between
            // the ~10 Hz audio buffers by animating on `levels`.
            bars { i in
                let lvl = i < levels.count ? levels[i] : 0
                return 3 + lvl * 35
            }
            .animation(.easeOut(duration: 0.13), value: levels)
        }
    }

    private func bars(_ height: @escaping (Int) -> CGFloat) -> some View {
        HStack(spacing: 3.5) {
            ForEach(0..<count, id: \.self) { i in
                Capsule().fill(barFill(i)).frame(width: 3, height: height(i))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: 38, alignment: .center)
    }

    private func barFill(_ index: Int) -> AnyShapeStyle {
        if state == .processing {
            return processingTint.map { AnyShapeStyle($0.opacity(0.82)) } ?? AnyShapeStyle(HUDPalette.auroraBar)
        }
        if let loudTint, index < levels.count, levels[index] > 0.6 {
            return AnyShapeStyle(loudTint)
        }
        return AnyShapeStyle(HUDPalette.primary.opacity(0.82))
    }
}

// MARK: - Private proof status (signing only)

struct ClemiiProofStatus: View {
    private let symbols = ["lock.fill", "signature", "checkmark.seal.fill"]

    var body: some View {
        TimelineView(.animation) { timeline in
            let tick = Int(timeline.date.timeIntervalSinceReferenceDate * 1.7)
            let activeStep = tick % symbols.count

            HStack(spacing: 7) {
                ForEach(symbols.indices, id: \.self) { index in
                    proofStep(symbol: symbols[index], isActive: index == activeStep)

                    if index < symbols.count - 1 {
                        Capsule(style: .continuous)
                            .fill(HUDPalette.secondary.opacity(0.18))
                            .frame(width: 14, height: 1.5)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
    }

    private func proofStep(symbol: String, isActive: Bool) -> some View {
        ZStack {
            Circle()
                .fill(HUDPalette.primary.opacity(isActive ? 0.09 : 0.04))
            Circle()
                .strokeBorder(HUDPalette.primary.opacity(0.08), lineWidth: 0.75)
            Circle()
                .strokeBorder(HUDPalette.proofAura, lineWidth: 0.75)
                .opacity(isActive ? 0.65 : 0)
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(
                    isActive
                        ? AnyShapeStyle(HUDPalette.proofAura)
                        : AnyShapeStyle(HUDPalette.secondary.opacity(0.72))
                )
        }
        .frame(width: 28, height: 28)
        .scaleEffect(isActive ? 1 : 0.92)
        .shadow(color: isActive ? HUDPalette.proofAccent.opacity(0.22) : .clear, radius: 8)
        .animation(.smooth(duration: 0.35), value: isActive)
    }
}

// MARK: - Signature (inserted only): aurora divider + wordmark

struct ClemiiSignature: View {
    var body: some View {
        HStack(spacing: 14) {
            LinearGradient(
                colors: [.clear, Color(hex: 0xFFB3C7), Color(hex: 0xC9B8FF), Color(hex: 0x9EC9FF), .clear],
                startPoint: .top, endPoint: .bottom
            )
            .frame(width: 1, height: 28)

            HStack(spacing: 0) {
                Text("powered by ")
                    .foregroundColor(HUDPalette.secondary)
                Text("clemii.").foregroundColor(HUDPalette.primary).fontWeight(.bold)
            }
            .font(.system(size: 11.5, weight: .medium))
        }
    }
}

// MARK: - Color(hex:)

extension Color {
    init(hex: UInt, alpha: Double = 1) {
        self.init(.sRGB,
                  red:   Double((hex >> 16) & 0xff) / 255,
                  green: Double((hex >> 8) & 0xff) / 255,
                  blue:  Double(hex & 0xff) / 255,
                  opacity: alpha)
    }
}

// MARK: - Preview

#if DEBUG
struct ClemiiHUD_Previews: PreviewProvider {
    static var previews: some View {
        Group {
            gallery
                .preferredColorScheme(.light)
                .previewDisplayName("Light")
            gallery
                .preferredColorScheme(.dark)
                .previewDisplayName("Dark")
        }
    }

    private static var gallery: some View {
        VStack(spacing: 28) {
            ClemiiHUD(state: .listening, seconds: 9,
                    levels: (0..<HUDModel.barCount).map { i in 0.2 + 0.6 * abs(sin(Double(i) * 0.5)) })
            ClemiiHUD(state: .processing)
            ClemiiHUD(state: .signing)
            ClemiiHUD(
                state: .inserted,
                wordCount: 34,
                targetApp: "Mail",
                isVerified: true
            )
            ClemiiHUD(state: .notice, message: "Loading model…")
            ClemiiHUD(state: .notice, message: "Microphone access denied", isError: true)
        }
        .padding(60)
        .background(Color(nsColor: .windowBackgroundColor))
        .previewLayout(.sizeThatFits)
    }
}
#endif
