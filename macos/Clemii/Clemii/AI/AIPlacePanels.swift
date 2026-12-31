import AppKit
import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

/// One small window beside the menu: a title, one line, what it is about.
struct AIPanel<Content: View>: View {
    let title: String, detail: String
    @ViewBuilder let content: () -> Content
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 17, weight: .bold)).padding(.horizontal, 10).accessibilityAddTraits(.isHeader)
            Text(detail).font(.system(size: 13)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 10).padding(.bottom, 12)
            content()
        }
        .padding(14).frame(width: 350, alignment: .leading)
    }
}

/// A line that can be chosen. The checkmark says which one is.
struct AIChoice<Trailing: View>: View {
    let title: String, line: String, isChosen: Bool
    var needsYou = false
    let action: () -> Void
    @ViewBuilder var trailing: () -> Trailing
    @State private var isUnder = false
    var body: some View {
        HStack(spacing: 8) {
            Button(action: action) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).font(.system(size: 14, weight: .medium))
                        Text(line).font(.system(size: 12)).foregroundStyle(needsYou ? AnyShapeStyle(ember) : AnyShapeStyle(.secondary)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityAddTraits(isChosen ? .isSelected : [])
            trailing()
            if isChosen { Image(systemName: "checkmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(.tint).accessibilityHidden(true) }
        }
        .padding(.horizontal, 10).padding(.vertical, 5).frame(minHeight: 48)
        .background(.primary.opacity(isUnder ? 0.06 : 0), in: .rect(cornerRadius: 9, style: .continuous)).onHover { isUnder = $0 }
    }
}
extension AIChoice where Trailing == EmptyView {
    init(title: String, line: String, isChosen: Bool, action: @escaping () -> Void) {
        self.init(title: title, line: line, isChosen: isChosen, action: action, trailing: { EmptyView() })
    }
}

// MARK: - Model

/// What clemii thinks with. Each ability keeps its own choice and its own consent for ChatGPT.
struct ModelPanel: View {
    let model: AIPlaceModel
    /// Nil while setting up: then the choice counts for both.
    let feature: AIFeature?
    private var library: AIModelLibrary { .shared }
    private var account: ChatGPTAccount { .shared }
    private var purpose: ChatGPTAccount.Purpose { feature == .updraft ? .liveWrite : .assistant }
    private var chosen: LLMProvider { feature == .updraft ? Settings.shared.llmProvider : CoworkerModelSettings.provider }

    var body: some View {
        let _ = model.revision
        AIPanel(title: "Model", detail: "What clemii thinks with.") {
            local(.qwen35_4b, "Understands you best.")
            if feature == .updraft { apple }
            local(.qwen35_2b, "Lighter, for smaller Macs.")
            chatGPT
        }
    }

    private func use(_ provider: LLMProvider) {
        if feature != .updraft { CoworkerModelSettings.select(provider) }
        // Setting up decides for writing too, unless that was decided before.
        if feature == .updraft { Settings.shared.llmProvider = provider } else if feature == nil, Settings.shared.llmProvider != .off { Settings.shared.llmProvider = provider }
        model.look()
    }

    @ViewBuilder private func local(_ provider: LLMProvider, _ line: String) -> some View {
        let item = LocalAIModel.intelligence(provider), isHere = library.installed(item), isBusy = library.busy(item), failure = library.failures[item]
        AIChoice(title: provider.displayName, line: failure ?? (isBusy ? library.detail(item) : isHere ? line + " On this Mac." : line + " \(provider.approxDownloadSize ?? "")"),
                 isChosen: chosen == provider && (isHere || feature == nil), needsYou: failure != nil) {
            // While setting up it is only chosen; the setup fetches it.
            if isHere || feature == nil { use(provider) } else if !isBusy { library.download(item) }
        } trailing: {
            if isBusy {
                ProgressView().controlSize(.small)
                Button("Cancel") { library.cancel(item) }.controlSize(.small)
            } else if !isHere, feature != nil {
                Button("Get") { library.download(item) }.controlSize(.small).accessibilityLabel("Download \(provider.displayName)")
            }
        }
        .contextMenu { if isHere, !isBusy { Button("Remove \(provider.displayName)\u{2026}", role: .destructive) { remove(item, effect: "What uses it stops until you choose another model.") } } }
        .accessibilityIdentifier("clemii.ai.model.\(item.id)")
    }

    private var apple: some View {
        let isReady = LLMRuntime.shared.isReady(provider: .appleIntelligence)
        return AIChoice(title: "Apple Intelligence", line: isReady ? "Already on your Mac." : "Turned off in System Settings, or not on this Mac.", isChosen: chosen == .appleIntelligence && isReady) { if isReady { use(.appleIntelligence) } }
            .disabled(!isReady).accessibilityIdentifier("clemii.ai.model.apple")
    }

    // MARK: ChatGPT

    @ViewBuilder private var chatGPT: some View {
        let isChosen = chosen == .chatGPT && account.hasConsent(purpose)
        AIChoice(title: "ChatGPT", line: chatGPTLine, isChosen: isChosen && account.isConnected, needsYou: isChosen && !account.isUsable, action: chooseChatGPT) {
            switch account.state {
            case .connecting: Button("Cancel") { account.cancelConnect() }.controlSize(.small)
            case .connected(_, false): Button("Allow") { chooseChatGPT() }.controlSize(.small)
            default: EmptyView()
            }
        }
        .accessibilityIdentifier("clemii.ai.model.chatgpt")
        if account.isConnected {
            VStack(alignment: .leading, spacing: 8) {
                if !account.models.isEmpty {
                    Picker("ChatGPT model", selection: Binding { Settings.shared.chatGPTModel ?? "" } set: { Settings.shared.chatGPTModel = $0 }) {
                        ForEach(account.models, id: \.slug) { Text($0.displayName).tag($0.slug) }
                    }
                    .controlSize(.small).fixedSize()
                }
                HStack(spacing: 14) {
                    Button("Manage Usage\u{2026}") { NSWorkspace.shared.open(ChatGPTAccount.manageUsageURL) }
                    Button("Disconnect\u{2026}") { model.ask { ChatGPTAccount.shared.disconnectReporting(in: $0) } }
                }
                .buttonStyle(.link)
            }
            .font(.system(size: 12)).padding(.horizontal, 10).padding(.top, 6)
        }
    }
    private var chatGPTLine: String {
        switch account.state {
        case .failed(let message): message
        case .connecting: "Finish signing in in your browser."
        case .connected(let email, false): "\(email ?? "Signed in"). Plan use is not allowed yet."
        case .connected where account.isLimitPaused: "Plan limit reached. This Mac takes over for now."
        default: "Uses your plan. What you \(feature == .updraft ? "dictate" : "ask") goes to OpenAI."
        }
    }
    /// Orbit shares far more than Updraft, so each asks for itself. While setting up both ask, one after the other.
    private func chooseChatGPT() {
        let feature = feature, purpose = purpose
        model.ask { window in
            ChatGPTAccount.shared.withConsent(for: purpose, in: window) {
                if feature == .updraft { Settings.shared.llmProvider = .chatGPT; Settings.shared.liveWriteEnabled = true } else { CoworkerModelSettings.select(.chatGPT) }
                model.look()
                guard feature == nil, Settings.shared.llmProvider == .off else { return }
                model.ask { ChatGPTAccount.shared.withConsent(for: .liveWrite, in: $0) { Settings.shared.llmProvider = .chatGPT; Settings.shared.liveWriteEnabled = true } }
            }
        }
    }

    private func remove(_ item: LocalAIModel, effect: String) { AIPlaceView.confirmRemoval(of: item, effect: effect, model: model) }
}

// MARK: - Mode

struct ModePanel: View {
    let model: AIPlaceModel
    var body: some View {
        AIPanel(title: "Mode", detail: "Who does the clicking.") {
            ForEach(OrbitMode.allCases) { mode in
                AIChoice(title: mode.name, line: mode.line, isChosen: model.facts.mode == mode) { OrbitMode.current = mode; model.look() }
            }
        }
    }
}

// MARK: - Voice

/// Plays the short samples that come with the app, so a voice is heard before it is fetched.
@MainActor @Observable
final class VoiceSample: NSObject, AVAudioPlayerDelegate {
    private(set) var isPlaying = false
    @ObservationIgnored private var player: AVAudioPlayer?
    func play(_ voice: CoworkerVoiceChoice) {
        stop()
        guard let url = Bundle.main.url(forResource: "voice-\(voice.name.lowercased())", withExtension: "m4a"), let next = try? AVAudioPlayer(contentsOf: url) else { return }
        next.delegate = self
        player = next
        isPlaying = next.play()
    }
    func stop() { player?.stop(); player = nil; isPlaying = false }
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.isPlaying = false }
    }
}

