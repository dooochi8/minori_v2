import Foundation

public struct BridgeResult: Sendable, Equatable {
  public let status: Int
  public let body: String
}

/// Runs one JS request: validate against the generated table, attach the
/// Keychain token natively, send, project the reply, then apply the session effect.
public final class BridgeClient: @unchecked Sendable {
  private let builder: BridgeRequestBuilder
  private let store: SessionTokenStore
  private let transport: BridgeTransporting

  public init(builder: BridgeRequestBuilder, store: SessionTokenStore, transport: BridgeTransporting) {
    self.builder = builder
    self.store = store
    self.transport = transport
  }

  public func perform(_ call: BridgeCall) async -> Result<BridgeResult, BridgeFailure> {
    let result = await run(call)
    switch result {
    case .success(let value): BridgeLog.record(operation: call.operationID, outcome: "ok", status: value.status)
    case .failure(let failure): BridgeLog.record(operation: call.operationID, outcome: failure.rawValue, status: nil)
    }
    return result
  }

  private func run(_ call: BridgeCall) async -> Result<BridgeResult, BridgeFailure> {
    let operation: BridgeOperation
    let request: URLRequest
    let token = loadToken()
    do {
      operation = try builder.operation(for: call)
      request = try builder.build(call, operation: operation, token: token)
    } catch let failure as BridgeFailure {
      return .failure(failure)
    } catch {
      return .failure(.operationNotAllowed)
    }
    let reply = await transport.send(request, maxResponseBytes: operation.maxResponseBytes, timeout: builder.timeout)
    if operation.response == .sessionEnd { clearToken() }
    let projection: BridgeProjection
    switch reply {
    case .failure(let failure):
      return .failure(failure)
    case .success(let value):
      do {
        projection = try BridgeResponseProjector.project(value, operation: operation, knownToken: token)
      } catch {
        return .failure(.responseRejected)
      }
    }
    switch projection.effect {
    case .keep:
      break
    case .clear:
      clearToken()
    case .store(let issued):
      do {
        try store.store(issued)
      } catch {
        clearToken()
        return .failure(.credentialStoreFailed)
      }
    }
    return .success(BridgeResult(status: projection.status, body: projection.body))
  }

  private func loadToken() -> String? {
    do {
      return try store.load()
    } catch {
      clearToken()
      return nil
    }
  }

  private func clearToken() {
    try? store.delete()
  }
}
