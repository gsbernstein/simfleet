# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Apps inside a monorepo. Put `.sim-fleet/project.json` in the app's directory (for example
  `apps/mobile`) and lanes and native builds run Expo from that directory of each worktree. Lanes are
  still started with the worktree root.
- A worktree can run on several devices at once. Starting another debug lane from a worktree that
  already has one (say an Android emulator next to an iPhone) reuses that worktree's Metro and port
  instead of failing. Stopping a lane leaves Metro running while another lane still uses it.
- `"simslimMode": "auto"` boots iOS simulators with `simslim auto`, so a disabled service such as
  HealthKit starts when an app asks for it instead of failing (needs SimSlim 0.17+ and iOS 18.5+).
  `simslimIdle` sets how long an unused service stays up (needs SimSlim 0.18+).

### Fixed

- Lanes and bundles load the environment's `envFile`. It was documented but never read, and Expo's own
  dotenv loading is disabled for lanes, so apps got none of its values. Variables already set in the
  shell still win.

### Changed

- `lane start` claims the device for the agent session that sent it, so the lane stays attributed to
  that session after its touch expires, even when the worktree is outside the session's directory.
  Matching sessions by worktree now applies only to devices nobody has claimed or touched, so agents
  launched from one checkout no longer all show up on a lane started there.

### Fixed

- Android live video supports scrcpy 4.x session metadata and frame flags while retaining
  compatibility with the earlier stream format.

## [0.1.1] - 2026-09-29

### Fixed

- "Open" on an iOS simulator works with Xcode 27, where Device Hub replaced Simulator.app. On macOS 27
  simfleet opens the device in Device Hub (`devices://device/open?id=<udid>`); older systems keep
  using Simulator.app, and each falls back to the other when it's missing. The dashboard names
  whichever app it will open.

## [0.1.0] - 2026-09-28

### Added

- Fleet server and CLI (`simfleet serve`, `simfleet …`) with a local HTTP/WebSocket API.
- Browser dashboard (React, shadcn) with a live device wall, focus view, inspector, agents and host
  views, light/dark themes, and full keyboard and screen-reader support.
- iOS simulators slimmed with SimSlim and streamed over MJPEG through Baguette.
- Android emulators booted and slimmed with avdslim (2 GB guest RAM by default), streamed as live H.264
  through scrcpy's device server with direct touch, scroll, key, and text input; screenshot polling
  fallback.
- Auto-slim for devices booted outside the fleet, with explicit stock opt-outs.
- Lanes: one worktree, one device, one leased Metro port per environment range; Android lanes via
  `adb reverse`.
- Native build cache with fingerprinting and single-flight builds, exposed as an Expo
  `buildCacheProvider` (`simfleet/build-cache`).
- Agent attribution for Claude Code and Codex sessions, device claims, and a macOS menu-bar icon.
- `simfleet init`, `simfleet skill install`, and a bundled agent skill.
- Documentation site at https://entropyconquers.github.io/simfleet, deployed from `docs/`.

[Unreleased]: https://github.com/entropyconquers/simfleet/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/entropyconquers/simfleet/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/entropyconquers/simfleet/releases/tag/v0.1.0
