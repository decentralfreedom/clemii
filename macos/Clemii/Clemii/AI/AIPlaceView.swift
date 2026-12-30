import AppKit
import SwiftUI

/// clemii AI as one place. Setting it up has the whole window; then the menu slides in and the
/// two rooms are Orbit, which is space, and Updraft, which is rising air.
struct AIPlaceView: View {
    let model: AIPlaceModel
    static let menu: CGFloat = ControlCenterStyle.sidebarWidth
    private static let room = CGSize(width: 860, height: 720)

    var body: some View {
        GeometryReader { window in
            let hasMenu = model.stage == .room, left = hasMenu ? Self.menu : 0
            let free = CGSize(width: window.size.width - left, height: window.size.height)
            // Smaller windows show all of it, a little smaller.
            let scale = min(1, free.width / Self.room.width, free.height / Self.room.height)
            let middle = CGPoint(x: left + free.width / 2, y: free.height / 2)
            ZStack(alignment: .topLeading) {
                Color(nsColor: .windowBackgroundColor)
                if model.isDark {
                    SpaceScene(amount: model.stage == .learning ? model.amount : nil, flight: model.flight, isPaused: !model.isSeen,
                               heart: CGPoint(x: middle.x, y: middle.y + (286 - Self.room.height / 2) * scale), scale: scale).transition(.opacity)
                } else if hasMenu {
                    AirScene(isStrong: model.isListening, isPaused: !model.isSeen).frame(width: free.width).offset(x: left).transition(.opacity)
                }
                AIRoom(model: model).frame(width: Self.room.width, height: Self.room.height).scaleEffect(scale * (model.isArrived ? 1 : 0.94)).opacity(model.isArrived ? 1 : 0).position(middle)
                    // What was here the last time is gone at once, not faded out in front of the stars.
                    .transaction { if !model.isArrived { $0.animation = nil } }
                if !model.isArrived { EmptyView() } else if hasMenu {
                    AIMenu(model: model).frame(width: Self.menu).transition(.asymmetric(insertion: .move(edge: .leading).combined(with: .opacity), removal: model.isArrived ? .move(edge: .leading).combined(with: .opacity) : .identity))
                } else {
                    AIBackButton(model: model).padding(.leading, 14).padding(.top, 42)
                }
            }
        }
        .ignoresSafeArea()
    }

    static func confirmRemoval(of item: LocalAIModel, effect: String, model: AIPlaceModel) {
        let library = AIModelLibrary.shared
        model.ask { window in
            let alert = NSAlert()
            alert.messageText = "Remove \(library.name(item))?"
            alert.informativeText = "\(effect) Your settings are kept, and you can get it again at any time."
            alert.addButton(withTitle: "Remove").hasDestructiveAction = true
            alert.addButton(withTitle: "Cancel")
            alert.beginSheetModal(for: window) { answer in
                guard answer == .alertFirstButtonReturn else { return }
                Task { @MainActor in
                    do { try await library.remove(item) } catch { await NSAlert(error: error).beginSheetModal(for: window) }
                    model.look()
                }
            }
        }
    }
}

private struct AIBackButton: View {
    let model: AIPlaceModel
    var body: some View {
        Button { model.onBack() } label: {
            Image(systemName: "chevron.backward").font(.system(size: 14, weight: .semibold)).foregroundStyle(.secondary).frame(width: 30, height: 30).contentShape(.rect)
        }
        .buttonStyle(.plain).help("Back to clemii").accessibilityLabel("Back to clemii").shortcut(.back)
        .accessibilityIdentifier("clemii.ai.back")
    }
}

// MARK: - The menu

