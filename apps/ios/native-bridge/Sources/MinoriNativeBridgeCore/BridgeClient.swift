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
  private let tokenLock = NSLock()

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
    let token: String?
    do {
      operation = try builder.operation(for: call)
      token = try readToken(for: operation)
      request = try builder.build(call, operation: operation, token: token)
    } catch let failure as BridgeFailure {
      return .failure(failure)
    } catch {
      return .failure(.operationNotAllowed)
    }
    let reply = await transport.send(request, maxResponseBytes: operation.maxResponseBytes, timeout: builder.timeout)
    if operation.response == .sessionEnd { clearToken(ifStillHolding: token) }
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
      clearToken(ifStillHolding: token)
    case .store(let issued):
      guard storeToken(issued) else { return .failure(.credentialStoreFailed) }
    }
    return .success(BridgeResult(status: projection.status, body: projection.body))
  }

  /// Sign-in sends no token, so a Keychain that is briefly unreadable (locked,
  /// data protection not yet available) only blocks the calls that need one,
  /// and never logs the user out. Unreadable bytes are dropped.
  private func readToken(for operation: BridgeOperation) throws -> String? {
    if operation.response == .sessionIssue { return nil }
    return try locked {
      do {
        return try store.load()
      } catch KeychainTokenStoreError.unexpectedData {
        try? store.delete()
        return nil
      } catch {
        throw BridgeFailure.credentialUnavailable
      }
    }
  }

  /// A signed-out reply only ends the session it was sent with: a token stored
  /// by a sign-in that finished meanwhile is kept.
  private func clearToken(ifStillHolding used: String?) {
    locked {
      guard let current = try? store.load() else {
        try? store.delete()
        return
      }
      if current == used { try? store.delete() }
    }
  }

  private func storeToken(_ issued: String) -> Bool {
    locked {
      do {
        try store.store(issued)
        return true
      } catch {
        try? store.delete()
        return false
      }
    }
  }

  private func locked<T>(_ body: () throws -> T) rethrows -> T {
    tokenLock.lock()
    defer { tokenLock.unlock() }
    return try body()
  }
}
