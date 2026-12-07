// swift-tools-version: 5.9

// Penly — a handwritten note-taking app for iPad.
// Open this folder (Penly.swiftpm) in Xcode or Swift Playgrounds.

import PackageDescription
import AppleProductTypes

let package = Package(
    name: "Penly",
    platforms: [
        .iOS("17.0")
    ],
    products: [
        .iOSApplication(
            name: "Penly",
            targets: ["AppModule"],
            bundleIdentifier: "com.penly.notes",
            teamIdentifier: "",
            displayVersion: "1.0",
            bundleVersion: "1",
            appIcon: .placeholder(icon: .pencil),
            accentColor: .presetColor(.blue),
            supportedDeviceFamilies: [
                .pad
            ],
            supportedInterfaceOrientations: [
                .portrait,
                .landscapeRight,
                .landscapeLeft,
                .portraitUpsideDown(.when(deviceFamilies: [.pad]))
            ]
        )
    ],
    targets: [
        .executableTarget(
            name: "AppModule",
            path: "."
        )
    ]
)
