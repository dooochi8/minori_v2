import Foundation

public struct BridgeHTTPReply: Sendable, Equatable {
  public let status: Int
  public let contentType: String?
  public let sessionToken: String?
  public let body: Data

  public init(status: Int, contentType: String?, sessionToken: String?, body: Data) {
    self.status = status
    self.contentType = contentType
    self.sessionToken = sessionToken
    self.body = body
  }
}

public enum BridgeSessionEffect: Sendable, Equatable {
  case keep
  case store(String)
  case clear
}

public struct BridgeProjection: Sendable, Equatable {
  public let status: Int
  public let body: String
  public let effect: BridgeSessionEffect
}

/// Turns a server reply into the only thing JS may see: the status and a JSON body
/// rebuilt from parsed values. Headers are never forwarded.
public enum BridgeResponseProjector {
  static let credentialKeys: Set<String> = [
    "token", "sessiontoken", "session_token", "accesstoken", "access_token",
    "refreshtoken", "refresh_token", "set-auth-token", "set-cookie", "cookie", "authorization",
  ]

  public static func project(_ reply: BridgeHTTPReply, operation: BridgeOperation, knownToken: String?) throws -> BridgeProjection {
    guard isJSON(reply.contentType), reply.body.count <= operation.maxResponseBytes else {
      throw BridgeFailure.responseRejected
    }
    let secrets = [knownToken, reply.sessionToken].compactMap { $0 }
    guard !reflects(secrets, in: reply.body) else { throw BridgeFailure.responseRejected }
    guard let value = try? JSONSerialization.jsonObject(with: reply.body) else { throw BridgeFailure.responseRejected }

    if reply.status == operation.successStatus {
      return try success(value, status: reply.status, operation: operation, sessionToken: reply.sessionToken)
    }
    guard BridgeContract.errorStatuses.contains(reply.status), let error = publicError(value) else {
      throw BridgeFailure.responseRejected
    }
    let effect: BridgeSessionEffect
    switch operation.response {
    case .sessionEnd: effect = .clear
    case .sessionRead: effect = reply.status == 401 ? .clear : .keep
    case .sessionIssue, .json: effect = .keep
    }
    return BridgeProjection(status: reply.status, body: try serialize(error), effect: effect)
  }

  private static func success(_ value: Any, status: Int, operation: BridgeOperation, sessionToken: String?) throws -> BridgeProjection {
    switch operation.response {
    case .json:
      guard !containsCredentialKey(value) else { throw BridgeFailure.responseRejected }
      return BridgeProjection(status: status, body: try serialize(value), effect: .keep)
    case .sessionIssue:
      guard let token = sessionToken, isSessionToken(token), let user = authenticatedUser(value) else {
        throw BridgeFailure.responseRejected
      }
      return BridgeProjection(status: status, body: try serialize(authenticated(user)), effect: .store(token))
    case .sessionRead:
      if isSignedOut(value) {
        return BridgeProjection(status: status, body: try serialize(["status": "signed_out"]), effect: .clear)
      }
      guard let user = authenticatedUser(value) else { throw BridgeFailure.responseRejected }
      return BridgeProjection(status: status, body: try serialize(authenticated(user)), effect: .keep)
    case .sessionEnd:
      guard isSignedOut(value) else { throw BridgeFailure.responseRejected }
      return BridgeProjection(status: status, body: try serialize(["status": "signed_out"]), effect: .clear)
    }
  }

  private static func authenticated(_ user: [String: String]) -> [String: Any] {
    let body: [String: Any] = ["status": "authenticated", "user": user]
    return body
  }

  static func isJSON(_ contentType: String?) -> Bool {
    guard let contentType else { return false }
    let mediaType = contentType.split(separator: ";", maxSplits: 1).first.map(String.init) ?? ""
    return mediaType.trimmingCharacters(in: .whitespaces).lowercased() == "application/json"
  }

  static func isSessionToken(_ token: String) -> Bool {
    let parts = token.split(separator: ".", omittingEmptySubsequences: false)
    return parts.count == 2 && parts.allSatisfy { !$0.isEmpty } && (16...1024).contains(token.utf8.count)
      && token.unicodeScalars.allSatisfy { scalar in
        switch scalar.value {
        case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x2D, 0x2E, 0x5F, 0x25, 0x2B, 0x2F, 0x3D: return true
        default: return false
        }
      }
  }

  static func reflects(_ secrets: [String], in body: Data) -> Bool {
    guard let text = String(data: body, encoding: .utf8) else { return true }
    let unescaped = text.replacingOccurrences(of: "\\/", with: "/")
    for secret in secrets {
      var candidates = [secret]
      if let decoded = secret.removingPercentEncoding { candidates.append(decoded) }
      if let unsigned = secret.split(separator: ".").first { candidates.append(String(unsigned)) }
      for candidate in candidates where candidate.utf8.count >= 16 {
        if text.contains(candidate) || unescaped.contains(candidate) { return true }
      }
    }
    return false
  }

  static func containsCredentialKey(_ value: Any) -> Bool {
    if let object = value as? [String: Any] {
      return object.contains { key, nested in credentialKeys.contains(key.lowercased()) || containsCredentialKey(nested) }
    }
    if let array = value as? [Any] {
      return array.contains { containsCredentialKey($0) }
    }
    return false
  }

  private static func authenticatedUser(_ value: Any) -> [String: String]? {
    guard let object = value as? [String: Any], object["status"] as? String == "authenticated",
      let user = object["user"] as? [String: Any],
      let id = user["id"] as? String, !id.isEmpty,
      let name = user["name"] as? String,
      let email = user["email"] as? String
    else { return nil }
    return ["id": id, "name": name, "email": email]
  }

  private static func isSignedOut(_ value: Any) -> Bool {
    (value as? [String: Any])?["status"] as? String == "signed_out"
  }

  private static func publicError(_ value: Any) -> [String: String]? {
    guard let object = value as? [String: Any], let code = object["code"] as? String, let message = object["message"] as? String
    else { return nil }
    var error = ["code": code, "message": message]
    if let requestID = object["request_id"] as? String { error["request_id"] = requestID }
    return error
  }

  private static func serialize(_ value: Any) throws -> String {
    guard JSONSerialization.isValidJSONObject(value),
      let data = try? JSONSerialization.data(withJSONObject: value, options: [.withoutEscapingSlashes]),
      let text = String(data: data, encoding: .utf8)
    else { throw BridgeFailure.responseRejected }
    return text
  }
}
