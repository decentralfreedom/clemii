import AppKit

@MainActor
final class OnboardingWindowController: NSWindowController {
    init(coordinator: DictationCoordinator, onFinish: @escaping () -> Void) {
        let vc = OnboardingViewController(coordinator: coordinator, onFinish: onFinish)
        let window = NSWindow(contentViewController: vc)
        window.title = "Welcome to clemii"
        window.styleMask = [.titled, .closable, .fullSizeContentView]
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = true
        window.setContentSize(OnboardingView.size)
        window.center()
        super.init(window: window)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func showWindow(_ sender: Any?) {
        super.showWindow(sender)
        window?.makeKeyAndOrderFront(sender)
    }
}
