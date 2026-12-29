import AppKit
import SwiftUI
import Testing
@testable import Clemii

@MainActor
@Suite("Onboarding components", .serialized)
struct OnboardingComponentTests {
    private func makeFlow(_ onFinish: @escaping () -> Void = {}, loginItem: LoginItemService = InMemoryLoginItem(), isReplay: Bool = false) -> OnboardingFlowModel {
        OnboardingFlowModel(coordinator: nil, onFinish: onFinish, loginItem: loginItem, isUITest: true, isReplay: isReplay)
    }

    @Test("OB-001: it opens with one promise and one button, and asks for nothing")
    func hello() {
        let flow = makeFlow()
        #expect(flow.page == .hello)
        #expect(flow.detail == "Speak, and your Mac writes it. In every app.")
        #expect(flow.button == "Continue")
        #expect(!flow.canSkip)
    }

    @Test("OB-002, OB-003: each permission has its own screen, and the next one comes by itself")
    func permissions() {
        let flow = makeFlow()
        flow.press()
        #expect(flow.page == .microphone)
        #expect(flow.button == "Allow Microphone")
        flow.press()
        #expect(flow.page == .typing)
        #expect(flow.button == "Allow Typing")
        flow.press()
        #expect(flow.page == .firstTry)
    }

    @Test("OB-004: the spoken words land in the message, more words follow, and only then it goes on")
    func firstTry() {
        let flow = makeFlow()
        for _ in 0..<3 { flow.press() }
        #expect(flow.button == nil)
        flow.receive("I'm ten minutes away.")
        #expect(flow.message == "I'm ten minutes away.")
        #expect(flow.attempt == .written)
        #expect(flow.button == "Continue")
        flow.receive("See you soon!")
        #expect(flow.message == "I'm ten minutes away. See you soon!")
    }

    @Test("OB-005: nobody is held up, and without a microphone there is nothing to try")
    func later() {
        let flow = makeFlow()
        flow.press()
        flow.skip()
        #expect(flow.page == .done)
        flow.goBack()
        #expect(flow.page == .microphone)
    }

    @Test("OB-006: it is finished once, however often the button is pressed")
    func finish() {
        var times = 0
        let flow = makeFlow { times += 1 }
        flow.press()
        flow.skip()
        flow.press()
        flow.press()
        #expect(times == 1)
    }

    @Test("Showing the first run again changes no login item")
    func replay() {
        let loginItem = InMemoryLoginItem(), flow = makeFlow(loginItem: loginItem, isReplay: true)
        flow.press()
        flow.skip()
        flow.press()
        #expect(loginItem.status == .notRegistered)
    }

    @Test("Every screen fits its window")
    func geometry() async throws {
        let controller = OnboardingWindowController(coordinator: DictationCoordinator(), onFinish: {})
        // Its size is settled when it is shown, here beyond the edge of every screen.
        controller.window?.setFrameOrigin(NSPoint(x: -9_000, y: -9_000))
        controller.window?.orderFrontRegardless()
        defer { controller.window?.close() }
        try await Task.sleep(for: .milliseconds(300))
        #expect(controller.window?.frame.size == OnboardingView.size)
        #expect(controller.window?.contentView?.frame.size == OnboardingView.size)
        let flow = makeFlow()
        let host = NSHostingView(rootView: OnboardingView(flow: flow))
        for page in OnboardingFlowModel.Page.allCases {
            #expect(flow.page == page)
            #expect(host.fittingSize == OnboardingView.size)
            if page == .firstTry { flow.receive("I'm ten minutes away.") }
            flow.press()
        }
    }
}
