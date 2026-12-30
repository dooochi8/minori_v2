// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "MinoriNativeBridge",
  platforms: [
    .iOS(.v15),
    .macOS(.v12),
  ],
  products: [
    .library(name: "MinoriNativeBridgeCore", targets: ["MinoriNativeBridgeCore"])
  ],
  targets: [
    .target(name: "MinoriNativeBridgeCore"),
    .testTarget(name: "MinoriNativeBridgeCoreTests", dependencies: ["MinoriNativeBridgeCore"]),
  ]
)
