import Foundation
import Security

public protocol SessionTokenStore: Sendable {
  func load() throws -> String?
  func store(_ token: String) throws
  func delete() throws
}

public enum KeychainTokenStoreError: Error, Equatable, Sendable {
  case unexpectedData
  case osStatus(OSStatus)
}

/// Long-lived session token storage. There is deliberately no plugin method that
/// returns `load()` to JS: only BridgeClient reads it to set the Authorization header.
public final class KeychainTokenStore: SessionTokenStore, @unchecked Sendable {
  private let service: String
  private let account: String

  public init(service: String, account: String = "session-token") {
    self.service = service
    self.account = account
  }

  public func store(_ token: String) throws {
    guard let data = token.data(using: .utf8) else { throw KeychainTokenStoreError.unexpectedData }
    let deleteStatus = SecItemDelete(deletionQuery() as CFDictionary)
    guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
      throw KeychainTokenStoreError.osStatus(deleteStatus)
    }
    let addStatus = SecItemAdd(insertionAttributes(data: data) as CFDictionary, nil)
    guard addStatus == errSecSuccess else { throw KeychainTokenStoreError.osStatus(addStatus) }
  }

  public func load() throws -> String? {
    var query = itemIdentity()
    query[kSecAttrSynchronizable as String] = false
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw KeychainTokenStoreError.osStatus(status) }
    guard let data = item as? Data, let token = String(data: data, encoding: .utf8) else {
      throw KeychainTokenStoreError.unexpectedData
    }
    return token
  }

  public func delete() throws {
    let status = SecItemDelete(deletionQuery() as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainTokenStoreError.osStatus(status) }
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
