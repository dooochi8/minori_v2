import Foundation

public enum BridgePolicyError: Error, Equatable, Sendable {
  case destinationNotAllowed
  case methodNotAllowed
  case callerSuppliedCredentialHeader(String)
  case invalidNativeCredential
  case responseTooLarge
  case responseContractMismatch
}

public struct BridgeRequest: Equatable, Sendable {
  public let method: String
  public let url: URL
  public let headers: [String: String]
  public let body: Data?

  public init(method: String, url: URL, headers: [String: String] = [:], body: Data? = nil) {
    self.method = method
    self.url = url
    self.headers = headers
    self.body = body
  }
}

/// Native-only request. This type must not be serialized through the Capacitor bridge.
public struct AuthorizedNativeRequest: Equatable, Sendable {
  public let method: String
  public let url: URL
  public let headers: [String: String]
  public let body: Data?
}

/// Response shape that is safe to serialize through the Capacitor bridge.
/// The native response body is deliberately absent. Every body-bearing endpoint
/// needs a separate, explicit DTO projection before it can cross the bridge.
public struct BridgeResponse: Equatable, Sendable {
  public let statusCode: Int
  public let headers: [String: String]
}

/// Raw transport data is native-only and must never be serialized directly.
public struct NativeTransportResponse: Equatable, Sendable {
  public let statusCode: Int
  public let headers: [String: String]
  public let body: Data

  public init(statusCode: Int, headers: [String: String], body: Data) {
    self.statusCode = statusCode
    self.headers = headers
    self.body = body
  }
}

public struct BridgeSecurityPolicy: Sendable {
  private let allowedHosts: Set<String>
  let maximumResponseBytes: Int
  private let loopbackPort: Int?

  private static let allowedMethods: Set<String> = ["GET", "POST", "PUT", "PATCH", "DELETE"]
  private static let credentialRequestHeaders: Set<String> = [
    "authorization",
    "cookie",
    "proxy-authorization",
    "x-api-key",
  ]
  private static let exposedResponseHeaders: Set<String> = [
    "content-type",
    "etag",
    "last-modified",
    "retry-after",
    "x-request-id",
  ]

  public init(allowedHosts: Set<String>, maximumResponseBytes: Int = 2 * 1_024 * 1_024) {
    self.allowedHosts = Set(allowedHosts.map { $0.lowercased() })
    self.maximumResponseBytes = maximumResponseBytes
    self.loopbackPort = nil
  }

  #if DEBUG
    init(loopbackPort: Int, maximumResponseBytes: Int) {
      precondition([5995, 5996].contains(loopbackPort))
      self.allowedHosts = ["127.0.0.1"]
      self.maximumResponseBytes = maximumResponseBytes
      self.loopbackPort = loopbackPort
    }
  #endif

  public func validateDestination(_ url: URL) throws {
    guard
      let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
      let host = components.host?.lowercased(),
      allowedHosts.contains(host),
      components.user == nil,
      components.password == nil,
      components.fragment == nil
    else {
      throw BridgePolicyError.destinationNotAllowed
    }
    if let loopbackPort {
      guard components.scheme == "http", host == "127.0.0.1", components.port == loopbackPort else {
        throw BridgePolicyError.destinationNotAllowed
      }
    } else {
      guard components.scheme?.lowercased() == "https",
        components.port == nil || components.port == 443
      else { throw BridgePolicyError.destinationNotAllowed }
    }
  }

  /// Builds the native request. `token` must come directly from native storage.
  /// The caller-facing request cannot set or override credential headers.
  public func authorize(_ request: BridgeRequest, token: String) throws -> AuthorizedNativeRequest {
    try validateDestination(request.url)

    guard
      !token.isEmpty,
      token.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) })
    else {
      throw BridgePolicyError.invalidNativeCredential
    }

    let method = request.method.uppercased()
    guard Self.allowedMethods.contains(method) else {
      throw BridgePolicyError.methodNotAllowed
    }

    for name in request.headers.keys {
      let normalizedName = name.lowercased()
      if Self.credentialRequestHeaders.contains(normalizedName) {
        throw BridgePolicyError.callerSuppliedCredentialHeader(normalizedName)
      }
    }

    var headers = request.headers
    headers["Authorization"] = "Bearer \(token)"
    return AuthorizedNativeRequest(
      method: method,
      url: request.url,
      headers: headers,
      body: request.body
    )
  }

  /// Authenticated requests fail closed on every redirect. A later implementation may
  /// add a narrower policy only after origin, method, and header forwarding are tested.
  public func permitsRedirect(from _: URL, to _: URL) -> Bool {
    false
  }

  /// Projects a native-consumed response to status and allowlisted metadata only.
  /// There is intentionally no generic JSON or text response contract.
  public func exposeStatusOnly(
    _ response: NativeTransportResponse,
    allowedStatusCodes: Set<Int>
  ) throws -> BridgeResponse {
    guard response.body.count <= maximumResponseBytes else {
      throw BridgePolicyError.responseTooLarge
    }
    guard allowedStatusCodes.contains(response.statusCode) else {
      throw BridgePolicyError.responseContractMismatch
    }

    let safeHeaders = response.headers.reduce(into: [String: String]()) { result, pair in
      let normalizedName = pair.key.lowercased()
      if Self.exposedResponseHeaders.contains(normalizedName) {
        result[normalizedName] = pair.value
      }
    }

    return BridgeResponse(
      statusCode: response.statusCode,
      headers: safeHeaders
    )
  }
}

public enum BridgeLog {
  /// Deliberately logs metadata only. Path, query, headers, and body never enter the log API.
  public static func metadata(method: String, url: URL, statusCode: Int?) -> String {
    let host = url.host?.lowercased() ?? "invalid-host"
    let status = statusCode.map(String.init) ?? "pending"
    return "native_http method=\(method.uppercased()) host=\(host) status=\(status)"
  }
}
