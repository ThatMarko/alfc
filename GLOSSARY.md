# Glossary

This glossary defines the terms used across ALFC's user, protocol, and
contributor guides. When a word has a specific technical meaning here, prefer
that meaning over informal usage.

## Contents

- [Components and clients](#components-and-clients)
- [Settings and hardware terms](#settings-and-hardware-terms)
- [Protocol and runtime terms](#protocol-and-runtime-terms)
- [Packaging and documentation terms](#packaging-and-documentation-terms)
- [Writing conventions](#writing-conventions)

## Components and clients

- **ALFC** — Aorus Laptop Fan Control, the combined backend and optional client
  project in this repository.
- **Backend / service** — The single privileged Bun process that accesses
  laptop firmware, owns authoritative settings, runs fan control, persists the
  config, and serves the web UI and WebSocket endpoint. "Service" usually refers
  to its installed systemd/OpenRC/WinSW form; "backend" is the process and
  protocol role. See [ARCHITECTURE.md](ARCHITECTURE.md).
- **Web UI** — The React dashboard served by the backend at
  `http://localhost:5522` in packaged production, or by Vite on port 3000 in
  development.
- **Plasma widget / plasmoid** — The KDE Plasma 6 QML client that provides the
  primary managed controls in panel, tray, and desktop contexts. See
  [plasmoid/README.md](plasmoid/README.md).
- **Omarchy module** — The optional read-only Quickshell bar module for Omarchy
  4.0.4–4.6.0 that displays status and opens the web UI for changes. See
  [OMARCHY.md](OMARCHY.md).
- **Client** — One of the web UI, Plasma widget, or Omarchy module (or a custom
  local WebSocket client) connected to the backend. Current clients require
  protocol 1.1 within major 1; see
  [common/COMPATIBILITY.md](common/COMPATIBILITY.md).

## Settings and hardware terms

- **Configuration / settings** — The seven persisted fields in
  `alfc.config.json`: `cpuFanTable`, `gpuFanTable`, `doFixedSpeed`,
  `fixedPercentage`, `gpuBoost`, `pl1`, and `pl2`. See
  [CONFIGURATION.md](CONFIGURATION.md).
- **Automatic mode** — Fan control driven by the CPU and GPU threshold curves;
  the higher target commands both fans.
- **Fixed mode** — Fan control driven by the stored `fixedPercentage` preset.
  Saving a percentage while automatic mode is active does not switch modes.
- **Fan table / fan curve** — A validated threshold-step list of
  `[temperature °C, fan %]` pairs. Each point applies from its temperature up to
  the next; curves are not interpolated.
- **PL1 / PL2** — Long-term and short-term CPU power limits in watts. Accepted
  policy ranges are PL1 15–115 W and PL2 15–150 W with `pl1 <= pl2`; these are
  validation bounds, not hardware safety ratings.
- **GPU boost** — The vendor ACPI/WMI boost setting applied at startup when the
  laptop reports that capability.
- **BIOS handoff / restore** — The bounded shutdown attempt that disables fixed
  fan mode and enables automatic mode so firmware regains control. Both
  commands are attempted even if one fails; a hung call can prevent handoff.
- **ACPI** — Linux firmware interface accessed through `/proc/acpi/call` and the
  `acpi_call` kernel module for fans, sensors, and GPU boost.
- **RAPL** — Linux Intel powercap sysfs interface used for CPU power limits
  when an enabled package-zero zone is available. ALFC never enables a disabled
  zone.
- **WMI** — Windows vendor management interface used through `WmiDll.dll` in a
  dedicated worker for fans, sensors, and GPU boost.
- **CPUOC / XTU** — Experimental Windows CPU-tuning adapter and legacy Intel SDK
  boundary. Standard archives omit it; it is not a verified deployment. See
  [PORTING_REVIEW.md](PORTING_REVIEW.md).

## Protocol and runtime terms

- **State snapshot** — A complete `state` message containing the seven settings
  plus runtime capability fields (`isFanControlAvailable`,
  `isCpuTuningAvailable`, `isGpuBoostAvailable`, `restartRequired`) and
  `protocolVersion`. Runtime fields are never loaded from config. See
  [common/PROTOCOL.md](common/PROTOCOL.md#state-snapshot-schema).
- **Request ID (`requestId`)** — A client-generated string echoed in the
  correlated `success`/`error` reply. Current clients match only their own ID;
  the server still accepts legacy requests without one.
- **Telemetry (`fancontrolactivity`)** — Subscribed periodic updates containing
  `appliedSpeed`, `avgCPUTemp`, `avgGPUTemp`, `target`, and optional
  `sensorFailure`. It is not RPM or a measured physical fan speed.
- **`appliedSpeed`** — The last paired fan percentage whose writes completed
  successfully at the native interface, or `null` when unconfirmed. `0%` is a
  valid reported command; `null` is not zero.
- **Target** — The percentage the fan controller is aiming for, which may differ
  from the last confirmed applied output while ramping or during failure.
- **Stale** — Telemetry considered too old to trust (ten seconds without a
  valid update while monitoring is expected, including a missing first packet).
- **Sensor failure** — A failed temperature collection; `sensorFailure: true`
  means displayed temperatures are last-known averages, not current readings.
  Automatic mode and fixed 0% fail hot; a 95 °C latch commands full speed.
- **Unconfirmed** — A fan write whose completion was not acknowledged
  (`appliedSpeed: null`), including timeouts and disconnects. Never treat it as
  proof of rollback or replay it after reconnecting.
- **Capability flag** — A runtime boolean reporting whether fan control, CPU
  tuning, or GPU boost initialized. Explicit `false` disables that feature's
  controls; missing flags have legacy client semantics.
- **`restartRequired`** — A runtime-only warning that a native channel failed
  permanently and the service must restart to retry it. Unaffected features
  remain usable.
- **Fail hot** — A safety behavior that commands a high fan target when sensors
  fail (automatic mode: highest configured target; fixed 0%: at least 80%) or
  when a critical temperature of 95 °C latches full speed in either mode.
- **Loopback** — The local-only network interfaces `127.0.0.1` (IPv4) and `::1`
  (IPv6). ALFC listens only on loopback port 5522 and has no authentication;
  exposing it to a network is unsupported. See
  [SECURITY.md](SECURITY.md).

## Packaging and documentation terms

- **Compiled executable** — The packaged Bun standalone binary (`alfc` or
  `alfc.exe`) that needs no separate Bun or Node installation.
- **Source production** — Uncompiled source run with `NODE_ENV=production`;
  serves built frontend assets and saves config in the repository root.
- **Development** — Uncompiled source run without production mode
  (`bun run --cwd server start`); validation runs in memory but persistence is
  skipped.
- **`ALFC_CONFIG_PATH`** — Environment override selecting the config path for
  any deployment; used by the Arch package template for `/etc/alfc`.
- **Staged release documentation** — Markdown copied into release archives and
  package documentation. Root, `common/`, and `plasmoid/` Markdown are copied
  in full; from `aur/` only `README.md` is copied. Links to source code use
  absolute GitHub URLs or code spans; local links are checked by
  `bun run check:docs`.
- **AUR package template (`alfc-bin`)** — The unpublished Arch package recipe
  under `aur/`; it is not an installed or published package. See
  [aur/README.md](aur/README.md).
- **Archive checksum (`SHA256SUMS`)** — Integrity digest list published with
  releases; comparison detects corruption or modification, but is not a
  detached signature. See [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md).

## Writing conventions

- Use **web UI** in sentence case, **Plasma widget** (or **plasmoid** when
  referring to the package), and **Omarchy module** for the optional bar client.
- Use **backend** for the process/protocol role and **service** for its installed
  management form; both refer to the same privileged component.
- Use **fan curve** or **fan table** for the threshold list, **fan speed** or
  **fan percentage** for the commanded/applied value, and never imply RPM or
  physical rotation unless explicitly measured.
- Use **saved settings**, **acknowledged command**, and **measured readings**
  as distinct facts; they answer different questions. See
  [ARCHITECTURE.md](ARCHITECTURE.md#three-different-facts-saved-commanded-measured).
- Keep literal backend/UI messages and code identifiers in backticks. Wrap
  authored QML UI text in `i18n()`; backend errors and user data are not
  translated labels.
