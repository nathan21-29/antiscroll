// swift-tools-version: 5.7
import PackageDescription

let package = Package(
    name: "AntiScrollCore",
    products: [
        .library(name: "AntiScrollCore", targets: ["AntiScrollCore"])
    ],
    targets: [
        .target(name: "AntiScrollCore", path: "AntiScrollCore"),
        .testTarget(
            name: "AntiScrollCoreTests",
            dependencies: ["AntiScrollCore"],
            path: "AntiScrollCoreTests"
        )
    ]
)