struct VoicePanel: View {
    let model: AIPlaceModel
    @State private var sample = VoiceSample()
    var body: some View {
        let _ = model.revision
        let library = AIModelLibrary.shared, speaks = model.facts.speaks, isBusy = library.busy(.voice), isHere = library.installed(.voice)
        AIPanel(title: "Voice", detail: "How clemii talks to you. In English.") {
            HStack {
                Text("Spoken answers"); Spacer()
                Toggle("Spoken answers", isOn: Binding { speaks } set: { CoworkerVoiceChoice.speaks = $0; if !$0 { sample.stop() } }).labelsHidden().toggleStyle(.switch).controlSize(.small)
                    .accessibilityIdentifier("clemii.assistant.voice")
            }
            .font(.system(size: 14)).padding(.horizontal, 10).padding(.bottom, 8)
            ForEach(CoworkerVoiceChoice.allCases) { voice in
                AIChoice(title: voice.name, line: voice.line, isChosen: model.facts.voice == voice) { CoworkerVoiceChoice.current = voice; sample.play(voice) }
            }
            .disabled(!speaks).opacity(speaks ? 1 : 0.4)
            if speaks, !isHere || isBusy {
                HStack {
                    Text(isBusy ? library.detail(.voice) : library.failures[.voice] ?? "The voice is not on this Mac yet.").font(.system(size: 12)).foregroundStyle(.secondary)
                    Spacer()
                    if isBusy { Button("Cancel") { library.cancel(.voice) }.controlSize(.small) } else { Button("Get") { library.download(.voice) }.controlSize(.small).accessibilityLabel("Download the voice") }
                }
                .padding(.horizontal, 10).padding(.top, 10)
            } else if isHere, !speaks {
                Button("Remove the voice from this Mac\u{2026}") { AIPlaceView.confirmRemoval(of: .voice, effect: "clemii answers in writing until you get it again.", model: model) }
                    .buttonStyle(.link).font(.system(size: 12)).padding(.horizontal, 10).padding(.top, 10)
            }
        }
        .onDisappear { sample.stop() }
    }
}

