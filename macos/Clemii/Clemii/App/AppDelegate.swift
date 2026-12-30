import ClemiiMeetings
import Cocoa
import Combine
import OSLog

@main
enum ClemiiMain {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        // Hold a strong reference so the delegate isn't released before the runloop starts.
        // NSApplication only holds it weakly.
        objc_setAssociatedObject(app, &ClemiiMain.delegateKey, delegate, .OBJC_ASSOCIATION_RETAIN)
        app.delegate = delegate
        app.run()
    }
    private static var delegateKey: UInt8 = 0
}

final class AppDelegate: NSObject, NSApplicationDelegate {

    static let log = Logger(subsystem: "com.decentralfreedom.clemii", category: "App")
    private static let maximumServiceSelectionLength = 100_000

    private var menuBarController: MenuBarController?
    private var dictationCoordinator: DictationCoordinator?
    private var settingsWindowController: SettingsWindowController?
    private var onboardingWindowController: OnboardingWindowController?
    private var lastExternalApplication: NSRunningApplication?
    private var updateManager: ClemiiUpdateManager?
    private let assistantWindowController = AssistantCompanionController()
    private var aiSwitches: Set<AnyCancellable> = []
    #if DEBUG
    private var previewWindowController: NSWindowController?
    private var glassDebugJourneyController: HUDGlassDebugJourneyController?
    private var personaWheelDebugJourneyController: PersonaWheelDebugJourneyController?
    private var selectionEditorDebugJourney: ClemiiSelectionEditor?
    private var selectionEditorPreviewVoiceIsListening = false
    private var selectionEditorPreviewReturnObserver: NSObjectProtocol?
    #endif

