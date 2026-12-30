import Foundation
import XCTest

@testable import MinoriNativeBridgeCore

final class MemoryTokenStore: SessionTokenStore, @unchecked Sendable {
  private let lock = NSLock()
  private var token: String?
  var failStore = false
  var failLoad = false
  private(set) var deletes = 0

  init(_ token: String? = nil) { self.token = token }

  var current: String? {
    lock.lock()
    defer { lock.unlock() }
    return token
  }

  func load() throws -> String? {
    lock.lock()
    defer { lock.unlock() }
    if failLoad { throw KeychainTokenStoreError.osStatus(-25308) }
    return token
  }

  func store(_ token: String) throws {
    lock.lock()
    defer { lock.unlock() }
    if failStore { throw KeychainTokenStoreError.osStatus(-34018) }
    self.token = token
  }

  func delete() throws {
    lock.lock()
    defer { lock.unlock() }
    token = nil
    deletes += 1
  }
}

final class RecordingTransport: BridgeTransporting, @unchecked Sendable {
  private let lock = NSLock()
  private let reply: Result<BridgeHTTPReply, BridgeFailure>
  private(set) var requests: [URLRequest] = []

  init(_ reply: Result<BridgeHTTPReply, BridgeFailure>) { self.reply = reply }

  func send(_ request: URLRequest, maxResponseBytes: Int, timeout: TimeInterval) async -> Result<BridgeHTTPReply, BridgeFailure> {
    lock.lock()
    requests.append(request)
    lock.unlock()
    return reply
  }
}

final class SignInDuringFlightTransport: BridgeTransporting, @unchecked Sendable {
  private let store: MemoryTokenStore
  private let arriving: String
  private let reply: Result<BridgeHTTPReply, BridgeFailure>

  init(store: MemoryTokenStore, arriving: String, reply: Result<BridgeHTTPReply, BridgeFailure>) {
    self.store = store
    self.arriving = arriving
    self.reply = reply
  }

  func send(_ request: URLRequest, maxResponseBytes: Int, timeout: TimeInterval) async -> Result<BridgeHTTPReply, BridgeFailure> {
    try? store.store(arriving)
    return reply
  }
}

final class LockDuringFlightTransport: BridgeTransporting, @unchecked Sendable {
  private let store: MemoryTokenStore
  private let reply: Result<BridgeHTTPReply, BridgeFailure>

  init(store: MemoryTokenStore, reply: Result<BridgeHTTPReply, BridgeFailure>) {
    self.store = store
    self.reply = reply
  }

  func send(_ request: URLRequest, maxResponseBytes: Int, timeout: TimeInterval) async -> Result<BridgeHTTPReply, BridgeFailure> {
    store.failLoad = true
    return reply
  }
}

final class BridgeClientTests: XCTestCase {
  private let issued = "issuedtoken0123456789.c2lnbmF0dXJlLXZhbHVl"
  private let builder = BridgeRequestBuilder(destination: try! BridgeDestination.parse("https://api.example.com", allowLoopbackHTTP: false))

  private func json(_ status: Int, _ body: String, token: String? = nil) -> Result<BridgeHTTPReply, BridgeFailure> {
    .success(BridgeHTTPReply(status: status, contentType: "application/json", sessionToken: token, body: Data(body.utf8)))
  }

  private func call(_ id: String, body: String? = nil) -> BridgeCall {
    BridgeCall(operationID: id, params: [:], query: [:], headers: [:], body: body)
  }

  func testSignInKeepsTheTokenNativeAndLaterRequestsCarryIt() async throws {
    let store = MemoryTokenStore()
    let signIn = RecordingTransport(json(200, "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"n\",\"email\":\"e\"}}", token: issued))
    let result = await BridgeClient(builder: builder, store: store, transport: signIn).perform(call("auth.signIn", body: "{}"))
    let value = try result.get()
    XCTAssertFalse(value.body.contains("issuedtoken"))
    XCTAssertEqual(store.current, issued)

    let session = RecordingTransport(json(200, "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"n\",\"email\":\"e\"}}"))
    _ = await BridgeClient(builder: builder, store: store, transport: session).perform(call("auth.getSession"))
    XCTAssertEqual(session.requests.first?.value(forHTTPHeaderField: "Authorization"), "Bearer \(issued)")
  }

  func testSignedOutAndSignOutClearTheKeychainEvenWhenTheServerFails() async {
    let signedOut = MemoryTokenStore(issued)
    _ = await BridgeClient(builder: builder, store: signedOut, transport: RecordingTransport(json(200, "{\"status\":\"signed_out\"}")))
      .perform(call("auth.getSession"))
    XCTAssertNil(signedOut.current)

    let offline = MemoryTokenStore(issued)
    let result = await BridgeClient(builder: builder, store: offline, transport: RecordingTransport(.failure(.network)))
      .perform(call("auth.signOut", body: "{}"))
    XCTAssertEqual(result, .failure(.network))
    XCTAssertNil(offline.current)
  }

  func testAKeychainWriteFailureFailsClosedAndLeavesNoToken() async {
    let store = MemoryTokenStore("previous.token-value-0123456789")
    store.failStore = true
    let result = await BridgeClient(
      builder: builder, store: store,
      transport: RecordingTransport(json(200, "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"n\",\"email\":\"e\"}}", token: issued))
    ).perform(call("auth.signIn", body: "{}"))
    XCTAssertEqual(result, .failure(.credentialStoreFailed))
    XCTAssertNil(store.current)
  }

