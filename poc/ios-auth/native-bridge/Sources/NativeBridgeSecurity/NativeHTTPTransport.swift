import Foundation

struct MemoryOnlySyntheticCredentialStore: Sendable {
  let credential: String?
}

enum NativeOperation: Sendable {
  case probe
  #if DEBUG
    case fixture(FixtureOperation)

    enum FixtureOperation: String, Sendable, CaseIterable {
      case wrong, unknownStatus, unknownType, secretBody, echoedHeaders
      case oversized, endless, slow, disconnect
      case same301, same302, same303, same307, same308
      case cross301, cross302, cross303, cross307, cross308
    }
  #endif

  var path: String {
    switch self {
    case .probe: "/native-poc/probe"
    #if DEBUG
      case .fixture(let operation): "/native-poc/\(operation.rawValue)"
    #endif
    }
  }
}

enum NativeHTTPFailure: String, Error, Sendable, Codable {
  case policyRejected, missingCredential, callerHeadersRejected, redirectRejected
  case responseTooLarge, responseContractMismatch, cancelled, timedOut, disconnected
}

struct NativeHTTPReceipt: Sendable, Codable {
  var receivedBytes = 0
  var retainedBodyBytes = 0
  var redirectCount = 0
  var sessionInvalidated = false
  var sessionStarted = false
}

struct NativeHTTPResult: Sendable {
  let outcome: Result<BridgeResponse, NativeHTTPFailure>
  let receipt: NativeHTTPReceipt
}

/// Local PoC only: no exported plugin entrypoint or production authentication contract.
struct NativeHTTPTransport: Sendable {
  let origin: URL
  let policy: BridgeSecurityPolicy
  let credentials: MemoryOnlySyntheticCredentialStore
  var timeout: TimeInterval = 2

  func send(_ operation: NativeOperation = .probe, callerHeaders: [String: String] = [:]) async
    -> NativeHTTPResult
  {
    guard let token = credentials.credential else {
      return NativeHTTPResult(outcome: .failure(.missingCredential), receipt: NativeHTTPReceipt())
    }
    let authorized: AuthorizedNativeRequest
    do {
      try policy.validateDestination(origin)
      guard origin.path.isEmpty || origin.path == "/", origin.query == nil else {
        return NativeHTTPResult(outcome: .failure(.policyRejected), receipt: NativeHTTPReceipt())
      }
      authorized = try policy.authorize(
        BridgeRequest(
          method: "POST", url: origin.appendingPathComponent(operation.path),
          headers: callerHeaders), token: token)
      guard callerHeaders.isEmpty else {
        return NativeHTTPResult(
          outcome: .failure(.callerHeadersRejected), receipt: NativeHTTPReceipt())
      }
    } catch {
      return NativeHTTPResult(outcome: .failure(.policyRejected), receipt: NativeHTTPReceipt())
    }
    var request = URLRequest(url: authorized.url)
    request.httpMethod = authorized.method
    request.allHTTPHeaderFields = authorized.headers
    request.cachePolicy = .reloadIgnoringLocalCacheData
    let exchange = NativeHTTPExchange(policy: policy, timeout: timeout)
    return await withTaskCancellationHandler {
      await withCheckedContinuation { continuation in
        exchange.start(request, continuation: continuation)
      }
    } onCancel: {
      exchange.cancel()
    }
  }
}

