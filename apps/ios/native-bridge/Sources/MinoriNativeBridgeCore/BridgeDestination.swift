import Foundation

public enum BridgeDestinationError: Error, Equatable {
  case missing
  case invalid
}

/// The single API origin the bridge may contact. It comes from the app's Info.plist
/// (MinoriApiOrigin, filled from the MINORI_API_ORIGIN build setting), never from JS.
public struct BridgeDestination: Sendable, Equatable {
  public let scheme: String
  public let host: String
  public let port: Int?

  public static let infoPlistKey = "MinoriApiOrigin"
  private static let loopbackHosts: Set<String> = ["127.0.0.1", "localhost"]

  public static func parse(_ value: String?, allowLoopbackHTTP: Bool) throws -> BridgeDestination {
    guard let value, !value.isEmpty else { throw BridgeDestinationError.missing }
    guard let components = URLComponents(string: value),
      let scheme = components.scheme, let host = components.host, !host.isEmpty,
      components.user == nil, components.password == nil,
      components.query == nil, components.fragment == nil,
      components.path.isEmpty || components.path == "/",
      host == host.lowercased(), isHostName(host)
    else { throw BridgeDestinationError.invalid }
    switch scheme {
    case "https":
      guard components.port == nil || components.port == 443 else { throw BridgeDestinationError.invalid }
      return BridgeDestination(scheme: "https", host: host, port: nil)
    case "http":
      guard allowLoopbackHTTP, loopbackHosts.contains(host), let port = components.port, (1...65535).contains(port)
      else { throw BridgeDestinationError.invalid }
      return BridgeDestination(scheme: "http", host: host, port: port)
    default:
      throw BridgeDestinationError.invalid
    }
  }

  public func url(for operation: BridgeOperation, params: [String: String], query: [String: String]) throws -> URL {
    var components = URLComponents()
    components.scheme = scheme
    components.host = host
    components.port = port
    var encodedPath = ""
    for part in operation.path {
      switch part {
      case .literal(let value):
        encodedPath += "/" + value
      case .param(let name):
        guard let value = params[name], BridgeIdentifier.isValid(value),
          let encoded = value.addingPercentEncoding(withAllowedCharacters: Self.unreserved)
        else { throw BridgeFailure.parameterRejected }
        encodedPath += "/" + encoded
      case .positiveInteger(let name):
        guard let value = params[name], BridgePositiveInteger.isValid(value) else { throw BridgeFailure.parameterRejected }
        encodedPath += "/" + value
      }
    }
    components.percentEncodedPath = encodedPath
    if !query.isEmpty {
      components.queryItems = query.keys.sorted().map { URLQueryItem(name: $0, value: query[$0]) }
    }
    guard let url = components.url, url.scheme == scheme, url.host == host, url.port == port else {
      throw BridgeFailure.parameterRejected
    }
    return url
  }

  private static let unreserved = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")

  private static func isHostName(_ host: String) -> Bool {
    host.unicodeScalars.allSatisfy { scalar in
      switch scalar.value {
      case 0x30...0x39, 0x61...0x7A, 0x2D, 0x2E: return true
      default: return false
      }
    }
  }
}
