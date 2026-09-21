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

    let lookup = baseQuery()
    let updateStatus = SecItemUpdate(
      lookup as CFDictionary,
      [kSecValueData as String: data] as CFDictionary
    )

    if updateStatus == errSecSuccess {
      return
    }
    guard updateStatus == errSecItemNotFound else {
      throw KeychainTokenStoreError.osStatus(updateStatus)
    }

    var insert = lookup
    insert[kSecValueData as String] = data
    insert[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    insert[kSecAttrSynchronizable as String] = false

    let addStatus = SecItemAdd(insert as CFDictionary, nil)
    guard addStatus == errSecSuccess else {
      throw KeychainTokenStoreError.osStatus(addStatus)
    }
  }

  public func load() throws -> String {
    var query = baseQuery()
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
    let status = SecItemDelete(baseQuery() as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw KeychainTokenStoreError.osStatus(status)
    }
  }

  private func baseQuery() -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
  }
}
