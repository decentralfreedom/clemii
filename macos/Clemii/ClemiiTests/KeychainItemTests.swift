import Foundation
import Security
import Testing
@testable import Clemii

/// The keychain item every store uses: written, read, replaced and deleted the same way
/// whichever keychain the build may use.
@Suite("Keychain item", .serialized)
struct KeychainItemTests {
    private func item() -> KeychainItem {
        KeychainItem(service: "com.decentralfreedom.clemii.tests.keychain.\(UUID().uuidString)", account: "value")
    }

    @Test("A value is written, replaced, read back and deleted")
    func roundTrip() throws {
        let item = item()
        defer { try? item.delete() }
        #expect(try item.read() == nil)
        try item.write(Data("first".utf8))
        try item.write(Data("second".utf8))
        #expect(try item.read() == Data("second".utf8))
        try item.delete()
        #expect(try item.read() == nil)
        try item.delete()
    }
}
