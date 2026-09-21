import Foundation
import Security

public enum KeychainTokenStoreError: Error, Equatable, Sendable {
  case itemNotFound
  case unexpectedData
  case osStatus(OSStatus)
}

/// Native-only long-lived token storage. Do not expose `load()` as a Capacitor plugin method.
public final class KeychainTokenStore: @unchecked Sendable {
  private let service: String
  private let account: String

  public init(service: String, account: String = "session-token") {
    self.service = service
    self.account = account
  }

  public func store(_ token: String) throws {
    guard let data = token.data(using: .utf8) else {
      throw KeychainTokenStoreError.unexpectedData
    }

    // Delete every matching legacy item, including synchronizable entries, then
    // recreate it with the required attributes. Updating only kSecValueData could
    // retain a weaker accessibility or synchronization policy from an older build.
    let deleteStatus = SecItemDelete(deletionQuery() as CFDictionary)
    guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
      throw KeychainTokenStoreError.osStatus(deleteStatus)
    }

    let addStatus = SecItemAdd(insertionAttributes(data: data) as CFDictionary, nil)
    guard addStatus == errSecSuccess else {
      throw KeychainTokenStoreError.osStatus(addStatus)
    }
  }

  public func load() throws -> String {
    var query = itemIdentity()
    query[kSecAttrSynchronizable as String] = false
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne

    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound {
      throw KeychainTokenStoreError.itemNotFound
    }
    guard status == errSecSuccess else {
      throw KeychainTokenStoreError.osStatus(status)
    }
    guard let data = item as? Data, let token = String(data: data, encoding: .utf8) else {
      throw KeychainTokenStoreError.unexpectedData
    }
    return token
  }

  public func delete() throws {
    let status = SecItemDelete(deletionQuery() as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw KeychainTokenStoreError.osStatus(status)
    }
  }

  func deletionQuery() -> [String: Any] {
    var query = itemIdentity()
    query[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
    return query
  }

  func insertionAttributes(data: Data) -> [String: Any] {
    var attributes = itemIdentity()
    attributes[kSecValueData as String] = data
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    attributes[kSecAttrSynchronizable as String] = false
    return attributes
  }

  private func itemIdentity() -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
  }
}