// Delegate callbacks, cancellation and the deadline share this lock; no mutable state escapes it.
private final class NativeHTTPExchange: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private let policy: BridgeSecurityPolicy
  private let timeout: TimeInterval
  private var session: URLSession?
  private var continuation: CheckedContinuation<NativeHTTPResult, Never>?
  private var terminal: Result<BridgeResponse, NativeHTTPFailure>?
  private var response: BridgeResponse?
  private var receipt = NativeHTTPReceipt()
  private var deadline: DispatchWorkItem?

  init(policy: BridgeSecurityPolicy, timeout: TimeInterval) {
    precondition(policy.maximumResponseBytes > 0 && timeout > 0 && timeout.isFinite)
    self.policy = policy
    self.timeout = timeout
  }

  func start(_ request: URLRequest, continuation: CheckedContinuation<NativeHTTPResult, Never>) {
    lock.withLock {
      self.continuation = continuation
      if let terminal {
        continuation.resume(returning: NativeHTTPResult(outcome: terminal, receipt: receipt))
        self.continuation = nil
        return
      }
      let configuration = URLSessionConfiguration.ephemeral
      configuration.httpCookieStorage = nil
      configuration.httpShouldSetCookies = false
      configuration.urlCredentialStorage = nil
      configuration.urlCache = nil
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.timeoutIntervalForRequest = timeout
      configuration.timeoutIntervalForResource = timeout
      configuration.connectionProxyDictionary = [:]
      let queue = OperationQueue()
      queue.maxConcurrentOperationCount = 1
      let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
      self.session = session
      receipt.sessionStarted = true
      let deadline = DispatchWorkItem { [weak self] in self?.finish(.failure(.timedOut)) }
      self.deadline = deadline
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
      session.dataTask(with: request).resume()
    }
  }

  func cancel() { finish(.failure(.cancelled)) }

  private func finish(_ result: Result<BridgeResponse, NativeHTTPFailure>) {
    let activeSession: URLSession? = lock.withLock {
      guard terminal == nil else { return nil }
      terminal = result
      deadline?.cancel()
      deadline = nil
      return session
    }
    activeSession?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    lock.withLock { receipt.redirectCount += 1 }
    completionHandler(nil)
    finish(.failure(.redirectRejected))
  }

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler:
      @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    completionHandler(
      challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler:
      @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    completionHandler(.cancelAuthenticationChallenge, nil)
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    guard let http = response as? HTTPURLResponse else {
      completionHandler(.cancel)
      finish(.failure(.responseContractMismatch))
      return
    }
    guard response.expectedContentLength <= policy.maximumResponseBytes else {
      completionHandler(.cancel)
      finish(.failure(.responseTooLarge))
      return
    }
    guard http.statusCode == 200,
      http.value(forHTTPHeaderField: "Content-Type")?.lowercased() == "application/json"
    else {
      completionHandler(.cancel)
      finish(.failure(.responseContractMismatch))
      return
    }
    do {
      let projected = try policy.exposeStatusOnly(
        NativeTransportResponse(
          statusCode: http.statusCode,
          headers: ["Content-Type": "application/json"], body: Data()), allowedStatusCodes: [200])
      lock.withLock { self.response = projected }
      completionHandler(.allow)
    } catch {
      completionHandler(.cancel)
      finish(.failure(.responseContractMismatch))
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let exceeded = lock.withLock {
      guard terminal == nil else { return false }
      receipt.receivedBytes += data.count
      return receipt.receivedBytes > policy.maximumResponseBytes
    }
    if exceeded { finish(.failure(.responseTooLarge)) }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?
  ) {
    if let error {
      let code = (error as NSError).code
      finish(.failure(code == NSURLErrorTimedOut ? .timedOut : .disconnected))
    } else if let response = lock.withLock({ response }) {
      finish(.success(response))
    } else {
      finish(.failure(.responseContractMismatch))
    }
  }

  func urlSession(_ session: URLSession, didBecomeInvalidWithError error: (any Error)?) {
    let completion = lock.withLock {
      () -> (CheckedContinuation<NativeHTTPResult, Never>?, NativeHTTPResult) in
      receipt.sessionInvalidated = true
      self.session = nil
      let saved = continuation
      continuation = nil
      return (
        saved, NativeHTTPResult(outcome: terminal ?? .failure(.disconnected), receipt: receipt)
      )
    }
    completion.0?.resume(returning: completion.1)
  }
}
