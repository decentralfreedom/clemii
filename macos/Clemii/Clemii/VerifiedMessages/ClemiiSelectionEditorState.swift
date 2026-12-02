import Foundation

enum ClemiiThinkingPresentation {
    enum LiveStage: String, Sendable, Equatable {
        case reviewingContext = "Reviewing context"
        case planningResponse = "Planning response"
        case writingResponse = "Writing response"
        case checkingResult = "Checking result"
    }

    static func liveStage(
        elapsed: TimeInterval,
        hasAssistantOutput: Bool,
        hasArtifactOutput: Bool
    ) -> LiveStage {
        if hasArtifactOutput { return .checkingResult }
        if hasAssistantOutput { return .writingResponse }
        return elapsed < 1.2 ? .reviewingContext : .planningResponse
    }
}

@MainActor
final class ClemiiSelectionEditorState {
    struct Revision: Identifiable, Sendable, Equatable {
        let id: UUID
        let number: Int
        let instruction: String
        let assistantMessage: String
        let inputText: String
        let text: String
        let persona: Profile?
        let providerName: String
        let outputTokenCount: Int?
        let generationDuration: TimeInterval?
        let createdAt: Date
    }

    struct ConversationTurn: Identifiable, Sendable, Equatable {
        let id: UUID
        let instruction: String
        let assistantMessage: String
        let revisionID: UUID?
        let outputTokenCount: Int?
        let generationDuration: TimeInterval?
        let createdAt: Date
    }

    let originalText: String
    private(set) var currentText: String
    private(set) var revisions: [Revision] = []
    private(set) var conversationTurns: [ConversationTurn] = []
    private(set) var activeRevisionID: UUID?
    private(set) var containsManualEdits = false

    init(originalText: String) {
        self.originalText = originalText
        self.currentText = originalText
    }

    func setManualText(_ text: String) {
        currentText = text
        containsManualEdits = true
    }

    func setProgrammaticText(_ text: String) {
        currentText = text
    }

    @discardableResult
    func appendRevision(
        text: String,
        instruction: String,
        assistantMessage: String = "I updated the text.",
        inputText: String,
        persona: Profile?,
        providerName: String,
        outputTokenCount: Int? = nil,
        generationDuration: TimeInterval? = nil,
        createdAt: Date = Date()
    ) -> Revision {
        let revision = Revision(
            id: UUID(),
            number: revisions.count + 1,
            instruction: instruction,
            assistantMessage: assistantMessage,
            inputText: inputText,
            text: text,
            persona: persona,
            providerName: providerName,
            outputTokenCount: outputTokenCount,
            generationDuration: generationDuration,
            createdAt: createdAt
        )
        revisions.append(revision)
        conversationTurns.append(ConversationTurn(
            id: UUID(),
            instruction: instruction,
            assistantMessage: assistantMessage,
            revisionID: revision.id,
            outputTokenCount: outputTokenCount,
            generationDuration: generationDuration,
            createdAt: createdAt
        ))
        currentText = text
        activeRevisionID = revision.id
        return revision
    }

    @discardableResult
    func appendConversationResponse(
        instruction: String,
        assistantMessage: String,
        outputTokenCount: Int? = nil,
        generationDuration: TimeInterval? = nil,
        createdAt: Date = Date()
    ) -> ConversationTurn {
        let turn = ConversationTurn(
            id: UUID(),
            instruction: instruction,
            assistantMessage: assistantMessage,
            revisionID: nil,
            outputTokenCount: outputTokenCount,
            generationDuration: generationDuration,
            createdAt: createdAt
        )
        conversationTurns.append(turn)
        return turn
    }

    func revision(id: UUID) -> Revision? {
        revisions.first(where: { $0.id == id })
    }

    func useRevision(id: UUID) {
        guard let revision = revisions.first(where: { $0.id == id }) else { return }
        currentText = revision.text
        activeRevisionID = revision.id
    }

    /// Steps back from the active AI revision to the text it was made from. The revision stays
    /// in the history; the proof only names AI when the accepted text is an AI revision.
    func revertActiveRevision() {
        guard let active = activeRevision else { return }
        currentText = active.inputText
        activeRevisionID = revisions.last(where: {
            $0.number < active.number && $0.text == active.inputText
        })?.id
    }

    /// The text as it was before clemii's AI changed it: the input of the first revision in the
    /// chain that led to the active one. Nil when the current text is not an AI revision.
    var textBeforeAI: String? {
        guard var revision = activeRevision else { return nil }
        while let previous = revisions.last(where: {
            $0.number < revision.number && $0.text == revision.inputText
        }) {
            revision = previous
        }
        return revision.inputText
    }

    func restoreOriginal(to text: String? = nil) {
        currentText = text ?? originalText
        revisions.removeAll()
        conversationTurns.removeAll()
        activeRevisionID = nil
        containsManualEdits = false
    }

    var activeRevision: Revision? {
        guard let activeRevisionID else { return nil }
        return revisions.first(where: { $0.id == activeRevisionID })
    }

    var usedLocalAI: Bool { activeRevision != nil }

    var totalOutputTokenCount: Int? {
        let counts = revisions.compactMap(\.outputTokenCount)
        return counts.isEmpty ? nil : counts.reduce(0, +)
    }

    func replaceWithVoiceEditedText(_ text: String) {
        currentText = text
        revisions.removeAll()
        conversationTurns.removeAll()
        activeRevisionID = nil
    }
}
