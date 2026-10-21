// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "Inbox",
    platforms: [.macOS(.v15)],
    dependencies: [
        // SwiftMail 1.16.0. Its releases pin swift-nio-imap to a revision, which SwiftPM only accepts under a revision requirement.
        .package(url: "https://github.com/Cocoanetics/SwiftMail", revision: "88c45cbd31b347b373f7c87e197be63eb95efbc2"),
    ],
    targets: [
        .executableTarget(
            name: "Inbox",
            dependencies: [.product(name: "SwiftMail", package: "SwiftMail")]
        ),
    ],
    swiftLanguageModes: [.v5]
)
