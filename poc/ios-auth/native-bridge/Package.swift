// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "NativeBridgeSecurity",
  platforms: [
    .iOS(.v16),
    .macOS(.v13),
  ],
  products: [
    .library(name: "NativeBridgeSecurity", targets: ["NativeBridgeSecurity"])
  ],
  targets: [
    .target(name: "NativeBridgeSecurity"),
    .testTarget(
      name: "NativeBridgeSecurityTests",
      dependencies: ["NativeBridgeSecurity"]
    ),
  ]
)
