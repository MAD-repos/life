import CoreGraphics
import Foundation
import LifeNavigation
import Testing

private typealias Stack = ToastStack<String, String>

private func says(_ stack: Stack) -> [String] { stack.shown.map(\.content) }

@Test func toastsStandNewestFirstAndASubjectKeepsItsPlace() {
    var stack = Stack()
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    stack.post("copied", about: "copy", stay: .seconds(2))
    #expect(says(stack) == ["copied", "offline"])
    stack.post("back online", about: "connection", stay: .seconds(4))
    #expect(says(stack) == ["copied", "back online"])
}

@Test func aFourthToastSendsTheOldestToWaitForRoom() {
    var stack = Stack()
    for n in 1...4 { stack.post("\(n)", about: "\(n)", stay: .seconds(2)) }
    #expect(says(stack) == ["4", "3", "2"])
    #expect(stack.holds("1"))
    stack.dismiss("3")
    #expect(says(stack) == ["4", "2", "1"])
}

@Test func aStandingToastHePutAwayStaysQuietUntilItEndsOrTurnsIntoNews() {
    var stack = Stack()
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    stack.dismiss("connection")
    stack.post("offline, 2 waiting", about: "connection", stay: .untilWithdrawn)
    #expect(stack.shown.isEmpty)
    stack.post("back online", about: "connection", stay: .seconds(4))
    #expect(says(stack) == ["back online"])

    // The next outage speaks again.
    stack.dismiss("connection")
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    #expect(says(stack) == ["offline"])
    stack.dismiss("connection")
    stack.withdraw("connection")
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    #expect(says(stack) == ["offline"])
}

/// Put away as Life comes back: the news is a new toast in its place, never the one still flying off.
@Test func aToastThatComesBackIsANewOne() {
    var stack = Stack()
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    let first = stack.shown.map(\.id)
    stack.post("offline, 1 waiting", about: "connection", stay: .untilWithdrawn)
    #expect(stack.shown.map(\.id) == first)
    stack.dismiss("connection")
    stack.post("back online", about: "connection", stay: .seconds(4))
    #expect(stack.shown.map(\.id) != first)
}

/// A time that ran out as the toast was posted again (a late "1 sent", a new outage) never takes the new one.
@Test func anOldTimeNeverTakesWhatReplacedItsToast() throws {
    var stack = Stack()
    stack.post("back online", about: "connection", stay: .seconds(4))
    let first = try #require(stack.shown.first?.posting)
    stack.post("back online, 1 sent", about: "connection", stay: .seconds(4))
    stack.expire(posting: first)
    #expect(says(stack) == ["back online, 1 sent"])
    let second = try #require(stack.shown.first?.posting)
    stack.post("offline", about: "connection", stay: .untilWithdrawn)
    stack.expire(posting: second)
    #expect(says(stack) == ["offline"])
    stack.post("back online", about: "connection", stay: .seconds(4))
    stack.expire(posting: try #require(stack.shown.first?.posting))
    #expect(stack.shown.isEmpty)
}

@Test func aToastFollowsTheFingerAndResistsBeingPulledDown() {
    #expect(ToastSwipe.offset(of: CGSize(width: 30, height: -40)) == CGSize(width: 30, height: -40))
    let pulled = ToastSwipe.offset(of: CGSize(width: 0, height: 100)).height
    #expect(pulled > 0 && pulled < 60)
    #expect(ToastSwipe.offset(of: CGSize(width: 0, height: 5000)).height < 60)
}

@Test(arguments: [
    (CGSize(width: 0, height: -20), false),  // a nudge
    (CGSize(width: 0, height: 300), false),  // down
    (CGSize(width: 60, height: 5), false),
    (CGSize(width: 10, height: -90), true),
    (CGSize(width: -260, height: 20), true),
    (CGSize(width: 260, height: 20), true),
])
func onlyAFlickUpOrSidewaysSendsAToastAway(predicted: CGSize, goes: Bool) {
    let exit = ToastSwipe.exit(to: predicted)
    #expect((exit != nil) == goes)
    if let exit { #expect(exit.width * predicted.width >= 0 && exit.height * predicted.height >= 0) }
}

@Test func aLetGoToastGoesOnAtTheFingersSpeed() {
    let up = ToastSwipe.speed(of: CGSize(width: 0, height: -600), from: .zero, to: CGSize(width: 0, height: -300))
    #expect(up == 2)
    // Still being pulled down as it heads home: it coasts first.
    #expect(ToastSwipe.speed(of: CGSize(width: 0, height: 100), from: CGSize(width: 0, height: 50), to: .zero) == -2)
    #expect(ToastSwipe.speed(of: CGSize(width: 0, height: 100), from: .zero, to: .zero) == 0)
}
