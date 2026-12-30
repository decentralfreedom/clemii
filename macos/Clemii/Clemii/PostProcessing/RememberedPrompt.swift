import Foundation
#if canImport(MLXLLM) && canImport(MLXLMCommon) && canImport(MLXStructured)
import MLX
import MLXLMCommon
import MLXStructured

/// What every request starts with, the instructions, is read once and then remembered.
///
/// Qwen 3.5 mixes attention with recurrent layers. Their state cannot be wound back to an earlier
/// word, so it is kept exactly where the instructions end, and every request goes on from a copy.
/// The same idea is described in Marconi (MLSys 2025, arXiv 2411.19379).
/// Only used while the model's container is held, one request at a time.
final class RememberedPrompt: @unchecked Sendable {
    struct Start { let cache: [KVCache]; let state: LMOutput.State?; let count: Int }
    private struct Entry { let tokens: [Int]; let model: ObjectIdentifier; let cache: [KVCache]; let state: LMOutput.State? }
    private let lock = NSLock()
    private var entries: [Entry] = []
    /// One for everything on screen and one for an open email.
    private let limit = 2

    /// Where a request goes on, having read `prefix` only if it is new. Nil when nothing can be kept.
    func start(_ prefix: [Int], model: any LanguageModel) -> Start? {
        guard prefix.count > 256 else { return nil }
        let id = ObjectIdentifier(model)
        let known = lock.withLock { entries.first { $0.model == id && $0.tokens == prefix } }
        if let known { return .init(cache: known.cache.map { $0.copy() }, state: known.state, count: prefix.count) }
        let cache = model.newCache(parameters: nil)
        let output = model(LMInput.Text(tokens: MLXArray(prefix)[.newAxis, 0...]), cache: cache, state: nil)
        eval(cache.flatMap { $0.innerState() })
        guard cache.allSatisfy({ !$0.innerState().isEmpty }) else { return nil }
        let entry = Entry(tokens: prefix, model: id, cache: cache, state: output.state)
        lock.withLock { entries = Array(([entry] + entries.filter { $0.model == id }).prefix(limit)) }
        return .init(cache: cache.map { $0.copy() }, state: output.state, count: prefix.count)
    }

    func forget() { lock.withLock { entries = [] } }

    /// How far two requests with the same instructions read the same.
    static func common(_ a: [Int], _ b: [Int]) -> [Int] { zip(a, b).prefix { $0 == $1 }.map(\.0) }
}

/// The library's own constrained iterator, which goes on from remembered text at the right word.
struct RememberedPromptIterator: TokenIteratorProtocol {
    private let model: any LanguageModel
    private var processor: GrammarMaskedLogitProcessor
    private let sampler: any LogitSampler
    private let cache: [KVCache]
    private var state: LMOutput.State?
    private var current: MLXArray
    let maxTokens: Int?
    private(set) var tokenCount = 0
    private(set) var promptPrefillTime: TimeInterval = 0

    init(tokens: [Int], from start: RememberedPrompt.Start, model: any LanguageModel, processor: GrammarMaskedLogitProcessor, parameters: GenerateParameters) {
        (self.model, self.processor, sampler, cache, maxTokens) = (model, processor, parameters.sampler(), start.cache, parameters.maxTokens)
        let began = Date.timeIntervalSinceReferenceDate
        let rest = MLXArray(Array(tokens.dropFirst(start.count)))
        processor.prompt(rest)
        let output = model(LMInput.Text(tokens: rest[.newAxis, 0...]), cache: cache, state: start.state)
        state = output.state
        current = rest
        current = sample(output.logits)
        asyncEval(current)
        promptPrefillTime = Date.timeIntervalSinceReferenceDate - began
    }

    private mutating func sample(_ logits: MLXArray) -> MLXArray {
        let token = sampler.sample(logits: processor.process(logits: logits[0..., -1, 0...]))
        processor.didSample(token: token)
        return token
    }

    mutating func next() -> Int? {
        if let maxTokens, tokenCount >= maxTokens { return nil }
        let previous = current
        let output = model(LMInput.Text(tokens: previous)[text: .newAxis], cache: cache, state: state)
        state = output.state
        current = sample(output.logits)
        asyncEval(current)
        tokenCount += 1
        return previous.item(Int.self)
    }
}
#endif