// MARK: - Permissions

struct RightsList: View {
    let allowed: Set<AIRight>
    var size: CGFloat = 1
    var body: some View {
        VStack(spacing: 0) {
            ForEach(AIRight.allCases) { right in
                let isAllowed = allowed.contains(right)
                HStack(spacing: 12 * size) {
                    Image(systemName: right.symbol).font(.system(size: 18 * size, weight: .medium)).frame(width: 30 * size)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(right.name).font(.system(size: 14 * size, weight: .medium))
                        Text(right.reason).font(.system(size: 11.5 * size)).foregroundStyle(.secondary)
                    }
                    .lineLimit(1).fixedSize()
                    Spacer(minLength: 0)
                    // It shows what macOS says. The switch itself is in System Settings.
                    Capsule().fill(isAllowed ? AnyShapeStyle(Color.green) : AnyShapeStyle(.quaternary)).frame(width: 34 * size, height: 20 * size)
                        .overlay(alignment: isAllowed ? .trailing : .leading) { Circle().fill(.white).shadow(color: .black.opacity(0.18), radius: 2, y: 1).padding(2 * size) }
                }
                .padding(.horizontal, 10).frame(height: 56 * size)
                .accessibilityElement(children: .ignore).accessibilityLabel(right.name).accessibilityValue(isAllowed ? "Allowed" : "Not allowed yet")
                .accessibilityIdentifier("clemii.assistant.\(right).status")
            }
        }
    }
}

struct RightsPanel: View {
    let model: AIPlaceModel
    var body: some View {
        AIPanel(title: "Permissions", detail: "You can change them at any time in System Settings.") {
            RightsList(allowed: model.facts.allowed)
            if !model.facts.hasAllRights { Button("Allow") { model.allow() }.controlSize(.large).padding(.horizontal, 10).padding(.top, 10) }
        }
    }
}

