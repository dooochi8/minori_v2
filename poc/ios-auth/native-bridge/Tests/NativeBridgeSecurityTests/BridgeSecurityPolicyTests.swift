import Foundation
import Testing

@testable import NativeBridgeSecurity

private let syntheticToken = "synthetic-long-lived-token-never-use-a-real-secret"

@Test func acceptsOnlyExactHTTPSDestination() throws {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"])

  try policy.validateDestination(#require(URL(string: "https://api.example.test/v1/runs")))
  try policy.validateDestination(#require(URL(string: "https://api.example.test:443/v1/runs")))

  for value in [
    "http://api.example.test/v1/runs",
    "https://evil.api.example.test/v1/runs",
    "https://api.example.test.evil.invalid/v1/runs",
    "https://user:password@api.example.test/v1/runs",
    "https://api.example.test:8443/v1/runs",
    "https://api.example.test/v1/runs#secret",
  ] {
    #expect(throws: BridgePolicyError.destinationNotAllowed) {
      try policy.validateDestination(#require(URL(string: value)))
    }
  }
}

@Test func injectsNativeTokenAndRejectsCallerCredentials() throws {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"])
  let url = try #require(URL(string: "https://api.example.test/v1/runs"))

  let prepared = try policy.authorize(
    BridgeRequest(method: "post", url: url, headers: ["Content-Type": "application/json"]),
    token: syntheticToken
  )
  #expect(prepared.method == "POST")
  #expect(prepared.headers["Authorization"] == "Bearer \(syntheticToken)")

  for name in ["Authorization", "authorization", "Cookie", "Proxy-Authorization", "X-API-Key"] {
    #expect(throws: BridgePolicyError.callerSuppliedCredentialHeader(name.lowercased())) {
      try policy.authorize(
        BridgeRequest(method: "GET", url: url, headers: [name: "attacker-controlled"]),
        token: syntheticToken
      )
    }
  }

  for invalidToken in ["", "valid-looking\r\nX-Injected: true"] {
    #expect(throws: BridgePolicyError.invalidNativeCredential) {
      try policy.authorize(BridgeRequest(method: "GET", url: url), token: invalidToken)
    }
  }
}

@Test func rejectsUnsafeMethodsAndAllRedirects() throws {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"])
  let allowed = try #require(URL(string: "https://api.example.test/v1/runs"))
  let redirected = try #require(URL(string: "https://api.example.test/v1/other"))

  #expect(throws: BridgePolicyError.methodNotAllowed) {
    try policy.authorize(BridgeRequest(method: "TRACE", url: allowed), token: syntheticToken)
  }
  #expect(!policy.permitsRedirect(from: allowed, to: redirected))
}

@Test func responseNeverExposesCredentialOrRedirectHeaders() throws {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"])
  let exposed = try policy.exposeStatusOnly(
    NativeTransportResponse(
      statusCode: 200,
      headers: [
        "Content-Type": "application/json",
        "Set-Auth-Token": syntheticToken,
        "Set-Cookie": "session=\(syntheticToken)",
        "Location": "https://example.test/?token=\(syntheticToken)",
        "X-Request-ID": "request-123",
      ],
      body: Data("{\"ok\":true}".utf8)
    ),
    allowedStatusCodes: [200]
  )

  #expect(
    exposed.headers == [
      "content-type": "application/json",
      "x-request-id": "request-123",
    ])
  #expect(!String(describing: exposed).contains(syntheticToken))
}

@Test func limitsBufferedResponses() {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"], maximumResponseBytes: 4)
  #expect(throws: BridgePolicyError.responseTooLarge) {
    try policy.exposeStatusOnly(
      NativeTransportResponse(statusCode: 200, headers: [:], body: Data(repeating: 0, count: 5)),
      allowedStatusCodes: [200]
    )
  }
}

@Test func responseBodiesNeverCrossTheBridge() throws {
  let policy = BridgeSecurityPolicy(allowedHosts: ["api.example.test"])
  let bodies = [
    #"{"token":"synthetic-long-lived-token-never-use-a-real-secret"}"#,
    #"{"session":{"token":"synthetic-long-lived-token-never-use-a-real-secret"}}"#,
    #"{"sessions":[{"token":"synthetic-long-lived-token-never-use-a-real-secret"}]}"#,
    #"{"unexpected":{"shape":true}}"#,
    "synthetic-long-lived-token-never-use-a-real-secret",
  ]

  for body in bodies {
    let exposed = try policy.exposeStatusOnly(
      NativeTransportResponse(statusCode: 200, headers: [:], body: Data(body.utf8)),
      allowedStatusCodes: [200]
    )
    #expect(Mirror(reflecting: exposed).children.compactMap(\.label) == ["statusCode", "headers"])
    #expect(!String(describing: exposed).contains(syntheticToken))
    #expect(!String(describing: exposed).contains("unexpected"))
  }

  #expect(throws: BridgePolicyError.responseContractMismatch) {
    try policy.exposeStatusOnly(
      NativeTransportResponse(
        statusCode: 400,
        headers: [:],
        body: Data(
          #"{"error":{"token":"synthetic-long-lived-token-never-use-a-real-secret"}}"#.utf8)
      ),
      allowedStatusCodes: [200]
    )
  }
}

@Test func logMetadataOmitsQueryHeadersBodyAndToken() throws {
  let url = try #require(URL(string: "https://api.example.test/v1/runs?token=\(syntheticToken)"))
  let line = BridgeLog.metadata(method: "post", url: url, statusCode: 202)

  #expect(line == "native_http method=POST host=api.example.test status=202")
  #expect(!line.contains(syntheticToken))
  #expect(!line.contains("?"))
}
