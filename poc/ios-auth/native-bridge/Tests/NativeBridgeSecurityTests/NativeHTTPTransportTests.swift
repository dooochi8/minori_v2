#if DEBUG
  import Foundation
  import Testing

  @testable import NativeBridgeSecurity

  private struct ServerRequest: Decodable {
    let port: Int
    let operation: String
    let method: String
    let credentialPresent: Bool
    let credentialMatches: Bool
    let cookiePresent: Bool
  }

  private struct ExchangeEvidence: Codable {
    let label: String
    let category: String
    let failure: NativeHTTPFailure?
    let status: Int?
    let receipt: NativeHTTPReceipt
    let elapsedMilliseconds: Int
    let secretInDTO: Bool
  }

  private struct RequestCountEvidence: Codable {
    let label: String
    let before: Int
    let after: Int
  }

  @Test(
    .enabled(
      if: ProcessInfo.processInfo.environment["NATIVE_POC_CREDENTIAL"] != nil,
      "Run scripts/run-transport.mjs to start the owned HTTP fixture"))
  func realLoopbackHTTPTransport() async throws {
    let environment = ProcessInfo.processInfo.environment
    let credential = try #require(environment["NATIVE_POC_CREDENTIAL"])
    let output = try #require(environment["NATIVE_POC_OUTPUT"])
    let origin = try #require(URL(string: "http://127.0.0.1:5995"))
    let policy = BridgeSecurityPolicy(loopbackPort: 5995, maximumResponseBytes: 4096)
    let transport = NativeHTTPTransport(
      origin: origin, policy: policy,
      credentials: MemoryOnlySyntheticCredentialStore(credential: credential))
    var evidence: [ExchangeEvidence] = []
    var requestCounts: [RequestCountEvidence] = []

    func counts() async throws -> [ServerRequest] {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.connectionProxyDictionary = [:]
      let session = URLSession(configuration: configuration)
      defer { session.invalidateAndCancel() }
      let (data, _) = try await session.data(from: origin.appendingPathComponent("__counts"))
      return try JSONDecoder().decode([ServerRequest].self, from: data)
    }

    func record(
      _ result: NativeHTTPResult, label: String, category: String,
      since start: Date, expected: NativeHTTPFailure?
    ) {
      let failure: NativeHTTPFailure?
      let status: Int?
      let secretInDTO: Bool
      switch result.outcome {
      case .success(let dto):
        failure = nil
        status = dto.statusCode
        secretInDTO = String(describing: dto).contains(credential)
        #expect(dto.statusCode == 200)
        #expect(dto.headers == ["content-type": "application/json"])
        #expect(Mirror(reflecting: dto).children.compactMap(\.label) == ["statusCode", "headers"])
      case .failure(let error):
        failure = error
        status = nil
        secretInDTO = false
      }
      #expect(failure == expected)
      #expect(!secretInDTO)
      #expect(result.receipt.retainedBodyBytes == 0)
      if result.receipt.sessionStarted { #expect(result.receipt.sessionInvalidated) }
      evidence.append(
        ExchangeEvidence(
          label: label, category: category, failure: failure,
          status: status, receipt: result.receipt,
          elapsedMilliseconds: Int(Date().timeIntervalSince(start) * 1000), secretInDTO: secretInDTO
        ))
    }

    var start = Date()
    record(
      await transport.send(), label: "fixed-post-probe", category: "normal", since: start,
      expected: nil)
    let probeRequests = try await counts()
    #expect(probeRequests.count == 1)
    #expect(probeRequests.first?.method == "POST")
    #expect(probeRequests.first?.operation == "probe")
    #expect(probeRequests.first?.credentialMatches == true)
    #expect(probeRequests.first?.cookiePresent == false)

    let missing = NativeHTTPTransport(
      origin: origin, policy: policy,
      credentials: MemoryOnlySyntheticCredentialStore(credential: nil))
    start = Date()
    record(
      await missing.send(), label: "missing-credential", category: "negative", since: start,
      expected: .missingCredential)
    requestCounts.append(
      RequestCountEvidence(label: "missing-credential", before: 1, after: try await counts().count))
    #expect(requestCounts.last?.after == 1)
    for invalid in ["", "synthetic\r\ninvalid"] {
      let before = try await counts().count
      let invalidTransport = NativeHTTPTransport(
        origin: origin, policy: policy,
        credentials: MemoryOnlySyntheticCredentialStore(credential: invalid))
      start = Date()
      record(
        await invalidTransport.send(), label: "invalid-credential-\(evidence.count)",
        category: "negative", since: start, expected: .policyRejected)
      let after = try await counts().count
      requestCounts.append(
        RequestCountEvidence(label: "invalid-credential", before: before, after: after))
      #expect(after == before)
    }
    let wrong = NativeHTTPTransport(
      origin: origin, policy: policy,
      credentials: MemoryOnlySyntheticCredentialStore(credential: "synthetic-wrong"))
    start = Date()
    record(
      await wrong.send(.fixture(.wrong)), label: "wrong-credential-401", category: "negative",
      since: start, expected: .responseContractMismatch)

    for destination in [
      "http://127.0.0.1:5996", "http://localhost:5995", "http://127.0.0.1:5997",
      "https://127.0.0.1:5995", "http://127.0.0.1:5995/unowned",
      "http://127.0.0.1:5995?query=unowned",
    ] {
      let before = try await counts().count
      let forbidden = NativeHTTPTransport(
        origin: try #require(URL(string: destination)), policy: policy,
        credentials: MemoryOnlySyntheticCredentialStore(credential: credential))
      start = Date()
      record(
        await forbidden.send(), label: "disallowed-destination-\(evidence.count)",
        category: "negative", since: start, expected: .policyRejected)
      let after = try await counts().count
      requestCounts.append(
        RequestCountEvidence(label: "disallowed-destination", before: before, after: after))
      #expect(after == before)
    }
    for header in [
      "Authorization", "aUtHoRiZaTiOn", "Cookie", "cOoKiE", "Proxy-Authorization",
      "pRoXy-AuThOrIzAtIoN", "X-API-Key", "x-aPi-kEy",
    ] {
      let before = try await counts().count
      start = Date()
      record(
        await transport.send(callerHeaders: [header: "synthetic-caller"]),
        label: "caller-header-\(header.lowercased())-\(evidence.count)", category: "negative",
        since: start, expected: .policyRejected)
      let after = try await counts().count
      requestCounts.append(
        RequestCountEvidence(label: "caller-header", before: before, after: after))
      #expect(after == before)
    }
    let beforeHostHeader = try await counts().count
    start = Date()
    record(
      await transport.send(callerHeaders: ["Host": "other.invalid"]), label: "caller-host-header",
      category: "negative", since: start, expected: .callerHeadersRejected)
    let afterHostHeader = try await counts().count
    requestCounts.append(
      RequestCountEvidence(
        label: "caller-host-header", before: beforeHostHeader, after: afterHostHeader))
    #expect(afterHostHeader == beforeHostHeader)

    for operation in NativeOperation.FixtureOperation.allCases
    where operation.rawValue.hasPrefix("same") || operation.rawValue.hasPrefix("cross") {
      start = Date()
      let result = await transport.send(.fixture(operation))
      record(
        result, label: operation.rawValue, category: "negative", since: start,
        expected: .redirectRejected)
      #expect(result.receipt.redirectCount == 1)
      let requests = try await counts()
      #expect(requests.filter { $0.operation == operation.rawValue }.count == 1)
      #expect(requests.filter { $0.operation == "target" || $0.port == 5996 }.isEmpty)
    }
    for operation in [NativeOperation.FixtureOperation.unknownStatus, .unknownType] {
      start = Date()
      record(
        await transport.send(.fixture(operation)), label: operation.rawValue, category: "negative",
        since: start, expected: .responseContractMismatch)
    }
    for operation in [NativeOperation.FixtureOperation.secretBody, .echoedHeaders] {
      start = Date()
      record(
        await transport.send(.fixture(operation)), label: operation.rawValue, category: "normal",
        since: start, expected: nil)
    }
    for operation in [NativeOperation.FixtureOperation.oversized, .endless] {
      start = Date()
      let result = await transport.send(.fixture(operation))
      record(
        result, label: operation.rawValue, category: "fault", since: start,
        expected: .responseTooLarge)
      #expect(Date().timeIntervalSince(start) < 2)
      if operation == .endless { #expect(result.receipt.receivedBytes > 4096) }
      if operation == .oversized { #expect(result.receipt.receivedBytes == 0) }
    }
    let shortDeadline = NativeHTTPTransport(
      origin: origin, policy: policy,
      credentials: MemoryOnlySyntheticCredentialStore(credential: credential), timeout: 0.35)
    start = Date()
    record(
      await shortDeadline.send(.fixture(.slow)), label: "trickling-absolute-timeout",
      category: "fault", since: start, expected: .timedOut)
    #expect(Date().timeIntervalSince(start) < 2)
    start = Date()
    record(
      await transport.send(.fixture(.disconnect)), label: "server-disconnect", category: "fault",
      since: start, expected: .disconnected)
    start = Date()
    let task = Task { await transport.send(.fixture(.slow)) }
    for _ in 0..<100 {
      if try await counts().filter({ $0.operation == "slow" }).count >= 2 { break }
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(try await counts().filter({ $0.operation == "slow" }).count == 2)
    task.cancel()
    record(
      await task.value, label: "in-flight-cancel", category: "fault", since: start,
      expected: .cancelled)
    let preCancelled = Task { () -> NativeHTTPResult in
      withUnsafeCurrentTask { $0?.cancel() }
      return await transport.send()
    }
    start = Date()
    record(
      await preCancelled.value, label: "pre-start-cancel", category: "fault", since: start,
      expected: .cancelled)
    let requests = try await counts()
    #expect(requests.filter { $0.operation == "target" || $0.port == 5996 }.isEmpty)
    #expect(requests.allSatisfy { !$0.cookiePresent })
    #expect(requests.filter { $0.operation == "probe" }.count == 1)
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    for category in ["normal", "negative", "fault"] {
      let data = try encoder.encode(evidence.filter { $0.category == category })
      try data.write(to: URL(fileURLWithPath: output).appendingPathComponent("\(category).json"))
    }
    try encoder.encode(requestCounts).write(
      to: URL(fileURLWithPath: output).appendingPathComponent("request-counts.json"))
  }
#endif