// MARK: - Remembered

/// What Orbit learned to do faster. Only the way, never what was typed or found.
struct RememberedPanel: View {
    let model: AIPlaceModel
    var body: some View {
        let _ = model.revision
        let ways = OrbitMemories.shared.all
        AIPanel(title: "Remembered", detail: "What worked before goes faster next time. It stays on this Mac.") {
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(ways) { way in
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(way.title).font(.system(size: 14, weight: .medium)).help(way.title)
                                Text(way.place).font(.system(size: 11.5)).foregroundStyle(.secondary)
                            }
                            .lineLimit(1)
                            Spacer(minLength: 0)
                            Button("Forget") { OrbitMemories.shared.forget(way.id); refresh() }.controlSize(.small).accessibilityLabel("Forget \(way.title)")
                        }
                        .padding(.horizontal, 10).frame(height: 48)
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize).frame(height: min(CGFloat(ways.count), 5.5) * 48)
            Button("Forget Everything") { OrbitMemories.shared.forgetAll(); refresh() }.controlSize(.large).padding(.horizontal, 10).padding(.top, 10)
        }
    }
    private func refresh() {
        if OrbitMemories.shared.all.isEmpty { model.panel = nil }
        model.look()
    }
}

// MARK: - Personas

struct PersonaPanel: View {
    let model: AIPlaceModel
    var body: some View {
        let _ = model.revision
        let settings = Settings.shared, isOn = settings.dictationPersonaEnabled
        AIPanel(title: "Personas", detail: "How your texts sound.") {
            AIChoice(title: "Automatic", line: "clemii decides. Best for most.", isChosen: !isOn) { settings.dictationPersonaEnabled = false }
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(settings.profiles) { profile in
                        AIChoice(title: profile.name, line: PersonaEditing.summary(profile), isChosen: isOn && settings.activeProfileID == profile.id) { settings.activeProfileID = profile.id } trailing: {
                            Button("Edit") { edit(profile, isNew: false) }.controlSize(.small).accessibilityLabel("Edit \(profile.name)")
                        }
                    }
                }
            }
            .scrollBounceBehavior(.basedOnSize).frame(height: min(CGFloat(settings.profiles.count), 5.5) * 48)
            Menu("New Persona") {
                Button("Write for Me") { edit(PersonaEditing.fresh(.compose), isNew: true) }
                Button("Clean Up My Words") { edit(PersonaEditing.fresh(.correct), isNew: true) }
            }
            .menuStyle(.button).controlSize(.large).fixedSize().padding(.horizontal, 10).padding(.top, 10)
        }
    }
    private func edit(_ profile: Profile, isNew: Bool) { model.ask { PersonaEditing.present(profile, isNew: isNew, in: $0) } }
}

/// The editor as a sheet on the window, and what happens to the list after it.
@MainActor
enum PersonaEditing {
    static func fresh(_ mode: Profile.Mode) -> Profile { Profile(id: UUID(), name: unique("New persona"), systemPrompt: "", creativity: 0.3, mode: mode) }

