import Testing
@testable import Clemii

@MainActor struct CoworkerDateFieldTests {
    @Test func knowsTheNumbersInSafariAndInChrome() {
        #expect(CoworkerDateField.part("Day") == .day && CoworkerDateField.part("Day Arrival") == .day)
        #expect(CoworkerDateField.part("Jahr Anreise") == .year && CoworkerDateField.part("Minutes Time") == .minute)
        #expect(CoworkerDateField.part("Arrival") == nil && CoworkerDateField.part("Guests per day") == nil)
    }
    @Test func readsDaysAndTimes() {
        func day(_ text: String) -> [Int]? { CoworkerDateField.numbers(text, role: CoworkerDateField.date) }
        func time(_ text: String) -> [Int]? { CoworkerDateField.numbers(text, role: CoworkerDateField.time) }
        #expect(day("2027-01-05") == [2027, 1, 5] && day("Donnerstag, 31.12.2026") == [2026, 12, 31])
        #expect(day("2027-02-30") == nil && day("tomorrow") == nil && time("15:01") == [15, 1] && time("25:00") == nil && time("ab 8") == nil)
        #expect(CoworkerDateField.part("Tag") == .day && CoworkerDateField.part("month") == .month && CoworkerDateField.part("Price") == nil)
    }
    /// A field that turns over into the next month, and one where every number stands alone.
    @Test(arguments: [true, false]) func arrivesInBothKinds(turnsOver: Bool) {
        var now = [2026, 12, 31], steps = 0, carries = true
        let wanted = [2027, 2, 3]
        while let step = CoworkerDateField.next(from: now, to: wanted, carries: carries), steps < 140 {
            let before = now
            if turnsOver, step.index == 2 {
                now[2] += step.isUp ? 1 : -1
                let length = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
                if now[2] > length[now[1] - 1] { now[2] = 1; now[1] += 1; if now[1] > 12 { now[1] = 1; now[0] += 1 } }
                if now[2] < 1 { now[1] -= 1; if now[1] < 1 { now[1] = 12; now[0] -= 1 }; now[2] = length[now[1] - 1] }
            } else {
                now[step.index] += step.isUp ? 1 : -1
                if step.index == 2, now[2] > 31 { now[2] = 1 }
                if step.index == 1 { now[2] = min(now[2], now[1] == 2 ? 28 : 30) }
                if step.index == 2, before[2] == 31, now[2] == 1 { carries = false }
            }
            steps += 1
        }
        #expect(now == wanted && steps < 60)
    }
    @Test func isAFieldLikeAnyOther() {
        let page = CoworkerObservation(application: "Safari", window: "", selectedText: "", visibleText: "", elements: [
            .init(id: 1, role: CoworkerDateField.date, label: "Hinfahrt date", url: nil, value: "2026-12-31"), .init(id: 2, role: CoworkerDateField.time, label: "Hinfahrt time", url: nil, value: "15:01")], editable: false, limitation: nil)
        #expect(page.elements[0].line == #"1 date "Hinfahrt date" = "2026-12-31""#)
        #expect(CoworkerReply.Next(action: .fill, label: "Hinfahrt date", content: "2027-01-03").reply(on: page, more: true)?.target == 1)
        #expect(CoworkerForm.isSaid("10:00", in: "nicht vor 10 Uhr") && CoworkerForm.isSaid("16:00", in: "at 4 pm") && !CoworkerForm.isSaid("09:00", in: "nicht vor 10 Uhr"))
    }
}
