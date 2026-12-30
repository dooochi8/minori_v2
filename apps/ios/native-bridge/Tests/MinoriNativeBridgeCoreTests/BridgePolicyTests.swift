import Foundation
import XCTest

@testable import MinoriNativeBridgeCore

final class BridgeDestinationTests: XCTestCase {
  func testAcceptsOnlyAnExactHTTPSOrigin() throws {
    XCTAssertEqual(try BridgeDestination.parse("https://api.example.com", allowLoopbackHTTP: false).host, "api.example.com")
    XCTAssertNil(try BridgeDestination.parse("https://api.example.com:443/", allowLoopbackHTTP: false).port)
    for value in [
      "http://api.example.com", "https://api.example.com:8443", "https://API.example.com", "https://api.example.com/v1",
      "https://api.example.com?x=1", "https://api.example.com#x", "https://user@api.example.com", "ftp://api.example.com",
      "https://", "api.example.com",
    ] {
      XCTAssertThrowsError(try BridgeDestination.parse(value, allowLoopbackHTTP: true), value)
    }
    XCTAssertThrowsError(try BridgeDestination.parse(nil, allowLoopbackHTTP: true)) { error in
      XCTAssertEqual(error as? BridgeDestinationError, .missing)
    }
  }

  func testLoopbackHTTPNeedsTheDebugSwitchAndAPort() throws {
    XCTAssertEqual(try BridgeDestination.parse("http://127.0.0.1:18787", allowLoopbackHTTP: true).port, 18787)
    XCTAssertThrowsError(try BridgeDestination.parse("http://127.0.0.1:18787", allowLoopbackHTTP: false))
    XCTAssertThrowsError(try BridgeDestination.parse("http://127.0.0.1", allowLoopbackHTTP: true))
    XCTAssertThrowsError(try BridgeDestination.parse("http://192.168.0.2:18787", allowLoopbackHTTP: true))
  }

  func testBuildsThePathFromTheTableAndEncodesParameters() throws {
    let destination = try BridgeDestination.parse("https://api.example.com", allowLoopbackHTTP: false)
    let drafts = try XCTUnwrap(BridgeOperation.named("drafts.create"))
    let url = try destination.url(for: drafts, params: ["artifactId": "local-result:a:b"], query: [:])
    XCTAssertEqual(url.absoluteString, "https://api.example.com/api/v1/artifacts/local-result%3Aa%3Ab/drafts")
    for value in ["..", "a/b", "a%2Fb", "", "あ", String(repeating: "a", count: 257)] {
      XCTAssertThrowsError(try destination.url(for: drafts, params: ["artifactId": value], query: [:]), value)
    }
  }
}

final class BridgeRequestBuilderTests: XCTestCase {
  private let builder = BridgeRequestBuilder(destination: try! BridgeDestination.parse("https://api.example.com", allowLoopbackHTTP: false))

  private func build(_ call: BridgeCall, token: String? = "token-value.signature-value") throws -> URLRequest {
    guard let operation = BridgeOperation.named(call.operationID) else { throw BridgeFailure.operationNotAllowed }
    return try builder.build(call, operation: operation, token: token)
  }