/// Two places, and below them what can be set for the one you are in.
private struct AIMenu: View {
    let model: AIPlaceModel
    var body: some View {
        let facts = model.facts, feature = model.feature
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) { AIBackButton(model: model); Text("clemii AI").font(.system(size: 15, weight: .semibold)).accessibilityAddTraits(.isHeader) }.padding(.bottom, 14)
            ForEach(AIFeature.allCases) { one in
                let isHere = feature == one
                Button { if !isHere { model.go(.room, one) } } label: {
                    HStack(spacing: 12) {
                        AISign(feature: one).frame(width: 26, height: 26)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(one.rawValue).font(.system(size: 14, weight: .semibold))
                            Text(facts.isOn[one] == false ? "Off" : one.line).font(.system(size: 11.5)).opacity(isHere ? 0.85 : 0.6)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 11).frame(height: 54).foregroundStyle(isHere ? .white : .primary)
                    .background(isHere ? AnyShapeStyle(.tint) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 12, style: .continuous)).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(isHere ? .isSelected : []).accessibilityIdentifier("clemii.ai.\(one.rawValue.lowercased())")
            }
            Text(feature.rawValue).font(.system(size: 11, weight: .bold)).foregroundStyle(.secondary).padding(.leading, 11).padding(.top, 26).padding(.bottom, 2)
            if feature == .orbit {
                row("Voice", facts.speaks ? facts.voice.name : "Off", .voice) { VoicePanel(model: model) }
                row("Model", facts.engine[.orbit] ?? "", .orbitModel) { ModelPanel(model: model, feature: .orbit) }
                row("Permissions", facts.hasAllRights ? "All set" : "Missing", .rights, needsYou: !facts.hasAllRights) { RightsPanel(model: model) }
            } else {
                row("Personas", facts.persona, .personas) { PersonaPanel(model: model) }
                row("Model", facts.engine[.updraft] ?? "", .updraftModel) { ModelPanel(model: model, feature: .updraft) }
                row("Quiet Apps", "\(facts.quiet)", .quiet) { QuietPanel(model: model) }
            }
            Spacer(minLength: 8)
            Text(facts.privacy).font(.system(size: 11.5)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 11).accessibilityIdentifier("clemii.ai.privacy")
        }
        .padding(.horizontal, 10).padding(.top, 42).padding(.bottom, 16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background {
            // In space it is a dark window into the same sky; everywhere else the Mac's own sidebar.
            if model.isInOrbit { Color(red: 0.075, green: 0.077, blue: 0.09).opacity(0.93) } else { SidebarMaterial() }
        }
        .overlay(alignment: .trailing) { Rectangle().fill(.primary.opacity(0.08)).frame(width: 1) }
    }
    private func row(_ name: String, _ value: String, _ panel: AIPlaceModel.Panel, needsYou: Bool = false, @ViewBuilder _ content: @escaping () -> some View) -> some View {
        AIMenuRow(name: name, value: value, needsYou: needsYou, isOpen: Binding { model.panel == panel } set: { on in
            if on { model.panel = panel } else if model.panel == panel { model.panel = nil }
        }, panel: content)
    }
}

/// One line in the menu. What it holds opens beside it.
private struct AIMenuRow<Panel: View>: View {
    let name: String, value: String, needsYou: Bool
    @Binding var isOpen: Bool
    @ViewBuilder let panel: () -> Panel
    @State private var isUnder = false
    var body: some View {
        Button { isOpen = true } label: {
            HStack(spacing: 6) {
                Text(name).fontWeight(.medium); Spacer(minLength: 8)
                Text(value).foregroundStyle(needsYou ? AnyShapeStyle(ember) : AnyShapeStyle(.secondary)).lineLimit(1)
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(.tertiary)
            }
            .font(.system(size: 13)).padding(.horizontal, 11).frame(height: 34)
            .background(.primary.opacity(isOpen || isUnder ? 0.08 : 0), in: .rect(cornerRadius: 8, style: .continuous)).contentShape(.rect)
        }
        .buttonStyle(.plain).onHover { isUnder = $0 }.popover(isPresented: $isOpen, arrowEdge: .trailing, content: panel)
        .accessibilityLabel(name).accessibilityValue(value)
    }
}

private struct SidebarMaterial: NSViewRepresentable {
    func makeNSView(context: Context) -> NSVisualEffectView {
        let view = NSVisualEffectView()
        (view.material, view.blendingMode, view.state) = (.sidebar, .behindWindow, .active)
        return view
    }
    func updateNSView(_ view: NSVisualEffectView, context: Context) {}
}

private struct AISign: View {
    let feature: AIFeature
    var body: some View {
        if feature == .updraft { Image(systemName: "wind").font(.system(size: 17, weight: .medium)) }
        else { ZStack { Circle().frame(width: 10, height: 10); Ellipse().stroke(lineWidth: 1.6).frame(width: 25, height: 9).rotationEffect(.degrees(-24)) } }
    }
}

// MARK: - The room

/// Everything clemii AI shows happens in this one place.
private struct AIRoom: View {
    let model: AIPlaceModel
    @State private var sample = VoiceSample()
    private static let change = AnyTransition.asymmetric(insertion: .opacity, removal: .opacity.animation(.easeOut(duration: 0.22)))