    /// Opened again from Applications or Spotlight while it runs: with a hidden menu bar nothing else would show.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        // The recording pill counts as a visible window too, so only clemii's own window is asked.
        guard dictationCoordinator != nil, settingsWindowController?.window?.isVisible != true else { return true }
        if let onboarding = onboardingWindowController?.window, onboarding.isVisible || onboarding.isMiniaturized { return true }
        showClemii(destination: settingsWindowController?.currentDestination ?? .dashboard)
        return false
    }

    /// "Open With" in Finder, or a file dropped on the icon in the Dock. It becomes a meeting.
    func application(_ application: NSApplication, open urls: [URL]) {
        let files = urls.filter { $0.isFileURL && SoundImport.reads($0) }
        if !files.isEmpty { Meetings.shared.add(files) }
    }

    func applicationDidFinishLaunching(_ aNotification: Notification) {
        #if DEBUG
        // The opt-in model evaluation is text-only. Do not register hotkeys,
        // preload audio, show onboarding, or start background app services.
        // Every run of the tests counts, also one without the switch: it must never open a window.
        if TestHost.isActive
            || ProcessInfo.processInfo.environment["CLEMII_OPERATION_AB"] == "1" { return }
        if showPersonaWheelJourneyIfRequested() { return }
        if showNativeHUDGlassJourneyIfRequested() { return }
        if showSelectionEditorJourneyIfRequested() { return }
        if showAssistantJourneyIfRequested() { return }
        if showControlCenterPreviewIfRequested() { return }
        #endif

        // Create the updater at launch, so Release builds check for updates in the
        // background without waiting for Check for Updates... in the menu bar.
        updateManager = ClemiiUpdateManager()
        Settings.shared.migrateToLiveWrite()
        let coordinator = DictationCoordinator()
        self.dictationCoordinator = coordinator
        updateManager?.isPipelineIdle = { [weak coordinator] in (coordinator?.isPipelineIdle ?? true) && Meetings.shared.isIdle }
        updateManager?.whenPipelineIdle = { [weak self] in self?.whenAllIsIdle($0) }
        AIModelLibrary.shared.coordinator = coordinator
        AIModelLibrary.shared.assistantIsWorking = { [weak self] in self?.assistantWindowController.isWorking == true }
        coordinator.onBeginAssistant = { [weak self] in
            guard let self else { return nil }
            guard self.assistantCanStart() else { return nil }
            return self.assistantWindowController.beginListening(from: self.currentExternalApplication())
        }
        // Turning the Assistant off ends its conversation, and any AI switch frees models it no longer needs.
        Settings.shared.didChange.map { Settings.shared.assistantEnabled }.removeDuplicates().dropFirst()
            .filter { !$0 }
            .sink { [weak self] _ in self?.assistantWindowController.dismiss() }
            .store(in: &aiSwitches)
        Settings.shared.didChange.sink { ModelResidency.releaseUnused() }.store(in: &aiSwitches)
        coordinator.onAssistantCaptureState = { [weak self] id, state in
            self?.assistantWindowController.captureState(state, turnID: id)
        }
        coordinator.onAssistantLevel = { [weak self] level in self?.assistantWindowController.updateLevel(level) }
        coordinator.onAssistantTranscript = { [weak self] id, text in
            self?.assistantWindowController.receiveTranscript(text, sessionID: id)
        }
        coordinator.onAssistantHeard = { [weak self] id, text in self?.assistantWindowController.receivePartial(text, sessionID: id) }
        assistantWindowController.onSettings = { [weak self] in
            self?.showClemii(destination: .assistant)
        }
        assistantWindowController.onMicrophone = { [weak coordinator] in coordinator?.toggleAssistantRecording() }
        assistantWindowController.onCancelRecording = { [weak coordinator] in coordinator?.cancelAssistantRecording() }
        coordinator.onShowPersonaSettings = { [weak self] in
            let needsSetup = Settings.shared.llmProvider == .off
                || !LLMRuntime.shared.isActiveProviderReady
            self?.showClemii(destination: .liveWrite(focusEnableAI: needsSetup))
        }
        Meetings.shared.onShow = { [weak self] in self?.showClemii(destination: .meeting(id: $0)) }
        Meetings.shared.onMessage = { [weak coordinator] in coordinator?.hud.flash(message: $0) }
        Meetings.shared.onMicrophoneMissing = { [weak self] in self?.showClemii(destination: .permissions(focusFirstMissing: true)) }
        Meetings.shared.start()
        startTrackingExternalApplications()
        DockPresence.shared.previousApplication = { [weak self] in self?.currentExternalApplication() }
        DockPresence.shared.start()

        let menuBar = MenuBarController(coordinator: coordinator, updateReadiness: updateManager?.readiness)
        menuBar.onShowSettings = { [weak self] destination in self?.showClemii(destination: destination) }
        menuBar.onShowOnboarding = { [weak self] in self?.showOnboarding() }
        menuBar.onCheckForUpdates = { [weak self] in self?.updateManager?.checkForUpdates() }
        // From the run loop: inside a block of the main queue the app could not finish its work first,
        // and would stand still with a recording going on.
        menuBar.onQuit = { NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0) }
        menuBar.install()
        self.menuBarController = menuBar

        // Let the HUD anchor itself under our menu-bar icon when the user picks the
        // "top of screen" position.
        coordinator.hud.statusItemFrameProvider = { [weak menuBar] in
            menuBar?.statusItemScreenFrame()
        }

        // Always boot the coordinator (loads the bundled model in the background, starts the
        // hotkey monitor). Onboarding shows on top of that flow if needed.
        coordinator.start()
        // Warm an already-downloaded selected writing model shortly after
        // launch. This never blocks startup and shares the same load task with
        // a prompt if the user opens Edit with AI immediately.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(750))
            if Settings.shared.activeDictationProfile != nil { LLMRuntime.shared.preload() }
        }
        TypingActivityMonitor.shared.startObservingSettings()
        // Apple may deliver a service request as soon as this is assigned, so register
        // only after the coordinator and source-app tracking are fully ready.
        NSApp.servicesProvider = self

        if !Settings.shared.didCompleteOnboarding || OnboardingFlowModel.isReplay {
            DispatchQueue.main.async { [weak self] in self?.showOnboarding() }
        }
        #if DEBUG
        // UI journeys open the real settings window, backed by the live coordinator.
        if ProcessInfo.processInfo.arguments.contains("--open-ai-settings") {
            DispatchQueue.main.async { [weak self] in self?.showClemii(destination: .ai) }
        }
        if ProcessInfo.processInfo.arguments.contains("--open-transcription-settings") {
            DispatchQueue.main.async { [weak self] in self?.showClemii(destination: .transcription) }
        }
        if ProcessInfo.processInfo.arguments.contains("--open-general-settings") {
            DispatchQueue.main.async { [weak self] in self?.showClemii(destination: .general) }
        }
        if ProcessInfo.processInfo.arguments.contains("--open-keyboard-shortcuts") {
            DispatchQueue.main.async { [weak self] in self?.showKeyboardShortcuts() }
        }
        #endif
    }

    // MARK: Menu actions (ClemiiMenuActions), reached through the responder chain

    @objc func showSettingsFromMenu(_ sender: Any?) {
        showClemii(destination: .general)
    }

    @objc func showKeyboardShortcutsFromMenu(_ sender: Any?) {
        showKeyboardShortcuts()
    }

    /// KS-001: the shortcut list opens as a sheet on the control center window, which is
    /// brought up first, on the page it was on, when it is not open.
    private func showKeyboardShortcuts() {
        if settingsWindowController?.window?.isVisible != true {
            showClemii(destination: settingsWindowController?.currentDestination ?? .general)
        } else if let win = settingsWindowController?.window {
            DockPresence.shared.present(win)
        }
        settingsWindowController?.showKeyboardShortcuts()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    private func showAssistant() {
        guard Settings.shared.assistantEnabled else { return assistantIsOff() }
        guard dictationCoordinator?.canOpenAssistant == true else {
            dictationCoordinator?.hud.flash(message: "Finish the current recording first")
            return
        }
        guard assistantCanStart() else { return }
        assistantWindowController.open(from: currentExternalApplication())
    }

    /// The one gate for every way into the assistant: ⌃ Fn, its microphone button and the menu.
    private func assistantCanStart() -> Bool {
        let ready = !AIModelLibrary.shared.isRemoving && AssistantSetupSnapshot.modelsInstalled
        switch AssistantEntry.decide(enabled: Settings.shared.assistantEnabled, ready: ready) {
        case .start: return true
        case .setup: showClemii(destination: .assistant); return false
        case .off: assistantIsOff(); return false
        }
    }

    private func assistantIsOff() {
        dictationCoordinator?.hud.flash(message: "Orbit is off. Turn it on in clemii AI.")
    }

    /// While one is waited for, the other may begin: both have to be idle in the same moment.
    private func whenAllIsIdle(_ action: @escaping () -> Void) {
        Meetings.shared.whenIdle { [weak self] in
            guard let coordinator = self?.dictationCoordinator else { return action() }
            coordinator.whenPipelineIdle { if Meetings.shared.isIdle { action() } else { self?.whenAllIsIdle(action) } }
        }
    }

    /// A recording is completed and typed words are saved before the app ends.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if Meetings.shared.isAdding {
            let alert = NSAlert()
            (alert.messageText, alert.informativeText) = ("A recording is still being added", "If you quit now, it is not added. The file itself stays as it is.")
            alert.addButton(withTitle: "Keep Adding")
            alert.addButton(withTitle: "Quit")
            NSApp.activate()
            if alert.runModal() == .alertFirstButtonReturn { return .terminateCancel }
        }
        settingsWindowController?.flush()
        guard Meetings.shared.hasUnsaved else { return .terminateNow }
        Task {
            await Meetings.shared.close()
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        TypingActivityMonitor.shared.stopAndFlush()
        // Everything is saved. A model that is still loading must not meet its own library being taken down,
        // so this runs first on the way out and leaves the rest to the Mac.
        atexit { _exit(0) }
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    /// Treats the Services request as explicit user intent, then uses the same
    /// fail-closed contextual resolver as the global Compose shortcut. Arbitrary
    /// selected text is never preloaded or claimed as Clemii-authored source.
    @objc func editSelection(
        _ pasteboard: NSPasteboard,
        userData: String?,
        error: AutoreleasingUnsafeMutablePointer<NSString?>
    ) {
        guard let selectedText = pasteboard.string(forType: .string),
              !selectedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            error.pointee = "Select some text first"
            return
        }
        guard selectedText.count <= Self.maximumServiceSelectionLength else {
            error.pointee = "The selected text is too long to edit with clemii"
            return
        }
        guard let sourceApplication = currentExternalApplication() else {
            error.pointee = "clemii could not identify the app containing the selection"
            return
        }

        Self.log.notice(
            "Received a Services selection of \(selectedText.count) characters from \(sourceApplication.bundleIdentifier ?? "unknown", privacy: .public)"
        )
        dictationCoordinator?.editSelectionWithClemii(
            sourceApplication: sourceApplication
        )
    }

    private func startTrackingExternalApplications() {
        if let frontmost = currentExternalApplication() {
            lastExternalApplication = frontmost
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(workspaceApplicationDidActivate(_:)),
            name: NSWorkspace.didActivateApplicationNotification,
            object: nil
        )
    }

    @objc private func workspaceApplicationDidActivate(_ notification: Notification) {
        guard let application = notification.userInfo?[NSWorkspace.applicationUserInfoKey]
                as? NSRunningApplication,
              application.processIdentifier != ProcessInfo.processInfo.processIdentifier else {
            return
        }
        lastExternalApplication = application
    }

    private func currentExternalApplication() -> NSRunningApplication? {
        let currentProcessID = ProcessInfo.processInfo.processIdentifier
        if let frontmost = NSWorkspace.shared.frontmostApplication,
           frontmost.processIdentifier != currentProcessID {
            return frontmost
        }
        return lastExternalApplication
    }

    private func showClemii(destination: ClemiiDestination) {
        if settingsWindowController == nil {
            settingsWindowController = SettingsWindowController(
                coordinator: dictationCoordinator!,
                updateCheckPreference: updateManager?.updateCheckPreference
            )
        }
        guard let win = settingsWindowController?.window else { return }
        Self.centerOnActiveScreen(win)
        settingsWindowController?.show(destination: destination)
        DockPresence.shared.present(win)
    }

    private func showOnboarding() {
        if onboardingWindowController == nil {
            onboardingWindowController = OnboardingWindowController(coordinator: dictationCoordinator!) { [weak self] in
                guard let self else { return }
                Settings.shared.didCompleteOnboarding = true
                self.onboardingWindowController?.close()
                self.onboardingWindowController = nil
                self.showClemii(destination: .dashboard)
            }
        }
        guard let win = onboardingWindowController?.window else { return }
        Self.centerOnActiveScreen(win)
        DockPresence.shared.present(win)
    }

    private static func centerOnActiveScreen(_ window: NSWindow) {
        let screen = NSScreen.main ?? NSScreen.screens.first
        guard let visible = screen?.visibleFrame else { window.center(); return }
        let size = window.frame.size
        let origin = NSPoint(
            x: visible.midX - size.width / 2,
            y: visible.midY - size.height / 2
        )
        window.setFrameOrigin(origin)
    }

    #if DEBUG
    private func showPersonaWheelJourneyIfRequested() -> Bool {
        guard ProcessInfo.processInfo.arguments.contains(where: {
            $0.hasPrefix("--preview-persona-wheel")
        }) else {
            return false
        }
        let controller = PersonaWheelDebugJourneyController()
        personaWheelDebugJourneyController = controller
        controller.show()
        return true
    }

    private func showNativeHUDGlassJourneyIfRequested() -> Bool {
        guard ProcessInfo.processInfo.arguments.contains("--preview-native-hud-glass") else {
            return false
        }
        let controller = HUDGlassDebugJourneyController()
        glassDebugJourneyController = controller
        controller.show()
        return true
    }

    private func showSelectionEditorJourneyIfRequested() -> Bool {
        guard ProcessInfo.processInfo.arguments.contains("--preview-selection-editor") else {
            return false
        }
        if ProcessInfo.processInfo.arguments.contains("--preview-light-appearance") {
            NSApp.appearance = NSAppearance(named: .aqua)
        } else if ProcessInfo.processInfo.arguments.contains("--preview-dark-appearance") {
            NSApp.appearance = NSAppearance(named: .darkAqua)
        }
        let editor = ClemiiSelectionEditor { text, instruction, _, _ in
            try await Task.sleep(for: .milliseconds(320))
            if instruction.localizedCaseInsensitiveContains("short") {
                return "People can test the microphone during onboarding, making clemii easier to understand."
            }
            if instruction.localizedCaseInsensitiveContains("smart") {
                return "People can test the microphone directly in onboarding, creating a more intuitive and immediately understandable product experience."
            }
            if instruction.localizedCaseInsensitiveContains("friendly") {
                return "People can try the microphone during onboarding, so clemii feels natural from the very first moment."
            }
            if instruction.localizedCaseInsensitiveContains("explain") {
                return "<message>Three things would make it land better.\n\nLead with the ask. People skim, so the request works best as the first line, with the details after it.\n\nName the change. A concrete example tells everyone exactly what to try, and it still makes sense next week.\n\nDrop the filler. Without it the message reads as calm and confident, and it is about a third shorter.\n\nSay the word and I will apply all three.</message>"
            }
            if instruction.localizedCaseInsensitiveContains("what would you improve") {
                return "<message>I would make the opening more direct, shorten the middle sentence, and end with the user benefit so the idea feels more confident.</message>"
            }
            if instruction.localizedCaseInsensitiveContains("translate to english") {
                return "<output>So, I will now check whether everything works and whether the text can be translated into English. I will also review cultural references and idioms that may need to be adapted"
            }
            return text
        }
        editor.onToggleVoiceInput = { [weak self, weak editor] in
            guard let self, let editor else { return }
            selectionEditorPreviewVoiceIsListening.toggle()
            if selectionEditorPreviewVoiceIsListening {
                editor.updateVoiceInputState(.listening)
                [
                    0.10, 0.16, 0.24, 0.38, 0.58, 0.76, 0.46,
                    0.30, 0.18, 0.28, 0.52, 0.84, 0.62, 0.40,
                    0.22, 0.34, 0.66, 0.90, 0.70, 0.42, 0.26,
                    0.18, 0.32, 0.56, 0.74, 0.48, 0.28, 0.14,
                ].forEach(editor.updateVoiceInputLevel)
            } else {
                editor.updateVoiceInputState(.transcribing)
                Task {
                    try? await Task.sleep(for: .milliseconds(1_600))
                    editor.updateVoiceInputState(.idle)
                }
            }
        }
        // The preview shows the Verified light as it appears when a proof would be published.
        editor.signatureAvailability = { _ in true }
        selectionEditorDebugJourney = editor
        let context = ClemiiSelectionContext(
            originalText: "After that, people can test the microphone right away inside the flow. It feels more interactive now and should make the product easier to understand.",
            applicationName: "Slack",
            bundleIdentifier: "com.tinyspeck.slackmacgap",
            processIdentifier: 0,
            destination: .clipboard,
            origin: .recentClemiiOutput
        )
        let present = { [weak editor] in
            Task {
                _ = await editor?.present(
                    context: context,
                    language: Settings.defaultLanguage,
                    provider: .appleIntelligence,
                    profiles: Profile.seededProfiles,
                    activeProfile: Profile.seededProfiles[0],
                    origin: .recentClemiiOutput
                )
            }
        }
        present()
        // Coming back to the preview stands in for the Compose shortcut, which brings a sheet
        // that was put away by clicking elsewhere back with its draft.
        selectionEditorPreviewReturnObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { _ in
            MainActor.assumeIsolated { _ = present() }
        }
        return true
    }

    /// Meetings as on a new Mac. Nothing is downloaded: words and voices take ten seconds.
    private static func meetingsToSetUp() -> Meetings {
        let meetings = Meetings(store: MeetingStore(root: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)))
        let megabytes = MeetingModels(words: 600, voices: 190)
        meetings.pretended = .missing(megabytes: megabytes, failed: false)
        meetings.rehearsal = { [weak meetings] in
            Task { @MainActor in
                for step in 0...100 {
                    let part = Double(step) / 50
                    meetings?.pretended = step < 100 ? .downloading(megabytes: megabytes, here: MeetingModels(words: min(1, part), voices: max(0, part - 1))) : .ready
                    meetings?.changed.send()
                    try? await Task.sleep(for: .milliseconds(100))
                }
            }
        }
        return meetings
    }

    private func showControlCenterPreviewIfRequested() -> Bool {
        let arguments = ProcessInfo.processInfo.arguments
        let destination: ClemiiDestination
        if arguments.contains("--preview-dashboard") {
            destination = .dashboard
        } else if arguments.contains("--preview-clemii-ai") {
            destination = .ai
        } else if arguments.contains("--preview-assistant-settings") {
            destination = .assistant
        } else if arguments.contains("--preview-personas") {
            destination = .liveWrite()
        } else if arguments.contains("--preview-time-saved") {
            destination = .timeSaved()
        } else if arguments.contains("--preview-activity") {
            destination = .activity()
        } else if arguments.contains("--preview-history") {
            destination = .history()
        } else if arguments.contains("--preview-meetings") || arguments.contains("--preview-meeting-setup") {
            destination = .meetings
        } else if arguments.contains("--preview-general") {
            destination = .general
        } else if arguments.contains("--preview-about") {
            destination = .about
        } else if arguments.contains("--preview-hud") {
            destination = .interface
        } else if arguments.contains("--preview-verified-messages") {
            destination = .verifiedMessages
        } else if arguments.contains("--preview-transcription-parakeet") {
            destination = .transcriptionEngine(.fluidAudio)
        } else if arguments.contains("--preview-transcription-whisper") {
            destination = .transcriptionEngine(.whisperKit)
        } else if arguments.contains("--preview-vocabulary") {
            destination = .vocabulary
        } else if arguments.contains("--preview-transcription") {
            destination = .transcription
        } else {
            return false
        }

        if arguments.contains("--preview-dark-appearance") { NSApp.appearance = NSAppearance(named: .darkAqua) }
        if arguments.contains("--preview-light-appearance") { NSApp.appearance = NSAppearance(named: .aqua) }
        if arguments.contains("--preview-kokoro-download") {
            CoworkerVoice.shared.setupState.send(.preparing)
            CoworkerVoice.shared.setupProgress.send(.file(3, 62))
        }
        let controller = ClemiiControlCenterViewController(
            coordinator: nil,
            previewMode: true,
            updateCheckPreference: InMemoryUpdateCheckPreference(),
            meetings: arguments.contains("--preview-meeting-setup") ? Self.meetingsToSetUp() : nil
        )
        let window = NSWindow(contentViewController: controller)
        window.title = "clemii Preview"
        window.isRestorable = false
        window.styleMask = [.titled, .closable, .miniaturizable, .resizable]
        window.styleMask.insert(.fullSizeContentView)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = .windowBackgroundColor
        window.setContentSize(arguments.contains("--preview-compact-window") ? NSSize(width: 880, height: 600) : NSSize(width: 1040, height: 720))
        window.minSize = NSSize(width: 880, height: 600)
        Self.centerOnActiveScreen(window)
        controller.navigate(to: destination)
        let windowController = NSWindowController(window: window)
        previewWindowController = windowController
        windowController.showWindow(nil)
        DockPresence.shared.present(window)
        DispatchQueue.main.async {
            for otherWindow in NSApp.windows where otherWindow !== window {
                otherWindow.isRestorable = false
                otherWindow.close()
            }
            controller.navigate(to: destination)
            window.makeKeyAndOrderFront(nil)
            if arguments.contains("--preview-keyboard-shortcuts") { controller.showKeyboardShortcuts() }
        }
        return true
    }
    #endif
}