    static func present(_ profile: Profile, isNew: Bool, in parent: NSWindow) {
        let settings = Settings.shared
        let editor = PersonaEditorSheetController(profile: profile, isNew: isNew, aiReady: settings.llmProvider != .off && LLMRuntime.shared.isActiveProviderReady, canDelete: !isNew && settings.profiles.count > 1)
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 540, height: 480), styleMask: [.titled], backing: .buffered, defer: false)
        panel.title = isNew ? "New Persona" : "Edit Persona"
        panel.contentViewController = editor
        let dismiss = { [weak parent, weak panel] in if let panel { parent?.endSheet(panel) } }
        editor.onCancel = dismiss
        editor.onSave = { draft in
            var profiles = settings.profiles
            if let index = profiles.firstIndex(where: { $0.id == draft.id }) { profiles[index] = draft } else { profiles.append(draft) }
            settings.profiles = profiles
            if isNew { settings.activeProfileID = draft.id }
            dismiss()
        }
        editor.onDuplicate = { draft in
            let copy = Profile(id: UUID(), name: unique("\(draft.name) copy"), systemPrompt: draft.systemPrompt, creativity: draft.creativity, iconName: draft.iconName, mode: draft.mode)
            settings.profiles += [copy]
            settings.activeProfileID = copy.id
            dismiss()
        }
        editor.onDelete = { id in
            let left = settings.profiles.filter { $0.id != id }
            guard let first = left.first else { return }
            // Read before the list changes: choosing another one would switch personas on.
            let wasActive = settings.activeProfileID == id, wasOn = settings.dictationPersonaEnabled, wasWriting = settings.liveWriteEnabled
            settings.profiles = left
            if wasActive { settings.activeProfileID = first.id; settings.dictationPersonaEnabled = wasOn; settings.liveWriteEnabled = wasWriting }
            dismiss()
        }
        parent.beginSheet(panel)
    }

    static func unique(_ base: String) -> String {
        let names = Set(Settings.shared.profiles.map(\.name))
        guard names.contains(base) else { return base }
        return "\(base) \((2...).first { !names.contains("\(base) \($0)") }!)"
    }

    /// Only an unmodified built-in is described; its own instructions are the truth for all others.
    static func summary(_ profile: Profile) -> String {
        if let original = Profile.seededProfiles.first(where: { $0.id == profile.id }), original.systemPrompt == profile.systemPrompt {
            switch profile.id {
            case Profile.SeedID.polish: return "Clear, in your words."
            case Profile.SeedID.business: return "Formal and to the point."
            case Profile.SeedID.casual: return "Like to a friend."
            case Profile.SeedID.slack: return "Short, no greeting."
            case Profile.SeedID.codeComment: return "For developers."
            default: break
            }
        }
        let text = profile.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        return text.isEmpty ? "Add your own instructions." : text
    }
}

// MARK: - Quiet Apps

/// The real apps and websites where words stay as they are said.
struct QuietPanel: View {
    let model: AIPlaceModel
    @State private var site = ""
    @State private var isWrong = false
    private var settings: Settings { .shared }
    private var isStandard: Bool {
        settings.liveWriteAppExceptions == LiveWriteApps.normalized(LiveWriteApps.standard) && Set(settings.liveWriteWebsiteExceptions) == Set(LiveWriteApps.standardWebsites)
    }

    var body: some View {
        let _ = model.revision
        let apps = LiveWriteApps.onThisMac, sites = settings.liveWriteWebsiteExceptions
        AIPanel(title: "Quiet Apps", detail: "Here your words stay just as you say them.") {
            HStack {
                heading("Apps"); Spacer()
                Menu {
                    // What is open right now is most likely what you want to add.
                    ForEach(open.filter { app in !apps.contains { $0.bundleIdentifier.caseInsensitiveCompare(app.bundleIdentifier) == .orderedSame } }, id: \.bundleIdentifier) { app in
                        Button { add([app]) } label: { Label { Text(app.displayName) } icon: { Image(nsImage: Self.picture(app.bundleIdentifier, size: 16)) } }
                    }
                    Divider()
                    Button("Choose from Applications\u{2026}", action: choose)
                } label: { Label("Add App", systemImage: "plus").labelStyle(.titleAndIcon) }
                    .menuStyle(.button).menuIndicator(.hidden).controlSize(.small).fixedSize()
            }
            .padding(.horizontal, 10).frame(height: 28)
            list(apps.count) {
                ForEach(apps, id: \.bundleIdentifier) { app in
                    QuietRow(name: app.displayName) { Image(nsImage: Self.picture(app.bundleIdentifier, size: 24)) } remove: {
                        settings.liveWriteAppExceptions.removeAll { $0.bundleIdentifier.caseInsensitiveCompare(app.bundleIdentifier) == .orderedSame }
                    }
                }
            }
            heading("Websites").padding(.horizontal, 10).frame(height: 28).padding(.top, 14)
            HStack(spacing: 8) {
                TextField("example.com", text: $site).textFieldStyle(.roundedBorder).controlSize(.large).onSubmit(addSite).onChange(of: site) { isWrong = false }
                    .accessibilityLabel("Website where your words stay as you say them")
                Button("Add", action: addSite).controlSize(.large).disabled(site.isEmpty)
            }
            .padding(.horizontal, 10).padding(.bottom, 6)
            if isWrong { Text("Type an address like example.com.").font(.system(size: 12)).foregroundStyle(ember).padding(.horizontal, 10).padding(.bottom, 6) }
            list(sites.count) {
                ForEach(sites, id: \.host) { site in
                    QuietRow(name: site.host) { Image(systemName: "globe").font(.system(size: 16)).foregroundStyle(.secondary).frame(width: 24, height: 24) } remove: {
                        settings.liveWriteWebsiteExceptions.removeAll { $0.host == site.host }
                    }
                }
            }
            if !isStandard {
                Button("Reset to Standard") { withAnimation(.smooth(duration: 0.25)) { settings.resetLiveWriteAppExceptions(); model.look() } }
                    .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(.secondary).padding(.horizontal, 10).padding(.top, 12)
            }
        }
    }