  func testRejectsUnknownOperationsHeadersQueriesAndBodies() {
    let cases: [(BridgeCall, BridgeFailure)] = [
      (BridgeCall(operationID: "files.download", params: [:], query: [:], headers: [:], body: nil), .operationNotAllowed),
      (BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: ["authorization": "Bearer x"], body: nil), .headerRejected),
      (BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: ["cookie": "a=b"], body: nil), .headerRejected),
      (BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: ["x-minori-organization-id": "org"], body: nil), .headerRejected),
      (BridgeCall(operationID: "aiRuns.get", params: ["runId": "r"], query: ["include": "all"], headers: [:], body: nil), .parameterRejected),
      (BridgeCall(operationID: "aiRuns.get", params: ["runId": "r", "extra": "x"], query: [:], headers: [:], body: nil), .parameterRejected),
      (BridgeCall(operationID: "aiRuns.get", params: [:], query: [:], headers: [:], body: nil), .parameterRejected),
      (BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: [:], body: "{}"), .bodyRejected),
      (BridgeCall(operationID: "auth.signIn", params: [:], query: [:], headers: [:], body: nil), .bodyRejected),
      (BridgeCall(operationID: "auth.signIn", params: [:], query: [:], headers: [:], body: "[]"), .bodyRejected),
      (BridgeCall(operationID: "auth.signIn", params: [:], query: [:], headers: [:], body: String(repeating: " ", count: 5000) + "{}"), .bodyRejected),
      (BridgeCall(operationID: "aiRuns.create", params: ["organizationId": "org"], query: [:], headers: ["idempotency-key": "a b"], body: "{}"), .headerRejected),
    ]
    for (call, failure) in cases {
      XCTAssertThrowsError(try build(call), call.operationID) { error in
        XCTAssertEqual(error as? BridgeFailure, failure, call.operationID)
      }
    }
  }

  func testAddsTheNativeMarkerAndTheBearerOnlyAfterSignIn() throws {
    let session = try build(BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: [:], body: nil))
    XCTAssertEqual(session.value(forHTTPHeaderField: "Authorization"), "Bearer token-value.signature-value")
    XCTAssertEqual(session.value(forHTTPHeaderField: BridgeContract.clientHeader), BridgeContract.clientID)
    XCTAssertFalse(session.httpShouldHandleCookies)
    XCTAssertNil(session.value(forHTTPHeaderField: "Origin"))

    let signIn = try build(BridgeCall(operationID: "auth.signIn", params: [:], query: [:], headers: [:], body: "{\"email\":\"a@example.test\"}"))
    XCTAssertNil(signIn.value(forHTTPHeaderField: "Authorization"))
    XCTAssertEqual(signIn.value(forHTTPHeaderField: "Content-Type"), "application/json")

    let emptyDraft = try build(BridgeCall(operationID: "drafts.create", params: ["artifactId": "a-1"], query: [:], headers: [:], body: nil))
    XCTAssertNil(emptyDraft.httpBody)
    XCTAssertNil(emptyDraft.value(forHTTPHeaderField: "Content-Type"))

    let anonymous = try build(BridgeCall(operationID: "auth.getSession", params: [:], query: [:], headers: [:], body: nil), token: nil)
    XCTAssertNil(anonymous.value(forHTTPHeaderField: "Authorization"))

    let run = try build(BridgeCall(
      operationID: "aiRuns.create", params: ["organizationId": "org-1"], query: [:],
      headers: ["idempotency-key": "key-1", "x-minori-organization-id": "org-1"], body: "{}"))
    XCTAssertEqual(run.url?.absoluteString, "https://api.example.com/api/v1/organizations/org-1/ai-runs")
    XCTAssertEqual(run.value(forHTTPHeaderField: "Idempotency-Key"), "key-1")

    let edit = try build(BridgeCall(
      operationID: "drafts.update", params: ["draftId": "draft-1"], query: [:],
      headers: ["idempotency-key": "key-2", "x-minori-organization-id": "org-1"], body: "{\"expected_revision\":1,\"text\":\"t\"}"))
    XCTAssertEqual(edit.httpMethod, "PUT")
    XCTAssertEqual(edit.url?.absoluteString, "https://api.example.com/api/v1/drafts/draft-1")
    XCTAssertThrowsError(try build(BridgeCall(
      operationID: "drafts.update", params: ["draftId": "draft-1"], query: [:],
      headers: ["idempotency-key": "key-2", "x-minori-organization-id": "org-1"], body: nil)))

    let restore = try build(BridgeCall(
      operationID: "drafts.restore", params: ["draftId": "draft-1", "version": "2"], query: [:],
      headers: ["idempotency-key": "key-3", "x-minori-organization-id": "org-1"], body: "{\"expected_revision\":3}"))
    XCTAssertEqual(restore.httpMethod, "POST")
    XCTAssertEqual(restore.url?.absoluteString, "https://api.example.com/api/v1/drafts/draft-1/versions/2/restore")
    for version in ["0", "01", "1.5", "abc", "1234567890", "", "\u{0662}"] {
      XCTAssertThrowsError(try build(BridgeCall(
        operationID: "drafts.restore", params: ["draftId": "draft-1", "version": version], query: [:],
        headers: ["idempotency-key": "key-3", "x-minori-organization-id": "org-1"], body: "{\"expected_revision\":3}")), version)
    }
  }
}

final class BridgeResponseProjectorTests: XCTestCase {
  private let issued = "issuedtoken0123456789.c2lnbmF0dXJlLXZhbHVl"
  private let known = "knowntoken0123456789.a25vd24tc2lnbmF0dXJl"

  private func reply(_ status: Int, _ json: String, contentType: String? = "application/json; charset=utf-8", token: String? = nil) -> BridgeHTTPReply {
    BridgeHTTPReply(status: status, contentType: contentType, sessionToken: token, body: Data(json.utf8))
  }

  private func project(_ id: String, _ reply: BridgeHTTPReply) throws -> BridgeProjection {
    try BridgeResponseProjector.project(reply, operation: XCTUnwrap(BridgeOperation.named(id)), knownToken: known)
  }

