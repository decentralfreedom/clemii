import Foundation
import Testing
@testable import Clemii

@MainActor
@Suite("clemii selection editor state")
struct ClemiiSelectionEditorStateTests {
    @Test("Safe progress stages follow observable generation state")
    func safeProgressStages() {
        #expect(ClemiiThinkingPresentation.liveStage(
            elapsed: 0.4,
            hasAssistantOutput: false,
            hasArtifactOutput: false
        ) == .reviewingContext)
        #expect(ClemiiThinkingPresentation.liveStage(
            elapsed: 1.5,
            hasAssistantOutput: false,
            hasArtifactOutput: false
        ) == .planningResponse)
        #expect(ClemiiThinkingPresentation.liveStage(
            elapsed: 1.5,
            hasAssistantOutput: true,
            hasArtifactOutput: false
        ) == .writingResponse)
        #expect(ClemiiThinkingPresentation.liveStage(
            elapsed: 1.5,
            hasAssistantOutput: true,
            hasArtifactOutput: true
        ) == .checkingResult)
    }

    @Test("AI revisions are versioned and only the chosen version is current")
    func versionsRemainSelectable() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        let first = state.appendRevision(
            text: "First",
            instruction: "Make it clear",
            inputText: "Original",
            persona: nil,
            providerName: "Apple Intelligence",
            outputTokenCount: 12
        )
        _ = state.appendRevision(
            text: "Second",
            instruction: "Make it shorter",
            inputText: "First",
            persona: nil,
            providerName: "Apple Intelligence",
            outputTokenCount: 8,
            generationDuration: 1.25
        )

        #expect(state.currentText == "Second")
        #expect(state.revisions.map(\.number) == [1, 2])
        state.useRevision(id: first.id)
        #expect(state.currentText == "First")
        #expect(state.activeRevisionID == first.id)
        #expect(state.totalOutputTokenCount == 20)
        #expect(state.revisions.last?.generationDuration == 1.25)
    }

    @Test("Manual editing preserves truthful AI origin metadata")
    func manualTextPreservesRevisionOrigin() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        _ = state.appendRevision(
            text: "AI text",
            instruction: "Polish",
            inputText: "Original",
            persona: nil,
            providerName: "Local model"
        )
        state.setManualText("My own edit")

        #expect(state.currentText == "My own edit")
        #expect(state.activeRevision?.text == "AI text")
        #expect(state.usedLocalAI)
        #expect(state.containsManualEdits)
    }

    @Test("Restore original removes generated revision state")
    func restoreIsTruthful() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        _ = state.appendRevision(
            text: "Changed",
            instruction: "Rewrite",
            inputText: "Original",
            persona: nil,
            providerName: "Local model"
        )
        state.restoreOriginal()

        #expect(state.currentText == "Original")
        #expect(state.revisions.isEmpty)
        #expect(!state.usedLocalAI)
        #expect(!state.containsManualEdits)
    }

    @Test("Conversation replies do not create or replace text artifacts")
    func conversationalReplyKeepsCurrentArtifact() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        state.appendConversationResponse(
            instruction: "What would you improve?",
            assistantMessage: "I would tighten the opening.",
            outputTokenCount: 9,
            generationDuration: 0.8
        )

        #expect(state.currentText == "Original")
        #expect(state.revisions.isEmpty)
        #expect(state.conversationTurns.count == 1)
        #expect(state.conversationTurns[0].revisionID == nil)
        #expect(!state.usedLocalAI)
    }

    @Test("Undo steps back through AI versions and stops claiming AI at the start")
    func undoIsTruthful() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        let first = state.appendRevision(
            text: "First",
            instruction: "Make it clear",
            inputText: "Original",
            persona: nil,
            providerName: "Local model"
        )
        _ = state.appendRevision(
            text: "Second",
            instruction: "Make it shorter",
            inputText: "First",
            persona: nil,
            providerName: "Local model"
        )

        state.revertActiveRevision()
        #expect(state.currentText == "First")
        #expect(state.activeRevisionID == first.id)
        #expect(state.usedLocalAI)

        state.revertActiveRevision()
        #expect(state.currentText == "Original")
        #expect(state.activeRevision == nil)
        #expect(!state.usedLocalAI)
        #expect(state.revisions.count == 2, "Undone versions stay in the history")
    }

    @Test("Undo after a manual edit returns to the text the AI started from")
    func undoAfterManualEdit() {
        let state = ClemiiSelectionEditorState(originalText: "Original")
        state.setManualText("Typed by me")
        _ = state.appendRevision(
            text: "AI version",
            instruction: "Polish",
            inputText: "Typed by me",
            persona: nil,
            providerName: "Local model"
        )

        state.revertActiveRevision()
        #expect(state.currentText == "Typed by me")
        #expect(!state.usedLocalAI)
        #expect(state.containsManualEdits)
    }

    @Test("Dictation never splits a word")
    func dictationLandsAtWordEnd() {
        let text = "Can you test it before Friday?" as NSString
        let inside = NSRange(location: 18, length: 0) // "be|fore"
        #expect(ClemiiSelectionEditorViewController.wordBoundary(in: text, from: inside).location == 22)
        let between = NSRange(location: 16, length: 0) // "it |before"
        #expect(ClemiiSelectionEditorViewController.wordBoundary(in: text, from: between) == between)
        let end = NSRange(location: text.length, length: 0)
        #expect(ClemiiSelectionEditorViewController.wordBoundary(in: text, from: end) == end)
        let selection = NSRange(location: 18, length: 3)
        #expect(ClemiiSelectionEditorViewController.wordBoundary(in: text, from: selection) == selection)
    }

    @Test("A request that names a persona uses it, others use none")
    func personaNamedInRequest() {
        let profiles = Profile.seededProfiles
        guard let named = profiles.first(where: { $0.name.count >= 3 }) else {
            Issue.record("Seeded profiles need a named persona")
            return
        }
        #expect(ClemiiSelectionEditorViewController.persona(
            namedIn: "Rewrite this as \(named.name.lowercased()), please",
            profiles: profiles
        )?.id == named.id)
        #expect(ClemiiSelectionEditorViewController.persona(
            namedIn: "Make it shorter",
            profiles: profiles
        ) == nil)
    }

    @Test("The model line says where the AI runs")
    func modelTitleNamesWhereItRuns() {
        #expect(ClemiiSelectionEditorViewController.modelTitle(.qwen35_4b) == "Qwen 3.5 4B")
        #expect(ClemiiSelectionEditorViewController.modelTitle(.appleIntelligence) == "Apple Intelligence")
        #expect(ClemiiSelectionEditorViewController.modelTitle(.chatGPT) == "ChatGPT")
    }

    @Test("Answers longer than two lines offer More")
    func longAnswersOfferMore() {
        #expect(!ClemiiSelectionEditorViewController.needsMoreThanTwoLines("Shorter, kept the Friday ask.", width: 450))
        #expect(ClemiiSelectionEditorViewController.needsMoreThanTwoLines(
            String(repeating: "Lead with the ask, name the build, and drop the filler. ", count: 6),
            width: 450
        ))
        #expect(ClemiiSelectionEditorViewController.needsMoreThanTwoLines("One\nTwo\nThree", width: 450))
        #expect(!ClemiiSelectionEditorViewController.needsMoreThanTwoLines("", width: 450))
    }

    @Test("The Compose shortcut resumes a hidden draft only in the same app with nothing new selected")
    func hiddenDraftGivesWayToANewSelection() {
        func context(
            pid: pid_t,
            app: String,
            destination: ClemiiSelectionContext.Destination = .insertionPoint,
            origin: ClemiiSelectionContext.Origin = .newDraft
        ) -> ClemiiSelectionContext {
            ClemiiSelectionContext(
                originalText: origin == .newDraft ? "" : "Can you test it before Friday?",
                applicationName: app,
                bundleIdentifier: "test.\(app)",
                processIdentifier: pid,
                destination: destination,
                origin: origin
            )
        }
        let hidden = context(pid: 10, app: "TextEdit")

        #expect(ClemiiSelectionEditor.resumesHiddenDraft(hidden: hidden, requested: context(pid: 10, app: "TextEdit")))
        #expect(!ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: hidden,
            requested: context(pid: 20, app: "Safari")
        ), "Another app gets its own sheet")
        #expect(!ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: hidden,
            requested: context(
                pid: 10,
                app: "TextEdit",
                destination: .exactRange(location: 0, length: 30, expectedText: "Can you test it before Friday?"),
                origin: .recentClemiiOutput
            )
        ), "A selected clemii message opens in the composer")
        #expect(!ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: hidden,
            requested: context(
                pid: 10,
                app: "TextEdit",
                destination: .exactRange(location: 0, length: 5, expectedText: "Hello")
            )
        ), "Any new selection starts a new sheet")

        let message = ClemiiSelectionContext.Destination.exactRange(
            location: 0, length: 30, expectedText: "Can you test it before Friday?"
        )
        let reopened = context(pid: 10, app: "TextEdit", destination: message, origin: .recentClemiiOutput)
        #expect(ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: reopened,
            requested: context(pid: 10, app: "TextEdit", destination: message, origin: .recentClemiiOutput)
        ), "The message the sheet was opened for, still selected, brings back its draft")
        #expect(!ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: reopened,
            requested: context(
                pid: 10,
                app: "TextEdit",
                destination: .exactRange(location: 40, length: 30, expectedText: "Can you test it before Friday?"),
                origin: .recentClemiiOutput
            )
        ), "Another clemii message opens a new sheet")
        #expect(!ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: reopened,
            requested: context(pid: 20, app: "Safari", destination: message, origin: .recentClemiiOutput)
        ), "The same text in another app opens a new sheet")
        let selection = ClemiiSelectionContext.Destination.exactRange(location: 0, length: 5, expectedText: "Hello")
        #expect(ClemiiSelectionEditor.resumesHiddenDraft(
            hidden: context(pid: 10, app: "TextEdit", destination: selection),
            requested: context(pid: 10, app: "TextEdit", destination: selection)
        ), "A draft started on a selection comes back while that selection stays")
    }

    @Test("Before clemii is the text the first AI change started from")
    func textBeforeAI() {
        let state = ClemiiSelectionEditorState(originalText: "")
        #expect(state.textBeforeAI == nil)
        state.setManualText("Dictated by me")
        #expect(state.textBeforeAI == nil, "Nothing to compare before an AI change")
        _ = state.appendRevision(
            text: "Shorter",
            instruction: "Shorter",
            inputText: "Dictated by me",
            persona: nil,
            providerName: "Local model"
        )
        _ = state.appendRevision(
            text: "Friendlier",
            instruction: "Friendlier",
            inputText: "Shorter",
            persona: nil,
            providerName: "Local model"
        )
        #expect(state.textBeforeAI == "Dictated by me")
        state.revertActiveRevision()
        state.revertActiveRevision()
        #expect(state.textBeforeAI == nil)
    }
}
