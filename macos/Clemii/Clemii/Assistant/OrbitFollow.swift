import Foundation

/// Show Me: did the person do the step that was shown, something else, or nothing yet?
/// A page that changes by itself is none of it.
nonisolated struct OrbitFollow {
    enum Result: Equatable { case done, elsewhere, nothing }
    enum Key { case enter, space, other }
    enum Value { case same, new }

    let action: CoworkerReply.Action
    private(set) var hasActed = false
    private var isHit = false, hasTyped = false, hasEntered = false, last = ContinuousClock.now

    init(action: CoworkerReply.Action) { self.action = action }

    mutating func click(inside: Bool, at now: ContinuousClock.Instant = .now) {
        (hasActed, last) = (true, now)
        if inside { isHit = true }
    }
    mutating func key(_ key: Key, inTarget: Bool, at now: ContinuousClock.Instant = .now) {
        (hasActed, last) = (true, now)
        guard inTarget else { return }
        hasTyped = true
        if key == .enter { hasEntered = true }
        if key != .other, action == .press { isHit = true }
    }

    /// `changed`: the page is not what it was. `settled`: it stands still again.
    func result(changed: Bool, settled: Bool, value: Value, isSecret: Bool, at now: ContinuousClock.Instant = .now) -> Result? {
        let pause = last.duration(to: now)
        switch action {
        case .fill:
            // Not at the first letter. A suggestion that was clicked counts as well.
            if value == .new || (isSecret && hasTyped) { return pause > .seconds(isSecret ? 3 : 1.2) ? .done : nil }
        case .submitSearch, .searchPage:
            if hasEntered, pause > .seconds(0.4) { return settled || pause > .seconds(3) ? .done : nil }
        default:
            // A click that shows nothing new still was the click.
            if isHit { return (changed && settled && pause > .seconds(0.4)) || pause > .seconds(2.5) ? .done : nil }
        }
        // Typing into the field that is meant changes the page too, and is no detour.
        guard !hasTyped else { return nil }
        return changed && settled && pause > .seconds(1) ? .elsewhere : nil
    }
}
