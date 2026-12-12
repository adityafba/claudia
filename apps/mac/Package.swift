// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "Claudia",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "Claudia", targets: ["Claudia"])],
    targets: [
        .target(name: "ClaudiaKit", path: "Sources/Claudia/Support"),
        .executableTarget(name: "Claudia", dependencies: ["ClaudiaKit"],
                          path: "Sources/Claudia", exclude: ["Support"]),
        .testTarget(name: "ClaudiaKitTests", dependencies: ["ClaudiaKit"]),
    ],
    swiftLanguageVersions: [.v5]
)
