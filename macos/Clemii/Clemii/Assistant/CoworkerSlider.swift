import ApplicationServices
import Foundation

/// The kinds of controls that take a value, in one place for everything that reads, asks about or fills them.
nonisolated enum CoworkerFillable {
    static let fields: Set = [kAXTextFieldRole, kAXComboBoxRole, CoworkerDateField.date, CoworkerDateField.time, kAXSliderRole]
    static let all = fields.union([kAXPopUpButtonRole])
}

/// A slider, the same in a Mac app and on a page. It is set to a number and read again.
nonisolated enum CoworkerSlider {
    struct State: Equatable { let now: Double, lowest: Double, highest: Double }

    static func state(_ node: AXUIElement) -> State? {
        func number(_ name: String) -> Double? { (CoworkerAX.attribute(name, node) as? NSNumber)?.doubleValue }
        guard let now = number(kAXValueAttribute), let lowest = number(kAXMinValueAttribute), let highest = number(kAXMaxValueAttribute), lowest < highest else { return nil }
        return .init(now: now, lowest: lowest, highest: highest)
    }
    static func text(_ value: Double) -> String { value.formatted(.number.locale(Locale(identifier: "en_US_POSIX")).grouping(.never).precision(.fractionLength(0...2))) }
    static func shown(_ state: State) -> String { "\(text(state.now)) (\(text(state.lowest)) to \(text(state.highest)))" }

    /// "99 €", "1.200" and "20 %" of a slider's own range.
    static func wanted(_ said: String, in state: State) -> Double? {
        guard let value = CoworkerReader.value(of: said) else { return nil }
        let share = said.contains("%") && state.highest <= 1 ? value / 100 : value
        return (state.lowest...state.highest).contains(share) ? share : nil
    }
    /// How many steps of this size, never past what was said: "under 100" stays under 100 on the way down.
    static func steps(from now: Double, to wanted: Double, size: Double) -> Int {
        guard size > 0 else { return 0 }
        let exact = abs(wanted - now) / size
        return Int(wanted < now ? (exact - 0.001).rounded(.up) : (exact + 0.001).rounded(.down))
    }

    /// What it reads in the end, or nil when it takes no notice.
    static func set(_ node: AXUIElement, to wanted: Double) async throws -> Double? {
        guard let start = state(node) else { return nil }
        if start.now == wanted { return wanted }
        // Mac apps take the number itself. Browsers only take steps.
        if AXUIElementSetAttributeValue(node, kAXValueAttribute as CFString, NSNumber(value: wanted)) == .success, let now = try await settled(node, from: start.now), abs(now - wanted) <= (start.highest - start.lowest) / 200 { return now }
        for _ in 0..<12 {
            try Task.checkCancellation()
            guard let before = state(node)?.now else { return nil }
            let isUp = wanted > before
            step(node, isUp: isUp)
            guard let after = try await settled(node, from: before) else { return nil }
            let size = abs(after - before), left = steps(from: after, to: wanted, size: size)
            // One step back when the first one went past it.
            if (after > wanted) == isUp, after != wanted { if isUp { step(node, isUp: false); return try await settled(node, from: after) }; return after }
            guard left > 0 else { return after }
            for _ in 0..<min(left, 400) { try Task.checkCancellation(); step(node, isUp: isUp) }
            guard let now = try await settled(node, from: after) else { return nil }
            if steps(from: now, to: wanted, size: size) == 0 { return now }
        }
        return nil
    }
    private static func step(_ node: AXUIElement, isUp: Bool) { AXUIElementPerformAction(node, (isUp ? kAXIncrementAction : kAXDecrementAction) as CFString) }
    /// The new value once it stands still, or nil when nothing moved.
    private static func settled(_ node: AXUIElement, from old: Double) async throws -> Double? {
        var last = old, still = 0
        for _ in 0..<40 {
            try await Task.sleep(for: .milliseconds(30))
            guard let now = state(node)?.now else { return nil }
            still = now == last ? still + 1 : 0
            last = now
            if last != old, still >= 2 { return last }
        }
        return last == old ? nil : last
    }
}
