import Foundation

public protocol BridgeTransporting: Sendable {
  func send(_ request: URLRequest, maxResponseBytes: Int, timeout: TimeInterval) async -> Result<BridgeHTTPReply, BridgeFailure>
}

/// URLSession transport with an ephemeral, cookie-less session per request.
/// Every redirect is refused, the body is capped while it streams in, and the
/// deadline is absolute so a trickling server cannot extend it.
public struct URLSessionBridgeTransport: BridgeTransporting, @unchecked Sendable {
  let protocolClasses: [AnyClass]?

  public init() { protocolClasses = nil }

  init(protocolClasses: [AnyClass]) { self.protocolClasses = protocolClasses }

  public func send(_ request: URLRequest, maxResponseBytes: Int, timeout: TimeInterval) async -> Result<BridgeHTTPReply, BridgeFailure> {
    let exchange = BridgeExchange(maxResponseBytes: maxResponseBytes, timeout: timeout, protocolClasses: protocolClasses)
    return await withTaskCancellationHandler {
      await withCheckedContinuation { continuation in
        exchange.start(request, continuation: continuation)
      }
    } onCancel: {
      exchange.cancel()
    }
  }
}

final class BridgeExchange: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let lock = NSLock()
  private let maxResponseBytes: Int
  private let timeout: TimeInterval
  private let protocolClasses: [AnyClass]?
  private var session: URLSession?
  private var continuation: CheckedContinuation<Result<BridgeHTTPReply, BridgeFailure>, Never>?
  private var terminal: Result<BridgeHTTPReply, BridgeFailure>?
  private var head: (status: Int, contentType: String?, sessionToken: String?)?
  private var body = Data()
  private var deadline: DispatchWorkItem?

  init(maxResponseBytes: Int, timeout: TimeInterval, protocolClasses: [AnyClass]?) {
    precondition(maxResponseBytes > 0 && timeout > 0 && timeout.isFinite)
    self.maxResponseBytes = maxResponseBytes
    self.timeout = timeout
    self.protocolClasses = protocolClasses
  }

  private func locked<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }

  static func configuration(timeout: TimeInterval, protocolClasses: [AnyClass]?) -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.httpCookieAcceptPolicy = .never
    configuration.urlCredentialStorage = nil
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.timeoutIntervalForRequest = timeout
    configuration.timeoutIntervalForResource = timeout
    configuration.connectionProxyDictionary = [:]
    if let protocolClasses { configuration.protocolClasses = protocolClasses }
    return configuration
  }

  func start(_ request: URLRequest, continuation: CheckedContinuation<Result<BridgeHTTPReply, BridgeFailure>, Never>) {
    let early: Result<BridgeHTTPReply, BridgeFailure>? = locked {
      if let terminal { return terminal }
      self.continuation = continuation
      let queue = OperationQueue()
      queue.maxConcurrentOperationCount = 1
      let session = URLSession(configuration: Self.configuration(timeout: timeout, protocolClasses: protocolClasses), delegate: self, delegateQueue: queue)
      self.session = session
      let deadline = DispatchWorkItem { [weak self] in self?.finish(.failure(.timedOut)) }
      self.deadline = deadline
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
      session.dataTask(with: request).resume()
      return nil
    }
    if let early { continuation.resume(returning: early) }
  }

  func cancel() { finish(.failure(.cancelled)) }

  private func finish(_ result: Result<BridgeHTTPReply, BridgeFailure>) {
    let activeSession: URLSession? = locked {
      guard terminal == nil else { return nil }
      terminal = result
      deadline?.cancel()
      deadline = nil
      return session
    }
    activeSession?.invalidateAndCancel()
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
    finish(.failure(.redirectRejected))
  }

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    completionHandler(
      challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    completionHandler(
      challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    guard let http = response as? HTTPURLResponse, response.expectedContentLength <= Int64(maxResponseBytes) else {
      completionHandler(.cancel)
      finish(.failure(response is HTTPURLResponse ? .responseTooLarge : .responseRejected))
      return
    }
    locked {
      head = (
        http.statusCode,
        http.value(forHTTPHeaderField: "Content-Type"),
        http.value(forHTTPHeaderField: BridgeContract.sessionTokenHeader)
      )
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let exceeded: Bool = locked {
      guard terminal == nil else { return false }
      if body.count + data.count > maxResponseBytes { return true }
      body.append(data)
      return false
    }
    if exceeded { finish(.failure(.responseTooLarge)) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    if let error {
      let code = (error as NSError).code
      finish(.failure(code == NSURLErrorTimedOut ? .timedOut : code == NSURLErrorCancelled ? .cancelled : .network))
      return
    }
    let reply: BridgeHTTPReply? = locked {
      guard let head else { return nil }
      return BridgeHTTPReply(status: head.status, contentType: head.contentType, sessionToken: head.sessionToken, body: body)
    }
    finish(reply.map { .success($0) } ?? .failure(.responseRejected))
  }

  func urlSession(_ session: URLSession, didBecomeInvalidWithError error: (any Error)?) {
    let completion: (CheckedContinuation<Result<BridgeHTTPReply, BridgeFailure>, Never>?, Result<BridgeHTTPReply, BridgeFailure>) = locked {
      self.session = nil
      let saved = continuation
      continuation = nil
      body = Data()
      return (saved, terminal ?? .failure(.network))
    }
    completion.0?.resume(returning: completion.1)
  }
}
