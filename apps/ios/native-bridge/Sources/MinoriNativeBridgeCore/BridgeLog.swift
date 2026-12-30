import Foundation
import os

/// Metadata-only log: the operation id and a fixed outcome word. URLs, headers,
/// bodies, tokens and Foundation error text are never passed in.
public enum BridgeLog {
  private static let logger = Logger(subsystem: Bundle.main.bundleIdentifier ?? "jp.minori.app", category: "native-bridge")

  public static func record(operation: String, outcome: String, status: Int?) {
    let known = BridgeOperation.named(operation)?.id ?? "unknown"
    if let status {
      logger.info("bridge \(known, privacy: .public) \(outcome, privacy: .public) \(status, privacy: .public)")
    } else {
      logger.info("bridge \(known, privacy: .public) \(outcome, privacy: .public)")
    }
  }
}
