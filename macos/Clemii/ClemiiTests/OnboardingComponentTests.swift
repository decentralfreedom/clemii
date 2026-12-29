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
        #expect(flow.detail == "The easiest way to write is to say it.")
        #expect(flow.button == "Continue")
        #expect(!flow.canSkip)
    }

    @Test("OB-002, OB-003: the first words come before clemii asks to type in other apps")
    func order() async {
        let flow = makeFlow()
        flow.press()
        #expect(flow.page == .microphone)
        #expect(flow.button == "Allow Microphone")
        flow.press()
        #expect(flow.page == .firstTry)
        #expect(flow.button == nil)
        flow.receive("I'm ten minutes away.")
        #expect(flow.messages == ["I'm ten minutes away."])
        #expect(flow.attempt == .written)
        flow.receive("See you soon!")
        #expect(flow.messages == ["I'm ten minutes away.", "See you soon!"])
        flow.press()
        #expect(flow.page == .everywhere)
        #expect(flow.button == "Allow Typing")
        flow.press()
        #expect(flow.page == .more)
        flow.press()
        #expect(flow.page == .verified)
        #expect(flow.title == "One more thing.")
        #expect(flow.button == nil)
        await flow.reveal()
        #expect(flow.detail.contains("Switch on Verified Messages"))
        #expect(flow.button == "Start Using clemii")
    }

    @Test("OB-003: Anna writes first and answers once; leaving in between starts her over")
    func anna() async {
        let flow = makeFlow()
        flow.isStill = false
        let left = Task { await flow.anna(\.question, after: 5) }
        await Task.yield()
        left.cancel()
        await left.value
        #expect(flow.question == .none)
        await flow.anna(\.question, after: 0)
        #expect(flow.question == .sent)
        await flow.anna(\.question, after: 0)
        #expect(flow.question == .sent)
        #expect(flow.reply == .none)
    }

    @Test("OB-005: nobody is held up, and without a microphone there is nothing to try")
    func later() {
        let flow = makeFlow()
        flow.press()
        flow.skip()
        #expect(flow.page == .more)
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
        flow.press()
        flow.open()
        #expect(times == 1)
    }

    @Test("OB-009: clemii writes its name before the app opens, and closing the window then does not start it all over")
    func welcome() {
        var times = 0
        let flow = OnboardingFlowModel(coordinator: nil, onFinish: { times += 1 }, loginItem: InMemoryLoginItem(), isUITest: false, isReplay: true)
        flow.open()
        #expect(times == 0)
        while flow.page != .more { flow.skip() }
        flow.press()
        flow.press()
        #expect(flow.page == .welcome)
        #expect(times == 0)
        flow.stop()
        flow.stop()
        #expect(times == 1)
    }

    @Test("Showing the first run again changes no login item")
    func replay() {
        let loginItem = InMemoryLoginItem(), flow = makeFlow(loginItem: loginItem, isReplay: true)
        flow.press()
        flow.skip()
        flow.press()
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