  func testALateSignedOutReplyKeepsATokenStoredWhileItWasInFlight() async {
    let anonymous = MemoryTokenStore()
    _ = await BridgeClient(
      builder: builder, store: anonymous,
      transport: SignInDuringFlightTransport(store: anonymous, arriving: issued, reply: json(200, "{\"status\":\"signed_out\"}"))
    ).perform(call("auth.getSession"))
    XCTAssertEqual(anonymous.current, issued)

    let previous = "previous.token-value-0123456789"
    let signingOut = MemoryTokenStore(previous)
    _ = await BridgeClient(
      builder: builder, store: signingOut,
      transport: SignInDuringFlightTransport(store: signingOut, arriving: issued, reply: json(200, "{\"status\":\"signed_out\"}"))
    ).perform(call("auth.signOut", body: "{}"))
    XCTAssertEqual(signingOut.current, issued)
  }

  func testAnUnreadableKeychainBlocksTokenCallsWithoutLoggingOut() async {
    let store = MemoryTokenStore(issued)
    store.failLoad = true
    let transport = RecordingTransport(json(200, "{\"status\":\"signed_out\"}"))
    let result = await BridgeClient(builder: builder, store: store, transport: transport).perform(call("auth.getSession"))
    XCTAssertEqual(result, .failure(.credentialUnavailable))
    XCTAssertTrue(transport.requests.isEmpty)
    XCTAssertEqual(store.deletes, 0)

    let signIn = RecordingTransport(json(200, "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"n\",\"email\":\"e\"}}", token: issued))
    let signedIn = await BridgeClient(builder: builder, store: store, transport: signIn).perform(call("auth.signIn", body: "{}"))
    XCTAssertEqual(try? signedIn.get().status, 200)
    XCTAssertNil(signIn.requests.first?.value(forHTTPHeaderField: "Authorization"))
  }

  func testASignedOutReplyKeepsTheTokenWhenTheKeychainLockedMeanwhile() async {
    let store = MemoryTokenStore(issued)
    _ = await BridgeClient(
      builder: builder, store: store,
      transport: LockDuringFlightTransport(store: store, reply: json(200, "{\"status\":\"signed_out\"}"))
    ).perform(call("auth.getSession"))
    XCTAssertEqual(store.deletes, 0)
    XCTAssertEqual(store.current, issued)
  }

  func testRejectedCallsNeverReachTheNetwork() async {
    let transport = RecordingTransport(json(200, "{}"))
    let client = BridgeClient(builder: builder, store: MemoryTokenStore(issued), transport: transport)
    let result = await client.perform(BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: ["cookie": "a"], body: nil))
    XCTAssertEqual(result, .failure(.headerRejected))
    XCTAssertTrue(transport.requests.isEmpty)
  }
}

final class StubProtocol: URLProtocol {
  static var respond: ((URLProtocol) -> Void)?

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func startLoading() { Self.respond?(self) }
  override func stopLoading() {}
}

final class URLSessionBridgeTransportTests: XCTestCase {
  private let request = URLRequest(url: URL(string: "https://api.example.com/api/auth/get-session")!)

  func testRefusesEveryRedirect() async {
    StubProtocol.respond = { stub in
      let redirect = HTTPURLResponse(url: stub.request.url!, statusCode: 302, httpVersion: nil, headerFields: ["Location": "https://api.example.com/other"])!
      stub.client?.urlProtocol(stub, wasRedirectedTo: URLRequest(url: URL(string: "https://api.example.com/other")!), redirectResponse: redirect)
    }
    let result = await URLSessionBridgeTransport(protocolClasses: [StubProtocol.self]).send(request, maxResponseBytes: 1024, timeout: 5)
    XCTAssertEqual(result, .failure(.redirectRejected))
  }

  func testCapsTheBodyWhileItArrives() async {
    StubProtocol.respond = { stub in
      let response = HTTPURLResponse(url: stub.request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
      stub.client?.urlProtocol(stub, didReceive: response, cacheStoragePolicy: .notAllowed)
      stub.client?.urlProtocol(stub, didLoad: Data(repeating: 0x20, count: 2048))
      stub.client?.urlProtocolDidFinishLoading(stub)
    }
    let result = await URLSessionBridgeTransport(protocolClasses: [StubProtocol.self]).send(request, maxResponseBytes: 1024, timeout: 5)
    XCTAssertEqual(result, .failure(.responseTooLarge))
  }

  func testReturnsStatusContentTypeAndTheSessionHeaderOnly() async throws {
    StubProtocol.respond = { stub in
      let response = HTTPURLResponse(
        url: stub.request.url!, statusCode: 200, httpVersion: nil,
        headerFields: ["Content-Type": "application/json", "Set-Auth-Token": "a.b", "Set-Cookie": "s=1"])!
      stub.client?.urlProtocol(stub, didReceive: response, cacheStoragePolicy: .notAllowed)
      stub.client?.urlProtocol(stub, didLoad: Data("{}".utf8))
      stub.client?.urlProtocolDidFinishLoading(stub)
    }
    let reply = try await URLSessionBridgeTransport(protocolClasses: [StubProtocol.self]).send(request, maxResponseBytes: 1024, timeout: 5).get()
    XCTAssertEqual(reply, BridgeHTTPReply(status: 200, contentType: "application/json", sessionToken: "a.b", body: Data("{}".utf8)))
  }
}
