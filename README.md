# Aorus Laptop Fan Control (ALFC)

[![CI](https://github.com/ThatMarko/alfc/actions/workflows/ci.yml/badge.svg)](https://github.com/ThatMarko/alfc/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/ThatMarko/alfc/blob/master/LICENSE)

ALFC controls the fans of compatible Gigabyte Aorus/Aero laptops on Linux and
Windows. A small background service talks to the laptop firmware, runs your fan
curves, and serves a local web dashboard. Optional desktop integrations add a
KDE Plasma 6 widget and an Omarchy status-bar module.

This fork builds on
[Andreas Opferkuch's original project](https://github.com/s-h-a-d-o-w/alfc).
The current implementation is merged into the default branch, `master`. Package
metadata names `2.0.0-alpha.8`, the next prerelease; the latest published
release is still the
[v2.0.0-alpha.7 prerelease](https://github.com/ThatMarko/alfc/releases/tag/v2.0.0-alpha.7),
which predates that merge. Current release status and artifact-version caveats
are tracked in [CHANGELOG.md](CHANGELOG.md). There is no stable release yet, and
no laptop model is certified.

![Web UI with simulated telemetry](assets/screenshot.png)

The screenshot uses simulated readings; it is not a hardware validation result.

## Contents

- [How it works](#how-it-works)
- [Hardware and platform support](#hardware-and-platform-support)
- [Choose how you use ALFC](#choose-how-you-use-alfc)
- [Get started](#get-started)
- [Safety notes](#safety-notes)
- [Development](#development)
- [Documentation](#documentation)

## How it works

```mermaid
flowchart LR
  ui["Web UI, Plasma widget<br/>or Omarchy module<br/>(your user account)"] -- "local WebSocket<br/>port 5522" --> svc["ALFC service<br/>(root / Administrator)"]
  svc --> fw["Laptop firmware<br/>fans, sensors, GPU boost"]
  svc --> cfg[("alfc.config.json")]
```

- The **service** is the only part with hardware access. It checks every
  request, applies changes one at a time, saves your settings, and hands fan
  control back to the BIOS when it stops.
- The **clients** only display what the service reports and send requests to
  it. Several can be open at once; they all show the same state.
- Everything stays on your computer. The service listens on loopback
  addresses only (`127.0.0.1` and `::1`) and has no login, so it must not be
  exposed to a network.

Terms used in these guides: the **service** (also called the **backend**) is the
privileged process; the **web UI** is the browser dashboard; the **Plasma
widget** (or **plasmoid**) and **Omarchy module** are optional clients. A **fan
curve** (or **fan table**) is the threshold list; **target** is what the
controller aims for, and **applied speed** is the last firmware-acknowledged
fan percentage—not measured RPM. See [GLOSSARY.md](GLOSSARY.md) for all terms.

[ARCHITECTURE.md](ARCHITECTURE.md) explains the design in detail.

## Hardware and platform support

The backend detects fan control, GPU boost, and CPU power tuning separately.
The web UI and widget use those runtime capabilities; a supported fan controller
does not establish CPU-tuning or GPU-boost support.

- **Linux:** fan control, sensors, and GPU boost use `/proc/acpi/call` through
  the `acpi_call` kernel module and compatible firmware methods. CPU power
  limits use an enabled Intel RAPL package-zero zone, when detected.
- **Windows:** fan control, sensors, and GPU boost use ABI 2 `WmiDll.dll` with a
  compatible vendor WMI provider and an elevated service. CPU power limits are
  an optional experimental CPUOC adapter excluded from standard archives; see
  [PORTING_REVIEW.md](PORTING_REVIEW.md).

[HARDWARE.md](HARDWARE.md) contains the full function matrix, historical
community reports, and report-collection guidance. These community reports are
not certification of current native bindings. No laptop model is certified;
report the exact model, firmware, OS, driver, and ALFC revision through the
[hardware report template](https://github.com/ThatMarko/alfc/issues/new?template=hardware_report.yml&title=%5BHardware+report%5D+)
or [the issue tracker](https://github.com/ThatMarko/alfc/issues).

## Choose how you use ALFC

Every setup needs the service. The interfaces are optional and can be combined.

| Interface           | Use it when                                                                  | Can change settings?      | Guide                                    |
| ------------------- | ---------------------------------------------------------------------------- | ------------------------- | ---------------------------------------- |
| Web UI              | Always available, on any desktop, including Windows                          | Yes, plus raw diagnostics | [OPERATIONS.md](OPERATIONS.md)           |
| KDE Plasma 6 widget | You use KDE Plasma 6 on Linux and want controls in the panel or tray         | Yes                       | [plasmoid/README.md](plasmoid/README.md) |
| Omarchy bar module  | You use Omarchy 4.0.4–4.6.0 (Hyprland/Quickshell) and want status in the bar | No, opens the web UI      | [OMARCHY.md](OMARCHY.md)                 |

## Get started

1. **Read the safety notes below.**
2. **Install the service** for your system:
   - **Linux:** [LINUX.md](LINUX.md) covers the `acpi_call` kernel module,
     installation under `/opt/alfc`, a temporary foreground run, and removal.
     An Arch package template exists but is not published; see
     [aur/README.md](aur/README.md).
   - **Windows:** [WINDOWS.md](WINDOWS.md) covers the vendor WMI requirement,
     `install.bat`, a temporary run with `run.bat`, upgrades, and removal.
3. **Verify the download and inspect the archive** before running it with
   elevation: see [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md).
4. **Open `http://localhost:5522`** after the service log reports
   `Start finished`.
5. **Optionally add a desktop integration** as your normal user (not with
   `sudo`): the [Plasma widget](plasmoid/README.md) or the
   [Omarchy module](OMARCHY.md).

[OPERATIONS.md](OPERATIONS.md) explains healthy startup, how to read the
dashboard, configuration, and troubleshooting. [CONFIGURATION.md](CONFIGURATION.md)
is the full settings reference, and [ERRORS_AND_LOGS.md](ERRORS_AND_LOGS.md)
maps error codes and log prefixes to actions.

## Safety notes

- **Use one fan controller.** Do not run ALFC alongside other tools that write
  the same fan or power controls.
- **Review the configuration first.** Startup applies the saved fan mode, GPU
  boost setting and CPU power limits automatically. The shipped 37 W / 106 W
  limits are historical defaults, not recommendations for every CPU, and the
  accepted 15–115 W (PL1) / 15–150 W (PL2) range is conservative input
  validation, not a hardware safety rating.
- **Saved, commanded and measured are different.** A confirmed change means
  ALFC validated it, sent any immediate hardware call (fan curves and an
  inactive fixed percentage wait until their mode uses them), and saved it in
  production. Fan speeds shown are the commanded target and the last command
  the firmware accepted, not measured RPM.
- **Stopping hands control back to the BIOS, with limits.** ALFC attempts the
  handoff within a bounded time. A hung firmware call or a forced kill can
  prevent it; check the log if fans behave unexpectedly after stopping.
- **Local only.** The WebSocket API has no authentication. Remote access and
  reverse proxies are unsupported.
- **Update check.** Once a validated backend snapshot loads the dashboard, the
  web UI asks GitHub for a newer release and repeats 12 hours after each check
  settles. Hardware control never needs Internet access.

## Development

Source development uses Bun 1.4.5 and Node.js 24.22.0 LTS (Node 24.11 or newer
within major 24 is the minimum). Bun runs the backend and manages
dependencies; Node runs Vite, Vitest and the other development tools. Release
executables embed Bun, so users install neither.

```bash
bun install --frozen-lockfile
bun run all-checks
```

Run the web UI as a normal user and the backend elevated, in two terminals:
`bun run --cwd frontend start` serves the UI on port 3000, and
`sudo bun run --cwd server start` runs the Linux backend on port 5522 (on
Windows, use an administrator terminal without `sudo`). Development runs load
the repository's `alfc.config.json` but never save to it.

[CONTRIBUTING.md](CONTRIBUTING.md) is the canonical toolchain and command
reference. [TESTING.md](TESTING.md) explains each test tier and what it does and
does not prove. The [tooling reference](https://github.com/ThatMarko/alfc/blob/master/tools/README.md)
documents contributor-only scripts in `tools/`.

## Documentation

All relative links below are included in release archives; source-only paths use
absolute GitHub URLs. Run `bun run check:docs` after editing Markdown.

**Using ALFC**

| Document                                             | Purpose                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [CONFIGURATION.md](CONFIGURATION.md)                 | Config paths, field bounds, validation/reset rules, atomic saves, backup and restore |
| [HARDWARE.md](HARDWARE.md)                           | Function support matrix, community history, and how to collect a hardware report     |
| [OPERATIONS.md](OPERATIONS.md)                       | Healthy startup, dashboard states, diagnostics, logs, troubleshooting                |
| [ERRORS_AND_LOGS.md](ERRORS_AND_LOGS.md)             | Wire error codes, client states, log prefixes, and recovery steps                    |
| [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md)       | Checksums, archive inspection, settings backup, upgrade and rollback                 |
| [LINUX.md](LINUX.md)                                 | Linux requirements, installation, upgrades, removal, troubleshooting                 |
| [WINDOWS.md](WINDOWS.md)                             | Windows requirements, installation, upgrades, removal, troubleshooting               |
| [plasmoid/README.md](plasmoid/README.md)             | KDE Plasma 6 widget installation, settings, and behavior                             |
| [plasmoid/DEPENDENCIES.md](plasmoid/DEPENDENCIES.md) | Qt/KDE packages for the widget and its tests                                         |
| [OMARCHY.md](OMARCHY.md)                             | Omarchy bar module setup, status meanings, and troubleshooting                       |
| [aur/README.md](aur/README.md)                       | Unpublished Arch package template and its maintenance                                |
| [SECURITY.md](SECURITY.md)                           | Vulnerability reporting, trust boundaries, and version policy                        |

**Understanding and changing ALFC**

| Document                                                                                     | Purpose                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](ARCHITECTURE.md)                                                           | Components, request flow, startup/shutdown, data model, trust boundary                                                                                                                                                                                                                                                          |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                                           | Toolchain, repository orientation, checks, conventions, pull requests                                                                                                                                                                                                                                                           |
| [TESTING.md](TESTING.md)                                                                     | Test tiers, commands, placement, hardware-free rules, and limits                                                                                                                                                                                                                                                                |
| [GLOSSARY.md](GLOSSARY.md)                                                                   | Shared terminology and writing conventions                                                                                                                                                                                                                                                                                      |
| [common/PROTOCOL.md](common/PROTOCOL.md)                                                     | Normative WebSocket messages, state schema, validation, timeouts, errors                                                                                                                                                                                                                                                        |
| [common/COMPATIBILITY.md](common/COMPATIBILITY.md)                                           | Client, protocol, platform, and optional-field compatibility                                                                                                                                                                                                                                                                    |
| [RELEASING.md](RELEASING.md)                                                                 | Build targets, release artifacts, checklists, and release gates                                                                                                                                                                                                                                                                 |
| [CHANGELOG.md](CHANGELOG.md)                                                                 | Version status, unreleased mainline summary, and release history                                                                                                                                                                                                                                                                |
| [ROADMAP.md](ROADMAP.md)                                                                     | Implemented scope and proposed work                                                                                                                                                                                                                                                                                             |
| [MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md)                                               | Historical mainline review findings and checks                                                                                                                                                                                                                                                                                  |
| [PORTING_REVIEW.md](PORTING_REVIEW.md)                                                       | Historical audit evidence, references, and physical release gates                                                                                                                                                                                                                                                               |
| [AGENTS.md](AGENTS.md)                                                                       | Contributor contracts; nested source-only notes: [server/AGENTS.md](https://github.com/ThatMarko/alfc/blob/master/server/AGENTS.md), [server/native/AGENTS.md](https://github.com/ThatMarko/alfc/blob/master/server/native/AGENTS.md), [bootstrap/AGENTS.md](https://github.com/ThatMarko/alfc/blob/master/bootstrap/AGENTS.md) |
| [integration/README.md](https://github.com/ThatMarko/alfc/blob/master/integration/README.md) | Cross-client web/Qt protocol test setup and isolation (source tree)                                                                                                                                                                                                                                                             |
| [tools/README.md](https://github.com/ThatMarko/alfc/blob/master/tools/README.md)             | Repository tooling reference (source tree)                                                                                                                                                                                                                                                                                      |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)                                                     | Community standards and contact                                                                                                                                                                                                                                                                                                 |