    var body: some View {
        ZStack(alignment: .top) {
            Color.clear
            ForEach(Brother.allCases, id: \.self) { AIBrother(brother: $0, model: model) }
            // What goes is gone before the next one is there.
            if model.stage == .learning { learning.transition(Self.change) } else { stage.transition(Self.change) }
        }
        .onChange(of: model.stage) { sample.stop() }
        .onDisappear { sample.stop() }
    }

    private var isOn: Bool { model.facts.isOn[model.feature] ?? false }
    private var isReady: Bool { model.facts.isReady[model.feature] ?? false }
    private var keys: [String] { ClemiiShortcuts.chord(model.feature == .orbit ? .assistant : .dictate).keyCaps }

    private var title: String {
        switch model.stage {
        case .allow: "Let clemii Help"
        case .voice: "Choose a Voice"
        case .room: model.isListening ? "I\u{2019}m Listening" : model.feature.rawValue
        default: model.feature == .updraft ? "Say It Roughly" : "Say What You Need"
        }
    }
    private var detail: String {
        switch model.stage {
        case .allow: "Only while you talk to it."
        case .voice: "\(model.facts.voice.line). This is how clemii answers you."
        case .room where model.isListening: "Let go when you\u{2019}re done."
        case .room where !isOn: "Off. Your key \(model.feature == .orbit ? "does nothing until you turn it on" : "writes your words as you say them")."
        case .room where !isReady: model.feature == .orbit ? "Almost there. A few things are still missing." : model.facts.need ?? "Almost there."
        case .room: model.feature == .updraft ? "Hold the key and talk. In every app." : "Hold the keys and say it. Press Esc to stop."
        default: model.feature == .updraft ? "clemii writes what you mean." : "clemii does it on your Mac."
        }
    }

    private var stage: some View {
        VStack(spacing: 0) {
            ZStack {
                switch model.stage {
                case .allow: RightsList(allowed: model.facts.allowed, size: 1.24).padding(.horizontal, 8).padding(.vertical, 12).frame(width: 424).modifier(Paper(radius: 26))
                case .voice: voice
                default:
                    if model.feature == .updraft { UpdraftScene(progress: model.progress, said: model.said) }
                    else { OrbitScene(progress: model.progress, said: model.said, example: model.example) }
                }
            }
            .frame(width: 460, height: 300).transition(.scale(scale: 0.9).combined(with: .opacity)).padding(.top, 66)
            Text(title).font(.system(size: 40, weight: .bold)).id(title).transition(.blurReplace).padding(.top, 34).accessibilityAddTraits(.isHeader)
            Text(detail).font(.system(size: 17)).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: 560).contentTransition(.opacity).padding(.top, 8)
                .accessibilityIdentifier("clemii.ai.detail")
            controls.padding(.top, 34)
            Spacer(minLength: 0)
        }
    }

    private var voice: some View {
        VStack(spacing: 30) {
            SpeakerScene(voice: model.facts.voice, isSpeaking: sample.isPlaying)
            StopSlide(name: "Voice", items: CoworkerVoiceChoice.allCases, label: \.name, chosen: Binding { model.facts.voice } set: { CoworkerVoiceChoice.current = $0; model.look(); sample.play($0) })
        }
    }

    @ViewBuilder private var controls: some View {
        switch model.stage {
        case .welcome:
            big("Set Up clemii AI") { model.go(.allow) }
            Button { model.panel = .setupModel } label: {
                HStack(spacing: 5) { Text(setupLine); Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)) }.contentShape(.rect)
            }
            .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(.secondary).padding(.top, 18).accessibilityHint("Choose another model")
            .popover(isPresented: Binding { model.panel == .setupModel } set: { if !$0, model.panel == .setupModel { model.panel = nil } }, arrowEdge: .bottom) { ModelPanel(model: model, feature: nil) }
        case .allow:
            if model.facts.hasAllRights { big("Continue") { model.nextAfterRights() } } else { big("Allow") { model.allow() } }
            quiet("Not Now") { model.nextAfterRights() }.opacity(model.facts.hasAllRights ? 0 : 1)
        case .voice:
            big("Continue") { CoworkerVoiceChoice.speaks = true; model.learn() }
            quiet("No Voice") { CoworkerVoiceChoice.speaks = false; model.learn() }
        default:
            VStack(spacing: 20) {
                ZStack {
                    if isOn, let part = model.facts.coming, model.feature == .updraft { ProgressView(value: part).frame(width: 260).accessibilityLabel("Downloading the model") }
                    else if isOn, !isReady { big(model.feature == .orbit ? "Finish Setup" : model.facts.needsAction ?? "Choose a Model") { model.finishRoom() }.accessibilityIdentifier("clemii.assistant.action") }
                    else {
                        HStack(spacing: 8) { ForEach(keys, id: \.self) { AIKey(name: $0, isDown: model.isListening) } }
                            .opacity(isOn ? 1 : 0.35).accessibilityElement(children: .ignore).accessibilityLabel("Hold " + keys.joined(separator: " and "))
                    }
                }
                .frame(height: 56)
                Toggle(isOn ? "On" : "Off", isOn: Binding { isOn } set: { model.turn(model.feature, on: $0) })
                    .toggleStyle(.switch).controlSize(.small).font(.system(size: 13)).foregroundStyle(.secondary)
                    .accessibilityLabel(model.feature.rawValue).accessibilityIdentifier(model.feature == .orbit ? "clemii.assistant.enabled" : "clemii.livewrite.enabled")
            }
        }
    }
    private var setupLine: String {
        CoworkerModelSettings.isCloud ? "Uses your ChatGPT plan" : (model.downloadSize.map { $0 + ". " } ?? "") + "Runs on this Mac"
    }
    private func big(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).frame(minWidth: 220) }.buttonStyle(.borderedProminent).controlSize(.extraLarge).keyboardShortcut(.defaultAction)
    }
    private func quiet(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action).buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(.secondary).padding(.top, 18)
    }

    // MARK: Learning

    private var learning: some View {
        let isDone = model.amount >= 1, lesson = isDone ? "Ready" : model.hasFailed ? "Not Finished" : model.part.title
        return VStack(spacing: 0) {
            Text("\(Int(model.amount * 100))").font(.system(size: 76, weight: .thin)).monospacedDigit().transaction { $0.animation = nil }.frame(height: 100).padding(.top, 236)
                .accessibilityLabel("\(Int(model.amount * 100)) percent")
            Text(lesson).font(.system(size: 36, weight: .semibold)).id(lesson).transition(.blurReplace).animation(.smooth(duration: 0.7), value: lesson).padding(.top, 166).accessibilityAddTraits(.isHeader)
            Text(isDone ? "Here we go." : model.hasFailed ? "Check your internet connection and try again." : model.timeLeft.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Getting everything ready.")
                .font(.system(size: 17)).foregroundStyle(.white.opacity(0.7)).padding(.top, 10)
            if model.hasFailed { big("Try Again") { model.learn() }.padding(.top, 20) }
            else { Text("You can go on using your Mac.").font(.system(size: 13)).foregroundStyle(.white.opacity(0.45)).padding(.top, 18) }
        }
        .foregroundStyle(.white)
    }
}

