import Foundation

/// Fixed failure vocabulary returned to JS and written to logs. It never carries
/// a URL, header, body or Foundation error text.
public enum BridgeFailure: String, Error, Sendable, Equatable {
  case operationNotAllowed = "OPERATION_NOT_ALLOWED"
  case parameterRejected = "PARAMETER_REJECTED"
  case headerRejected = "HEADER_REJECTED"
  case bodyRejected = "BODY_REJECTED"
  case destinationUnavailable = "DESTINATION_UNAVAILABLE"
  case redirectRejected = "REDIRECT_REJECTED"
  case responseTooLarge = "RESPONSE_TOO_LARGE"
  case responseRejected = "RESPONSE_REJECTED"
  case credentialStoreFailed = "CREDENTIAL_STORE_FAILED"
  case credentialUnavailable = "CREDENTIAL_UNAVAILABLE"
  case timedOut = "TIMED_OUT"
  case cancelled = "CANCELLED"
  case network = "NETWORK"
}

public struct BridgeCall: Sendable, Equatable {
  public let operationID: String
  public let params: [String: String]
  public let query: [String: String]
  public let headers: [String: String]
  public let body: String?

  public init(operationID: String, params: [String: String], query: [String: String], headers: [String: String], body: String?) {
    self.operationID = operationID
    self.params = params
    self.query = query
    self.headers = headers
    self.body = body
  }
}

public struct BridgeRequestBuilder: Sendable {
  public let destination: BridgeDestination
  public let timeout: TimeInterval

  public init(destination: BridgeDestination, timeout: TimeInterval = 30) {
    self.destination = destination
    self.timeout = timeout
  }

  public func operation(for call: BridgeCall) throws -> BridgeOperation {
    guard let operation = BridgeOperation.named(call.operationID) else { throw BridgeFailure.operationNotAllowed }
    return operation
  }

  public func build(_ call: BridgeCall, operation: BridgeOperation, token: String?) throws -> URLRequest {
    guard Set(call.params.keys) == Set(operation.parameterNames) else { throw BridgeFailure.parameterRejected }
    for (key, value) in call.query {
      guard operation.query[key]?.contains(value) == true else { throw BridgeFailure.parameterRejected }
    }
    let url = try destination.url(for: operation, params: call.params, query: call.query)
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    request.httpMethod = operation.method.rawValue
    request.httpShouldHandleCookies = false
    request.setValue(BridgeContract.clientID, forHTTPHeaderField: BridgeContract.clientHeader)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    for (name, value) in call.headers {
      guard let header = BridgeRequestHeader(rawValue: name), operation.headers.contains(header), Self.isValid(value, for: header)
      else { throw BridgeFailure.headerRejected }
      request.setValue(value, forHTTPHeaderField: header.rawValue)
    }
    switch operation.body {
    case .none:
      guard call.body == nil else { throw BridgeFailure.bodyRejected }
    case .optionalJSON where call.body == nil:
      break
    case .json, .optionalJSON:
      guard let body = call.body, let data = body.data(using: .utf8), !data.isEmpty, data.count <= operation.maxRequestBytes,
        (try? JSONSerialization.jsonObject(with: data)) is [String: Any]
      else { throw BridgeFailure.bodyRejected }
      request.httpBody = data
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    if let token, operation.response != .sessionIssue {
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    }
    return request
  }

  static func isValid(_ value: String, for header: BridgeRequestHeader) -> Bool {
    switch header {
    case .organizationId:
      return BridgeIdentifier.isValid(value)
    case .idempotencyKey:
      return (1...128).contains(value.unicodeScalars.count)
        && value.unicodeScalars.allSatisfy { (0x21...0x7E).contains($0.value) }
    }
  }
}