    private func heading(_ title: String) -> some View { Text(title).font(.system(size: 13, weight: .semibold)) }
    /// Grows with its rows and scrolls past five.
    private func list(_ count: Int, @ViewBuilder _ rows: () -> some View) -> some View {
        ScrollView { VStack(spacing: 0) { rows() } }.scrollBounceBehavior(.basedOnSize).frame(height: min(CGFloat(count), 5.5) * 38)
    }
    private func add(_ apps: [LiveWriteAppException]) { withAnimation(.smooth(duration: 0.25)) { settings.liveWriteAppExceptions += apps; model.look() } }
    /// Takes whatever is pasted: an address, a link, a page.
    private func addSite() {
        guard let new = Self.website(site) else { isWrong = !site.isEmpty; return }
        withAnimation(.smooth(duration: 0.25)) { settings.liveWriteWebsiteExceptions += [new]; model.look() }
        site = ""
    }
    static func website(_ text: String) -> VerifiedMessageWebsiteException? {
        VerifiedMessageWebsiteException(host: text).flatMap { $0.host.contains(".") && !$0.host.contains(" ") ? $0 : nil }
    }
    private var open: [LiveWriteAppException] {
        NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
            .compactMap { app in app.bundleIdentifier.map { LiveWriteAppException(bundleIdentifier: $0, displayName: app.localizedName ?? $0) } }
            .sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
    }
    private func choose() {
        model.ask { window in
            let panel = NSOpenPanel()
            panel.message = "clemii leaves your words alone in the apps you choose."
            panel.prompt = "Add"
            panel.directoryURL = URL(filePath: "/Applications", directoryHint: .isDirectory)
            (panel.allowedContentTypes, panel.allowsMultipleSelection, panel.canChooseDirectories) = ([.application], true, false)
            panel.beginSheetModal(for: window) { answer in
                guard answer == .OK else { return }
                add(panel.urls.compactMap { url in
                    Bundle(url: url)?.bundleIdentifier.map { LiveWriteAppException(bundleIdentifier: $0, displayName: FileManager.default.displayName(atPath: url.path)) }
                })
                model.panel = .quiet
            }
        }
    }
    static func picture(_ id: String, size: CGFloat) -> NSImage {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id), let image = NSWorkspace.shared.icon(forFile: url.path).copy() as? NSImage else {
            return NSImage(systemSymbolName: "app.dashed", accessibilityDescription: nil) ?? NSImage()
        }
        image.size = NSSize(width: size, height: size)
        return image
    }
}

private struct QuietRow<Picture: View>: View {
    let name: String
    @ViewBuilder let picture: () -> Picture
    let remove: () -> Void
    @State private var isUnder = false
    var body: some View {
        HStack(spacing: 10) {
            picture().accessibilityHidden(true)
            Text(name).font(.system(size: 14)).lineLimit(1)
            Spacer(minLength: 0)
            Button { withAnimation(.smooth(duration: 0.25)) { remove() } } label: {
                Image(systemName: "minus.circle.fill").font(.system(size: 15)).symbolRenderingMode(.hierarchical).foregroundStyle(.secondary).padding(4).contentShape(.rect)
            }
            .buttonStyle(.plain).opacity(isUnder ? 1 : 0.45).accessibilityLabel("Remove \(name)")
        }
        .padding(.horizontal, 10).frame(height: 38)
        .background(.primary.opacity(isUnder ? 0.05 : 0), in: .rect(cornerRadius: 8, style: .continuous)).onHover { isUnder = $0 }
    }
}
