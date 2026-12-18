import Capacitor
import Foundation

@objc(MinoriNativeHttpPlugin)
public final class MinoriNativeHttpPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "MinoriNativeHttpPlugin"
  public let jsName = BridgeContract.pluginName
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
  ]

  private let tasks = BridgeTaskRegistry()
  private lazy var client: BridgeClient? = Self.makeClient()

  private static func makeClient() -> BridgeClient? {
    #if DEBUG
      let allowLoopbackHTTP = true
    #else
      let allowLoopbackHTTP = false
    #endif
    let configured = Bundle.main.object(forInfoDictionaryKey: BridgeDestination.infoPlistKey) as? String
    guard let destination = try? BridgeDestination.parse(configured, allowLoopbackHTTP: allowLoopbackHTTP) else { return nil }
    let service = (Bundle.main.bundleIdentifier ?? "jp.minori.app") + ".session"
    return BridgeClient(
      builder: BridgeRequestBuilder(destination: destination),
      store: KeychainTokenStore(service: service),
      transport: URLSessionBridgeTransport())
  }

  @objc func request(_ call: CAPPluginCall) {
    guard let client else {
      reject(call, .destinationUnavailable)
      return
    }
    guard let requestID = call.getString("requestId"), BridgeIdentifier.isValid(requestID),
      let operationID = call.getString("operation"),
      let params = Self.strings(call.getObject("params")),
      let query = Self.strings(call.getObject("query")),
      let headers = Self.strings(call.getObject("headers"))
    else {
      reject(call, .operationNotAllowed)
      return
    }
    guard tasks.reserve(requestID) else {
      reject(call, .operationNotAllowed)
      return
    }
    let bridgeCall = BridgeCall(
      operationID: operationID, params: params, query: query, headers: headers, body: call.getString("body"))
    let task = Task { [tasks] () -> Void in
      let result = await client.perform(bridgeCall)
      tasks.finish(requestID)
      switch result {
      case .success(let value): call.resolve(["status": value.status, "body": value.body])
      case .failure(let failure): Self.rejectCall(call, failure)
      }
    }
    tasks.attach(requestID, task)
  }

  @objc func cancel(_ call: CAPPluginCall) {
    if let requestID = call.getString("requestId") { tasks.cancel(requestID) }
    call.resolve()
  }

  private func reject(_ call: CAPPluginCall, _ failure: BridgeFailure) {
    Self.rejectCall(call, failure)
  }

  private static func rejectCall(_ call: CAPPluginCall, _ failure: BridgeFailure) {
    call.reject(failure.rawValue, failure.rawValue)
  }

  private static func strings(_ object: JSObject?) -> [String: String]? {
    guard let object else { return nil }
    var result: [String: String] = [:]
    for (key, value) in object {
      guard let text = value as? String else { return nil }
      result[key] = text
    }
    return result
  }
}

/// The id is reserved before the task starts, so a task that finishes (or is
/// cancelled from JS) before `attach` never leaves a stale entry behind.
final class BridgeTaskRegistry: @unchecked Sendable {
  private enum Slot {
    case reserved
    case cancelRequested
    case running(Task<Void, Never>)
  }

  private let lock = NSLock()
  private var slots: [String: Slot] = [:]

  func reserve(_ id: String) -> Bool {
    locked {
      guard slots[id] == nil else { return false }
      slots[id] = .reserved
      return true
    }
  }

  func attach(_ id: String, _ task: Task<Void, Never>) {
    let cancelNow: Bool = locked {
      switch slots[id] {
      case .reserved:
        slots[id] = .running(task)
        return false
      case .cancelRequested:
        slots[id] = nil
        return true
      case .running, .none:
        return false
      }
    }
    if cancelNow { task.cancel() }
  }

  func finish(_ id: String) {
    locked { slots[id] = nil }
  }

  func cancel(_ id: String) {
    let running: Task<Void, Never>? = locked {
      switch slots[id] {
      case .reserved:
        slots[id] = .cancelRequested
        return nil
      case .running(let task):
        slots[id] = nil
        return task
      case .cancelRequested, .none:
        return nil
      }
    }
    running?.cancel()
  }

  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }
}