  func testSignInStoresTheHeaderTokenAndReturnsOnlyTheUser() throws {
    let body = "{\"status\":\"authenticated\",\"user\":{\"id\":\"u1\",\"name\":\"N\",\"email\":\"e@example.test\",\"emailVerified\":true}}"
    let projection = try project("auth.signIn", reply(200, body, token: issued))
    XCTAssertEqual(projection.effect, .store(issued))
    XCTAssertFalse(projection.body.contains("issuedtoken"))
    let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(projection.body.utf8)) as? [String: Any])
    XCTAssertEqual((decoded["user"] as? [String: String])?.keys.sorted(), ["email", "id", "name"])
    XCTAssertThrowsError(try project("auth.signIn", reply(200, body, token: nil)))
    XCTAssertThrowsError(try project("auth.signIn", reply(200, body, token: "short")))
  }

  func testRejectsAnyBodyThatReflectsATokenOrCarriesCredentialKeys() {
    for body in [
      "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"\(issued)\",\"email\":\"e\"}}",
      "{\"status\":\"authenticated\",\"user\":{\"id\":\"u\",\"name\":\"issuedtoken0123456789\",\"email\":\"e\"}}",
    ] {
      XCTAssertThrowsError(try project("auth.signIn", reply(200, body, token: issued)))
    }
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{\"note\":\"\(known)\"}")))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{\"note\":\"knowntoken0123456789\"}")))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{\"items\":[{\"session\":{\"Token\":\"x\"}}]}")))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{\"set-cookie\":\"x\"}")))
  }

  func testRejectsUnlistedStatusesNonJSONAndMalformedErrors() {
    XCTAssertThrowsError(try project("organizations.list", reply(302, "{}")))
    XCTAssertThrowsError(try project("organizations.list", reply(500, "{\"code\":\"X\",\"message\":\"m\"}")))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{}", contentType: "text/html")))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "{}", contentType: nil)))
    XCTAssertThrowsError(try project("organizations.list", reply(200, "not json")))
    XCTAssertThrowsError(try project("organizations.list", reply(403, "{\"code\":1}")))
    XCTAssertThrowsError(try project("aiRuns.create", reply(200, "{}")))
  }

  func testErrorsKeepOnlyPublicFieldsAndSessionEffectsFollowTheServer() throws {
    let error = try project("organizations.list", reply(403, "{\"code\":\"FORBIDDEN\",\"message\":\"m\",\"request_id\":\"r\",\"debug\":\"x\"}"))
    let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(error.body.utf8)) as? [String: String])
    XCTAssertEqual(decoded, ["code": "FORBIDDEN", "message": "m", "request_id": "r"])
    XCTAssertEqual(error.effect, .keep)

    XCTAssertEqual(try project("auth.getSession", reply(200, "{\"status\":\"signed_out\"}")).effect, .clear)
    XCTAssertEqual(try project("auth.getSession", reply(401, "{\"code\":\"SESSION_EXPIRED\",\"message\":\"m\"}")).effect, .clear)
    XCTAssertEqual(try project("auth.getSession", reply(403, "{\"code\":\"CONSENT_REQUIRED\",\"message\":\"m\"}")).effect, .keep)
    XCTAssertEqual(try project("auth.signOut", reply(200, "{\"status\":\"signed_out\"}")).effect, .clear)
    XCTAssertEqual(try project("auth.signOut", reply(503, "{\"code\":\"SIGN_OUT_FAILED\",\"message\":\"m\"}")).effect, .clear)
    XCTAssertEqual(try project("aiRuns.create", reply(202, "{\"run_id\":\"r\",\"parent_run_id\":null}")).status, 202)
    XCTAssertEqual(try project("drafts.create", reply(201, "{\"id\":\"d\"}")).status, 201)
    XCTAssertThrowsError(try project("drafts.create", reply(200, "{\"id\":\"d\"}")))
  }
}

final class KeychainTokenStoreTests: XCTestCase {
  func testWritesADeviceOnlyNonSynchronizableItemAndDeletesEverySyncState() {
    let store = KeychainTokenStore(service: "jp.minori.test")
    let attributes = store.insertionAttributes(data: Data("x".utf8))
    XCTAssertEqual(attributes[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    XCTAssertEqual(attributes[kSecAttrSynchronizable as String] as? Bool, false)
    XCTAssertEqual(store.deletionQuery()[kSecAttrSynchronizable as String] as? String, kSecAttrSynchronizableAny as String)
  }
}
