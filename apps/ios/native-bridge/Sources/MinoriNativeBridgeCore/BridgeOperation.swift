import Foundation

public enum BridgeMethod: String, Sendable {
  case get = "GET"
  case post = "POST"
}

public enum BridgePathPart: Sendable, Equatable {
  case literal(String)
  case param(String)
}

public enum BridgeBody: Sendable, Equatable {
  case none
  case json
  case optionalJSON
}

public enum BridgeResponseKind: Sendable, Equatable {
  case sessionIssue
  case sessionRead
  case sessionEnd
  case json
}

public enum BridgeRequestHeader: String, Sendable, CaseIterable {
  case idempotencyKey = "idempotency-key"
  case organizationId = "x-minori-organization-id"
}

/// One API call the WebView may ask for. The table itself is generated from
/// packages/contracts/src/native-bridge.ts by scripts/native-bridge-swift.mjs.
public struct BridgeOperation: Sendable {
  public let id: String
  public let method: BridgeMethod
  public let path: [BridgePathPart]
  public let query: [String: [String]]
  public let headers: [BridgeRequestHeader]
  public let body: BridgeBody
  public let successStatus: Int
  public let response: BridgeResponseKind
  public let maxRequestBytes: Int
  public let maxResponseBytes: Int

  public var parameterNames: [String] {
    path.compactMap { part in
      if case .param(let name) = part { return name }
      return nil
    }
  }

  public static func named(_ id: String) -> BridgeOperation? {
    all.first { $0.id == id }
  }
}

public enum BridgeIdentifier {
  /// Mirrors NATIVE_BRIDGE_IDENTIFIER_PATTERN: ^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$
  public static func isValid(_ value: String) -> Bool {
    let scalars = Array(value.unicodeScalars)
    guard let first = scalars.first, scalars.count <= 256, isAlphanumeric(first) else { return false }
    return scalars.dropFirst().allSatisfy { isAlphanumeric($0) || $0 == "." || $0 == "_" || $0 == ":" || $0 == "-" }
  }

  private static func isAlphanumeric(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.value {
    case 0x30...0x39, 0x41...0x5A, 0x61...0x7A: return true
    default: return false
    }
  }
}