private struct AIKey: View {
    let name: String, isDown: Bool
    var body: some View {
        Text(name).font(.system(size: 20, weight: .medium)).foregroundStyle(isDown ? .white : .primary).padding(.horizontal, 14).frame(minWidth: 52).frame(height: 52)
            .background(isDown ? AnyShapeStyle(.tint) : AnyShapeStyle(Color(nsColor: .controlColor)), in: .rect(cornerRadius: 13, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(.separator) }
            .shadow(color: .black.opacity(isDown ? 0 : 0.14), radius: 2, y: 2).scaleEffect(isDown ? 0.92 : 1)
    }
}

// MARK: - In the window

@MainActor
final class AIPlaceViewController: NSViewController {
    let model: AIPlaceModel
    private var seen: NSObjectProtocol?

    init(model: AIPlaceModel) {
        self.model = model
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        LLMRuntime.shared.refreshAppleAvailability()
        let host = NSHostingView(rootView: AIPlaceView(model: model))
        // The window decides the size, not this page.
        host.sizingOptions = []
        view = host
        // The small windows and the controls in it follow.
        model.onLook = { [weak host] isDark in host?.appearance = isDark ? NSAppearance(named: .darkAqua) : nil }
        model.onLook(model.isDark)
    }
    override func viewDidAppear() {
        super.viewDidAppear()
        guard let window = view.window else { return }
        model.window = window
        model.appear()
        if let seen { NotificationCenter.default.removeObserver(seen) }
        seen = NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: window, queue: .main) { [weak self, weak window] _ in
            MainActor.assumeIsolated { if let window { self?.model.isSeen = window.occlusionState.contains(.visible) } }
        }
    }
    override func viewWillDisappear() {
        super.viewWillDisappear()
        if let seen { NotificationCenter.default.removeObserver(seen) }
        seen = nil
        model.leave()
    }
}
