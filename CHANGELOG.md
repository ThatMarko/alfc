# Changelog and version status

This file records repository version status and notable release history. GitHub
Releases is the canonical publication channel for artifacts, release notes, and
checksums; this summary avoids splitting date-stamped status across guides.

## Contents

- [Current status](#current-status)
- [Unreleased mainline changes](#unreleased-mainline-changes)
- [Published releases](#published-releases)
- [Versioning and compatibility](#versioning-and-compatibility)

## Current status

Checked on 2026-12-16:

- **Repository metadata:** `package.json`, `frontend/package.json`, and
  `server/package.json` declare `2.0.0-alpha.8` on the default branch,
  `master`. This is the next prerelease being prepared, not a stable release.
- **Latest published release:** `v2.0.0-alpha.7`, published as a prerelease on
  2026-10-13, before PR #1 merged. Its artifacts self-report version `2.0.0`.
  See [the v2.0.0-alpha.7 release](https://github.com/ThatMarko/alfc/releases/tag/v2.0.0-alpha.7).
- **Stable release:** none.
- **Hardware certification:** no laptop model is certified; see
  [HARDWARE.md](HARDWARE.md) and [PORTING_REVIEW.md](PORTING_REVIEW.md).
- **Arch package:** the `alfc-bin` AUR recipe is an unpublished development
  template; see [aur/README.md](aur/README.md).

Report mainline issues with a commit hash and released issues with their exact
tag. Alpha artifacts can include different native helpers and do not establish
current behavior. See [SECURITY.md](SECURITY.md) and [ROADMAP.md](ROADMAP.md).

## Unreleased mainline changes

The merged mainline after `v2.0.0-alpha.7` contains:

- **Native and fan-control overhaul:** Windows WMI through ABI 2 C++/COM FFI on
  a dedicated worker, a separate optional CPU queue, Linux ACPI/RAPL
  validation and rollback handling, paired ordered fan writes with threshold
  curves and ramping, fail-hot sensor behavior, the 95 °C full-speed latch,
  and bounded BIOS restoration. Experimental Windows CPUOC/SDK components are
  excluded from standard archives.
- **Protocol and persistence:** protocol 1.1 request correlation with legacy
  request acceptance, strict validation and bounded queues, loopback listeners
  with Origin/Host checks, serialized atomic config saves, and runtime-only
  capability/restart fields.
- **Clients:** React web UI and KDE Plasma 6 widget with authoritative
  snapshots, per-field drafts, reconnect without write replay, stale/sensor/
  unconfirmed handling, and raw diagnostics limited to the web UI; optional
  read-only Omarchy 4.0.4–4.6.0 status/launcher module.
- **Packaging and verification:** Linux/Windows service integration, AUR
  package template, deterministic release assembly, Chromium/Playwright and
  cross-client protocol suites, Qt-only and required matching distro
  component tiers, and Windows MSVC/COM CI.
- **Maintenance and documentation:** peer-review, audit, and whole-repository
  reading passes recorded in [MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md) and
  [PORTING_REVIEW.md](PORTING_REVIEW.md); consolidated configuration, error,
  release-verification, hardware, testing, and glossary references.

These entries describe unreleased mainline work and do not imply a release tag,
a stable support promise, or physical hardware validation.

## Published releases

| Version            | Date              | Status                       | Notes                                                                                                      |
| ------------------ | ----------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `v2.0.0-alpha.7`   | 2026-10-13        | Prerelease, latest published | Built before the PR #1 merge; artifacts report version `2.0.0`; alpha helpers differ from current mainline |
| Older alpha drafts | Before 2026-10-13 | Draft records only           | Not current releases; consult GitHub Releases for any retained records                                     |

New release tags and draft release creation are maintained through
[RELEASING.md](RELEASING.md). Download and checksum verification steps are in
[VERIFYING_RELEASES.md](VERIFYING_RELEASES.md).

## Versioning and compatibility

- **Repository versions:** the root, frontend, and server manifests stay
  synchronized for a release (see `bootstrap/version-sync.test.ts`). Release tags
  use the `v<version>` form; hyphenated prerelease versions are draft/prerelease
  artifacts and require the release workflow's authorization steps. Stable
  publication is a separate deliberate action, never automated by a routine
  maintenance change.
- **Protocol compatibility:** the current server emits protocol `1.1`. Current
  web UI and Plasma/Omarchy clients require `1.1` or a later major-1 minor and
  reject protocol 1.0; the server still accepts legacy requests without
  `requestId`. See [common/COMPATIBILITY.md](common/COMPATIBILITY.md) and
  [common/PROTOCOL.md](common/PROTOCOL.md).
- **Configuration compatibility:** invalid persisted field groups reset to
  current defaults while valid groups are preserved; PL1/PL2 reset together.
  See [CONFIGURATION.md](CONFIGURATION.md#loading-and-validation-rules).
- **Widget packaging:** KPackage compares numeric `KPlugin.Version` and ignores
  prerelease suffixes; use uninstall/reinstall for numeric-equal version moves.
  See [plasmoid/README.md](plasmoid/README.md#installation-and-removal).
