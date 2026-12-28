import Foundation
import Testing
@testable import Clemii
@testable import ClemiiMeetings
#if canImport(FoundationModels)
import FoundationModels
#endif

@Suite("Who writes the notes of a meeting", .serialized) @MainActor
struct MeetingNotesTests {
    private func order(_ chosen: LLMProvider?, plan: Bool = false, qwen: LLMRuntime.QwenModel? = nil, ready: [LLMProvider] = []) -> [MeetingNotes.Engine] {
        MeetingNotes.order(chosen: chosen, isChatGPTReady: plan, qwen: qwen, isReady: ready.contains)
    }

    @Test("Without a choice it is a model on this Mac, never ChatGPT") func byItself() {
        #expect(order(nil, plan: true, qwen: .qwen35_4b, ready: [.appleIntelligence, .qwen35_4b]) == [.qwen(.qwen35_4b)])
        #expect(order(nil, plan: true, ready: [.appleIntelligence]) == [.apple])
        #expect(order(nil, plan: true).isEmpty)
    }

    @Test("What was chosen writes; this Mac steps in for ChatGPT, ChatGPT for nobody") func chosen() {
        #expect(order(.chatGPT, plan: true, qwen: .qwen35_2b, ready: [.qwen35_2b]) == [.chatGPT, .qwen(.qwen35_2b)])
        #expect(order(.chatGPT, plan: true, ready: [.appleIntelligence]) == [.chatGPT, .apple])
        #expect(order(.chatGPT, plan: true) == [.chatGPT])
        #expect(order(.chatGPT, ready: [.appleIntelligence]) == [.apple])
        #expect(order(.appleIntelligence, plan: true, qwen: .qwen35_4b, ready: [.appleIntelligence, .qwen35_4b]) == [.apple])
        #expect(order(.qwen35_2b, qwen: .qwen35_4b, ready: [.qwen35_2b, .qwen35_4b]) == [.qwen(.qwen35_2b)])
        // Removed after it was chosen.
        #expect(order(.qwen35_2b, qwen: .qwen35_4b, ready: [.qwen35_4b]) == [.qwen(.qwen35_4b)])
    }

    @Test("ChatGPT counts only with the consent for meetings, and is gone when that is taken back") func consent() async throws {
        let name = "clemii.tests.notes.\(UUID().uuidString)", defaults = try #require(UserDefaults(suiteName: name)), before = (MeetingNotes.defaults, MeetingNotes.account)
        defer { (MeetingNotes.defaults, MeetingNotes.account) = before; defaults.removePersistentDomain(forName: name) }
        let account = ChatGPTAccount(defaults: defaults, loads: false)
        (MeetingNotes.defaults, MeetingNotes.account) = (defaults, account)
        account.grantConsent(.liveWrite)
        account.grantConsent(.assistant)
        MeetingNotes.chosen = .chatGPT
        #expect(MeetingNotes.chosen == nil)
        account.grantConsent(.meetings)
        #expect(MeetingNotes.chosen == .chatGPT)
        MeetingNotes.withdrawChatGPT()
        #expect(MeetingNotes.chosen == nil && defaults.string(forKey: "meetings.notes.engine") == nil)
        #expect(ChatGPTAccount.Purpose.meetings.consentText.contains("what others said") && ChatGPTAccount.Purpose.meetings.consentText.contains("Recordings are not sent"))
        // Last, because another suite may use the same settings as soon as this one waits.
        defaults.removePersistentDomain(forName: name)
        account.grantConsent(.liveWrite)
        account.grantConsent(.assistant)
        await #expect(throws: ChatGPTError.cancelled) { _ = try await MeetingNotes.askChatGPT("", "", "") }
    }

    @Test("Every form clemii asks for has its like for Apple's model") func forms() throws {
        guard #available(macOS 26, *) else { return }
        for form in [MeetingSummary.schema(), MeetingSummary.schema(topics: 8, atLeast: 2), MeetingSummary.wholeSchema, MeetingSummary.dutySchema(["Jana", "Emre"]), MeetingRewrite.schema, MeetingRewrite.styleSchema, MeetingRewrite.listSchema] {
            _ = try AppleForm.schema(form)
        }
    }
}
