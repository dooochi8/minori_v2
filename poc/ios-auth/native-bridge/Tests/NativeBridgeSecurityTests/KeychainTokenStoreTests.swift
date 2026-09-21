import Foundation
import Security
import Testing

@testable import NativeBridgeSecurity

@Test func keychainMigrationRecreatesItemWithRequiredAttributes() {
  let store = KeychainTokenStore(service: "test.example.native-bridge")
  let deletion = store.deletionQuery()
  let insertion = store.insertionAttributes(data: Data("synthetic-token".utf8))

  #expect(
    (deletion[kSecAttrSynchronizable as String] as? String)
      == (kSecAttrSynchronizableAny as String)
  )
  #expect(insertion[kSecAttrSynchronizable as String] as? Bool == false)
  #expect(
    (insertion[kSecAttrAccessible as String] as? String)
      == (kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
  )
  #expect((insertion[kSecValueData as String] as? Data) == Data("synthetic-token".utf8))
}
