# Testing ALFC

ALFC changes privileged fan and power-limit behavior, so its test suite is
layered by what each check can actually prove. A passing mocked unit test says
validation, ordering, or failure handling works with a controlled boundary; it
does not say a particular laptop's firmware accepts a command. This guide maps
the tiers, commands, and their limits. The canonical contributor command
reference is [CONTRIBUTING.md](CONTRIBUTING.md#checks).

## Contents

- [Test tiers at a glance](#test-tiers-at-a-glance)
- [Quick commands](#quick-commands)
- [Unit and static checks](#unit-and-static-checks)
- [Browser scenarios](#browser-scenarios)
- [Cross-client integration](#cross-client-integration)
- [Qt and Plasma component tiers](#qt-and-plasma-component-tiers)
- [Omarchy checks](#omarchy-checks)
- [Native, packaging, and documentation checks](#native-packaging-and-documentation-checks)
- [Where tests live](#where-tests-live)
- [Hardware-free rules](#hardware-free-rules)
- [CI and manual release gates](#ci-and-manual-release-gates)

## Test tiers at a glance

| Tier                                          | Surface                                                                                                             | What it proves                                                                                                          | What it does not prove                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Vitest unit/contract suites                   | Shared validation/protocol, server state/WebSocket/fan control/native adapters, frontend helpers, bootstrap scripts | Bounded logic, ordering, failure recovery, and state contracts with explicit mocks                                      | Real firmware, kernel ACPI, Windows COM provider, or a desktop shell |
| Chromium scenarios (`test:web`)               | Built web UI with a controlled WebSocket peer                                                                       | UI state, drafts, correlation, layout, accessibility, reconnect/no-replay                                               | A real backend or physical fan behavior                              |
| Cross-client integration (`test:integration`) | Built web UI and real QML transport against production handlers with fake Linux adapters                            | Real protocol/state/queue/persistence paths across IPv4/IPv6 clients                                                    | Windows, Plasma shell, firmware, or RPM/power measurements           |
| Qt-only Plasma checks                         | Real QML transport and components on PySide Qt                                                                      | Connection, protocol guards, URL handling, and optional component behavior; missing optional modules are explicit skips | Installed Plasma/Kirigami integration when skipped                   |
| Required Plasma component tier                | Matching distro Qt, Plasma, and Kirigami on Debian 13 (Qt 6.8.2 / Plasma 6.3.5 / Kirigami 6.13)                     | Production QML editor/component behavior with real distro libraries, no optional skips                                  | A full Plasma session or real hardware                               |
| Omarchy checks                                | Qt transport/status with fake backend plus installer fixtures                                                       | Read-only status logic, handshake/reconnect timing, endpoint rules, safe ownership/install/remove                       | A full Omarchy/Quickshell session or physical hardware               |
| Native/packaging checks                       | C++ output packing, C# export fixtures, real Bun subprocesses, Windows MSVC/COM CI, deterministic archive tests     | Catalog/boundary rules, startup/shutdown isolation, packaging integrity, and Windows ABI behavior                       | Vendor WMI provider on a laptop, CPUOC deployment, or BIOS handoff   |
| Manual release gates                          | Physical laptops and full desktop sessions                                                                          | Real fan/temperature/power/BIOS behavior and complete desktop integration                                               | Automated suites cannot substitute for these                         |

## Quick commands

```bash
bun install --frozen-lockfile
bun run all-checks        # ESLint, strict TypeScript, Vitest, workspace builds
bun run check:docs        # Local Markdown paths and heading anchors
bun run test:web          # Chromium scenarios; install browser first if needed
bun run test:integration  # Cross-client production protocol tests
```

`bunx playwright install chromium` installs the browser used by the browser and
integration tiers. Outside CI, an installed `/usr/bin/chromium` is used
automatically; set `ALFC_CHROMIUM_EXECUTABLE` to select another browser binary.
The cross-client tier also needs Python 3.12 with `PySide6==6.12.0` in a
separate virtual environment and free port 5522 on both loopback families. See
[the cross-client test guide](https://github.com/ThatMarko/alfc/blob/master/integration/README.md).

## Unit and static checks

`bun run all-checks` runs ESLint, strict workspace/integration TypeScript,
Vitest, and both production workspace builds. Focused Vitest runs use the same
configuration:

```bash
bunx vitest run common/validation.test.ts
bunx vitest run server/websocket
bun run test:watch        # interactive watch mode
```

The unit suites cover the shared validation/protocol guards and method catalog,
server state and ordered persistence, WebSocket validation/correlation and
broadcast across listeners, fan-control ramping/emergency recovery, native
adapter contracts, frontend request/state helpers, and bootstrap service/AUR
lifecycle fixtures. Tests that require Windows batch/PowerShell execution are
explicitly skipped on Linux and must run in the Windows CI job; a skip is not
evidence of pass.

`bun run del:tscache` removes only the five known workspace `.tsbuildinfo`
paths; use it when a stale incremental cache confuses a local build. The helper
does not delete unrelated caches.

## Browser scenarios

`bun run test:web` starts Vite on port 3000 and runs Playwright scenarios in
real Chromium against controlled WebSocket peers. It covers authoritative
snapshots, independent drafts, correlated success/error replies, reconnect
without write replay, stale telemetry, capability changes, invalid protocol
versions, raw diagnostics, tooltips, and narrow layouts. It does not start the
real backend or touch hardware.

Set `ALFC_CHROMIUM_EXECUTABLE` to a specific Chromium binary if the default is
not available. Keep port 3000 free of unrelated servers when the web server
starts automatically.

## Cross-client integration

`bun run test:integration` runs built production web assets and the real QML
client against production handlers in a disposable source tree with fake Linux
native adapters. It requires:

- Node.js 24.11 or newer within major 24 and Bun 1.4.5.
- Built frontend assets (`bun run --cwd frontend build`).
- Chromium and Python 3.12 with `PySide6==6.12.0`.
- Free TCP port 5522 on both IPv4 and IPv6 loopback.
- Optional environment overrides `ALFC_BUN_EXECUTABLE`, `ALFC_QT_PYTHON`, and
  `ALFC_CHROMIUM_EXECUTABLE`.

The fixture substitutes only Linux ACPI and CPU-tuning adapters, rejects
non-Linux execution before loading native services, and exercises real
production queues, persistence, loopback listeners, IPv4/IPv6 `/ws/` aliases,
and child cleanup. See
[the cross-client test guide](https://github.com/ThatMarko/alfc/blob/master/integration/README.md)
for prerequisites and isolation details.

## Qt and Plasma component tiers

The widget has two distinct Qt tiers:

```bash
# Qt-only transport/protocol behavior (PySide6), optional Plasma modules skip:
python3 plasmoid/run_qml_tests.py --tier qt-only

# Disposable package-command/installer fixtures (no host desktop changes):
python3 plasmoid/test_install.py

# Required matching distro component tier (Debian 13 Qt/Plasma/Kirigami):
bash plasmoid/run_component_tests.sh
```

Use separate virtual environments for PySide versions (CI tests PySide6
`6.8.2.1`/Qt 6.8.2 and `6.12.0`/Qt 6.12.0). On Python wheels, install the EGL/GL
loader libraries (`libegl1` and `libgl1` on Debian/Ubuntu) and see
[plasmoid/DEPENDENCIES.md](plasmoid/DEPENDENCIES.md) for the complete package
matrix.

Only the explicitly named Qt-only tier may skip missing optional Plasma
components. The required component tier uses one distribution's matching
Qt/Plasma/Kirigami libraries, compiles a native Qt Quick Test runner, and must
run every editor and component case without optional skips. It still replaces
the shell-owned heading and applet boundary with tracked fixtures; it is not a
full Plasma session. A broken installed plugin is a failure, not a skip.

## Omarchy checks

```bash
python3 omarchy/test_install.py
python3 omarchy/run_tests.py --qml-runner /usr/lib/qt6/bin/qmltestrunner
# Or the explicit Qt-only PySide interpreter:
python3 omarchy/run_tests.py --qt-python /path/to/qt-test-venv/bin/python
```

The installer fixtures run the real ownership/marker/atomic-swap logic in
disposable directories. The Qt runner stages the same three runtime files and
exercises real WebSocket transport/status logic with a fake backend, including
handshake deadlines, reconnect/backoff, stale/sensor-failure/unconfirmed states,
capability loss, clock changes, keyboard launch, and unsafe endpoint rejection.
Missing required Qt dependencies fail the runner. A full Omarchy shell session
remains a manual gate; see [OMARCHY.md](OMARCHY.md#automated-and-manual-validation).

## Native, packaging, and documentation checks

```bash
# Portable C++ output-packing check (any host with a C++17 compiler):
c++ -std=c++17 -Wall -Wextra -Werror \
  server/native/windows/wmidll/WmiOutput.test.cpp -o /tmp/alfc-wmi-output-test
/tmp/alfc-wmi-output-test

# Controlled C# export/rollback fixtures (no legacy Intel SDK required):
dotnet run --project server/native/windows/cpuoc-dotnet/CPUOC.Tests.csproj

# Local release tree + deterministic archive (Linux):
bash ./build.sh
# Windows build.bat requires x64 MSVC and a verified WinSW v2.12.0 wrapper
# saved as bootstrap/scripts/alfc-service.exe; see RELEASING.md.

# Validate source links/anchors, or a staged release directory:
bun run check:docs
python3 tools/check_docs.py /path/to/extracted-release
```

Source tests also exercise real Bun subprocesses and sockets for startup,
preferred listener ordering, duplicate-start isolation, shutdown, and compiled
workers. Windows CI builds the actual `WmiDll.dll` with MSVC and runs its
COM/integer-decoder harness plus Windows-only batch tests. The C++ packing and
C# export checks do not establish that the legacy Intel SDK can be published or
that real XTU hardware works. See
[tools/README.md](https://github.com/ThatMarko/alfc/blob/master/tools/README.md)
for contributor tooling.

## Where tests live

| Area                                                  | Location                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Shared protocol, validation, catalog                  | `common/*.test.ts`                                                                                               |
| Server state, WebSocket, fan control, native adapters | `server/**/*.test.ts`                                                                                            |
| Startup/listener/build subprocess suites              | `server/startup.integration.test.ts`, `server/listeners.integration.test.ts`, `server/build.integration.test.ts` |
| Frontend unit tests and Chromium scenarios            | `frontend/src/**/*.test.ts`, `frontend/src/**/*.e2e.ts`                                                          |
| Bootstrap service/AUR/version tests                   | `bootstrap/*.test.ts`                                                                                            |
| Deterministic archive writer tests                    | `tools/zip_release.test.ts`                                                                                      |
| Cross-client production protocol tests                | `integration/protocol.e2e.ts`, `integration/protocol-fixture.ts`                                                 |
| Plasma QML tests and installer fixtures               | `plasmoid/tst_*.qml`, `plasmoid/run_qml_tests.py`, `plasmoid/test_install.py`                                    |
| Required component runner and fixtures                | `plasmoid/run_component_tests.sh`, `plasmoid/tests/`                                                             |
| Omarchy transport/status and installer tests          | `omarchy/tst_Status.qml`, `omarchy/run_tests.py`, `omarchy/test_install.py`                                      |
| Native C++ output packing and Windows MSVC tests      | `server/native/windows/wmidll/WmiOutput.test.cpp`, `WmiNative.test.cpp`                                          |
| C# export/rollback fixtures                           | `server/native/windows/cpuoc-dotnet/`                                                                            |

Tests are colocated with their implementation. Do not add a Makefile or Docker
workflow. Prefer a regression that fails against the old behavior; avoid tests
that merely echo mocks or pin prose.

## Hardware-free rules

- **Never weaken the production permission gate.** Unit and subprocess tests
  replace the hardware boundary instead. The listener/startup/build suites
  bundle a disposable entry point that stubs permission, state, and native
  modules together; production code remains untouched.
- **Never run real hardware entrypoints without elevation** and never run
  `install.sh`, `install.bat`, or an AUR build against the development host to
  test them. Service-script tests redirect privileged paths and service
  commands into disposable fixtures.
- **Keep test-only boundaries explicit.** The integration fixture replaces only
  Linux native adapters and rejects other platforms before initialization;
  there are no test-only network endpoints or production environment switches.
- **Do not skip the Windows gate.** Local Linux runs skip Windows batch/COM
  cases; their evidence comes from the Windows CI job. Physical laptop and full
  desktop sessions remain manual release gates documented in
  [MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md) and
  [PORTING_REVIEW.md](PORTING_REVIEW.md).

## CI and manual release gates

`.github/workflows/ci.yml` runs the Linux checks, browser/integration scenarios,
Qt-only and required Plasma component jobs, Omarchy checks, and the Windows
MSVC/COM/batch job. `.github/workflows/release.yml` runs the checks and builds
draft release artifacts; it does not publish a release automatically.

Automated tiers cannot prove physical fan rotation, temperature accuracy, CPU
power consumption, Windows SCM/UAC behavior, full Plasma/Omarchy sessions, or
BIOS handoff on a real laptop. Record the revision, model, firmware, OS/kernel,
driver, and desktop versions when executing those gates. See
[ARCHITECTURE.md](ARCHITECTURE.md#testing-without-hardware) for the fail-closed
boundary summary and [CONTRIBUTING.md](CONTRIBUTING.md#pull-requests) for what
to report in a pull request.
