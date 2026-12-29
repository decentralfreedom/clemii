import AppKit

@MainActor
final class SettingsWindowController: NSWindowController {
    private let controlCenter: ClemiiControlCenterViewController

    init(coordinator: DictationCoordinator, updateCheckPreference: UpdateCheckPreference?) {
        let vc = ClemiiControlCenterViewController(coordinator: coordinator, updateCheckPreference: updateCheckPreference)
        controlCenter = vc
        let window = NSWindow(contentViewController: vc)
        window.title = "clemii"
        window.styleMask = [.titled, .closable, .miniaturizable, .resizable]
        window.styleMask.insert(.fullSizeContentView)
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = .windowBackgroundColor
        window.setContentSize(NSSize(width: 1040, height: 720))
        window.minSize = NSSize(width: 880, height: 600)
        window.isMovableByWindowBackground = false
        window.center()
        super.init(window: window)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func showWindow(_ sender: Any?) {
        super.showWindow(sender)
        window?.makeKeyAndOrderFront(sender)
    }

    func show(destination: ClemiiDestination) {
        controlCenter.navigate(to: destination)
        showWindow(nil)
    }

    var currentDestination: ClemiiDestination { controlCenter.destination }

    func flush() { controlCenter.flush() }

    func showKeyboardShortcuts() {
        controlCenter.showKeyboardShortcuts()
    }
}
