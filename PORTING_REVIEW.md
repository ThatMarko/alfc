# ALFC implementation and documentation review

The original audit below records `feat/wmi-ffi` and
[PR #1](https://github.com/ThatMarko/alfc/pull/1), merged into `master` as
`79791f67b7c544b9a9f61e168a88bce5f22fc085`. Its final verified feature commit
was `ee6ae26`; the [four-job baseline run](https://github.com/ThatMarko/alfc/actions/runs/38667043632)
is historical evidence. It does not restrict follow-up work to that branch.
Current mainline findings and freshly executed checks are recorded separately in
[MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md). A package version, passing fixture,
or native compile does not certify physical laptop support.

## Contents

- [Scope and review method](#scope-and-review-method)
- [Corrected contracts and defects](#corrected-contracts-and-defects)
- [Pre-merge toolchain and repeatable checks](#pre-merge-toolchain-and-repeatable-checks)
- [Follow-up UI and implementation review](#follow-up-ui-and-implementation-review)
- [Experimental Windows CPU tuning boundary](#experimental-windows-cpu-tuning-boundary)
- [Historical pre-merge verification results](#historical-pre-merge-verification-results)
- [Authoritative grounding](#authoritative-grounding)
- [Remaining physical release gates](#remaining-physical-release-gates)

## Scope and review method

The audit began from the 169-file tracked inventory at `d8b95ec`. Every tracked
text file was read, including tests, scripts, manifests, workflows, configuration,
and all 18 Markdown documents. Images/icons were inspected visually and through
metadata; the vendor DLL was inspected through PE/CLR metadata and its managed
API/dependencies. The complete lockfile was parsed, checked against workspace
manifests, installed frozen, and audited against registry advisories. New source
and regression files were reviewed as part of their owning component. The original review
ledgers covered all 176 resulting files at that revision. Subsequent toolchain,
runtime, and UI review changes are described below; this is a historical coverage
record rather than a certification of the current application.

| Area            | Reviewed scope                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Root            | Documentation, manifests/lock, compiler/lint/test configuration, issue templates, setup metadata, license, screenshot       |
| Backend/shared  | Every common catalog/type/guard, fan controller, persistence module, WebSocket handler, and associated test                 |
| HTTP/deployment | Entrypoint, permission checks, loopback serving, runtime paths, builds, bootstrap/AUR scripts, CI/releases, deployment docs |
| Web             | Every React component/hook/helper, static asset, configuration, unit test, and browser scenario                             |
| Widget          | Every QML/JS component, metadata/configuration, install helper, Qt test/runner, and widget guide                            |
| Native          | All Linux/Windows adapters and workers, C++ COM/packing code, C# exports/projects/tests, and shipped SDK metadata           |

The docs were checked against code rather than treated as an implementation
specification. Obsolete helper-process claims, universal Windows-version claims,
unsafe power-limit assurances, unmeasured performance comparisons, and claims of
LAN access were removed. Historical model reports are explicitly separated from
current-binding certification. Community conduct policy and attribution remain
intact, with project/reporting links clarified.

[Back to top](#contents)

## Corrected contracts and defects

- Current clients require protocol 1.1 request IDs within major 1. The server
  retains legacy requests without IDs. Full snapshots, optional capability
  flags, telemetry, and errors are documented in
  [PROTOCOL.md](common/PROTOCOL.md) and [COMPATIBILITY.md](common/COMPATIBILITY.md).
- Commands are globally ordered across loopback listeners. State follows
  hardware acceptance where required; a save failure reports `PERSISTENCE_ERROR`
  and broadcasts the active state. Shutdown-time errors preserve correlation,
  and malformed object-valued message kinds receive a structured error.
- CPU/GPU curve drafts and PL1/PL2 drafts survive updates to other settings.
  Floating-point row insertion cannot create duplicate thresholds. Web tooltips
  are keyboard-accessible, narrow layouts are exercised in Chromium, and widget
  error/restart guidance remains visible with fresh telemetry.
- Fixed fan recovery retries unknown writes even while temperature reads fail.
  Cooling counters are reset appropriately. Targets and unconfirmed output are
  distinct; both then-shipped clients (web UI and Plasma widget) mark telemetry
  stale after ten seconds.
- Automatic startup uses the highest configured fan target until temperatures
  are known, then applies the measured curve target on its first valid collection.
  It no longer lowers a hot laptop's fans before reading its temperatures.
- Linux output widths/ranges follow the shared catalog. Windows IDs, names,
  integer variants, parameter qualifiers, and output widths are validated. Large
  packed values use exact decimal strings.
- WMI uses one owning COM worker and CPU tuning uses another. Unexpected worker
  exit, uncertain COM completion, and failed power rollback disable the affected
  channel with restart guidance. Initialization/cleanup races and late queued
  CPU work cannot reopen or use closed native state.
- Source-production paths differ from compiled resource paths independently of
  `NODE_ENV`. Compiled Windows workers are explicit build entrypoints. Both
  loopback listeners share broadcasts and close together; a stop exception does
  not skip the other listener or BIOS restoration.
- Windows service tags use WinSW's actual element names. Elevation checks do not
  depend on the optional LanmanServer service. Linux upgrade/removal refuses to
  proceed after a failed service stop, preserves settings, and protects another
  installation's command link. Local tar creation uses separate staging.

[Back to top](#contents)

## Pre-merge toolchain and repeatable checks

The toolchain numbers and dependency notes below are a 2026-10-14 pre-merge
snapshot. Current toolchain guidance lives in
[CONTRIBUTING.md](CONTRIBUTING.md#toolchain-and-development); later changes are
recorded in [MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md).
Bun 1.4.3 was confirmed as the latest stable npm release during the 2026-10-14
audit (later updated to Bun 1.4.5 in `package.json` and workflows). Node.js 24.11 or newer within major 24 runs development
tooling; production executables embed Bun. The root Node engine matches the
major 24 used by CI. Node-shebang CLIs retain Node execution under `bun run`/`bunx`.
A forced-Bun test probe fails at the current whole-global fixture replacement;
selected tests without that setup do run. See [CONTRIBUTING.md](CONTRIBUTING.md#toolchain-and-development).
The Hoplite setup retains the requested APT/Git LFS provisioning before frozen
installation; this is a cloud development step, not a production dependency.
Vitest 5.0.4 and lint-staged 17.6.0
replace the vulnerable older toolchain. The unused deletion dependency was
replaced with exact workspace cache deletion, and the vulnerable dependency was
updated to stock `source-map-js` 1.2.2. No advisory was suppressed.

The 2026-10-14 package review upgraded React/React DOM to 19.3.1, Vite to
8.3.4, its React plugin to 6.1.2, Babel to 8.0.7, ESLint to 10.12.0, and
Playwright to 1.64.1. At that revision Vite 8 used Rolldown, so the Emotion
transform used `@rolldown/plugin-babel` only for TSX, and Node 24.11 was the
minimum for Babel 8. That Babel/Emotion dependency and plugin were later removed
in `d80eef2`; the current Vite config uses only the React plugin, and
[CONTRIBUTING.md](CONTRIBUTING.md#toolchain-and-development) records the current
Node 24.11 floor. Floating UI replaces the single Reactstrap tooltip, the fan-mode
button is native HTML, and unused Bootstrap is removed. React Toastify uses its
supported unstyled entry with the existing static stylesheet, avoiding duplicate
runtime CSS injection. The frontend follows Vite 8's documented
`baseline-widely-available` target; an unused Browserslist declaration does not
change that target.

TypeScript is pinned to 6.0.3. The latest 7.0.2 native compiler is deferred:
typescript-eslint 8.71.2 declares support for `>=4.8.4 <6.1.0`, and the new native
compiler does not expose the legacy compiler API used by current tooling.
ESLint 10 uses `@eslint-react/eslint-plugin` 5.27.0 instead of the classic React
plugin whose peer range stops at ESLint 9. Duplicate direct parser/plugin and
obsolete ESLint declaration packages are removed. Node declarations track the
supported Node 24 line (24.19.2), not the unrelated latest Node major. The
post-upgrade `bun outdated --recursive` check lists only the intentionally
deferred TypeScript major and Node 26 declarations outside the supported runtime
line. The 2026-10-14 advisory audit reported no vulnerabilities across 293 packages (later lockfile updates refresh `bun.lock` and re-run `bun audit`).
The subsequent registry check found the compatible React lint-plugin 5.27.0
release; its Node/peer requirements were checked before updating the manifest
and lockfile.

WebSocket binary commands now use fatal UTF-8 decoding: malformed bytes cannot
be replacement-decoded into otherwise valid commands. Production and actual Bun
socket fixtures share the same 64 KiB input and 1 MiB output-pressure settings.
The web client sends on its validated current socket, rejects closed/busy
transports immediately, ignores superseded connection callbacks, and retries
only after close. Both then-shipped clients (web UI and Plasma widget) cap
outstanding commands at 64. Compiled servers
explicitly disable ambient working-directory `.env` and `bunfig.toml` loading;
a real compile-and-run fixture checks this alongside embedded worker RPC and
resource paths.

Windows CI with an independent paused Node TCP receiver exposed a Bun 1.4.3
pressure gap: the connection remained open with 1,048,736 buffered bytes despite
`closeOnBackpressureLimit: true` ([observed run](https://github.com/ThatMarko/alfc/actions/runs/38622171005)).
ALFC therefore also enforces its 1 MiB bound around direct sends and native
broadcasts, with one deferred check after corked output flushes. Slow peers are
terminated and removed from tracking; healthy peers keep native pub/sub delivery.
Dropped direct replies force reconnection, while an already queued `send() === -1`
is never retried. Close/shutdown clear tracking and pending checks. The real
socket regression calls the production publisher with a valid snapshot and
uses [Node's documented TCP pause](https://nodejs.org/docs/latest-v24.x/api/net.html#socketpause)
to keep receiver behavior independent of Bun's client implementation.

The frontend upgrade trades a larger React 19 renderer and Font Awesome 7 core
for current supported releases. A controlled Vite 8 build of just the renderer
entry measured about 79 kB more minified JavaScript (23 kB gzip) for React 19
than React 18; this is not a whole-app runtime benchmark. The production icon
collection remains tree-shaken to the used glyphs. Removing unused Bootstrap,
Reactstrap, and duplicate Toastify CSS avoids unnecessary work, but the overall
frontend bundle is larger than before this major upgrade.

```bash
bun install --frozen-lockfile
bun audit
bun run all-checks
bunx playwright install chromium
bun run test:web
c++ -std=c++17 -Wall -Wextra -Werror \
  server/native/windows/wmidll/WmiOutput.test.cpp -o /tmp/alfc-wmi-output-test
/tmp/alfc-wmi-output-test
dotnet run --project server/native/windows/cpuoc-dotnet/CPUOC.Tests.csproj
```

Browser tests use controlled backend messages in real Chromium. Outside CI an
installed `/usr/bin/chromium` is used automatically; set
`ALFC_CHROMIUM_EXECUTABLE` for another binary. They supplement checks against an
actual running backend rather than replace them.

For Qt tests, use a separate development environment:

```bash
python3 -m venv /tmp/alfc-qt
/tmp/alfc-qt/bin/python -m pip install PySide6==6.12.0
/tmp/alfc-qt/bin/python plasmoid/run_qml_tests.py
```

The historical full editor/layout run required compatible Plasma/Kirigami modules; the verified
Plasma 6.3.5 environment uses Qt 6.8.2, in a separate environment from Qt 6.12.
Qt-only CI checks both PySide6 6.8.2.1 and 6.12.0 and
reports those missing modules as explicit skips. Linked EGL/GL libraries and Qt
Quick software rendering are required by the headless setup. See
[plasmoid/DEPENDENCIES.md](plasmoid/DEPENDENCIES.md). This is not a full Plasma
shell session. For the current required distro-native component tier, follow
[plasmoid/DEPENDENCIES.md](plasmoid/DEPENDENCIES.md) rather than mixing Qt wheels
and distro private-ABI plugins.

Linux CI also runs C++ packing and C# export fixtures. Windows CI builds the
actual WMI DLL with MSVC and executes the COM completion/integer-decoder harness
without a firmware provider. [RELEASING.md](RELEASING.md) describes complete
archives and the distinction between standard and experimental CPUOC packaging.

[Back to top](#contents)

## Follow-up UI and implementation review

The follow-up after the package upgrade inspected rendered desktop/mobile states
and actual client lifecycles. A passing protocol suite had missed reconnecting
forms being unmounted, pending error notifications disappearing with them,
missing first telemetry never becoming stale, and unconfirmed fan output
rendering as a dash. The web UI now retains a last validated snapshot independently
of connection readiness, preserves drafts, disables writes until a fresh socket
snapshot, and keeps notifications mounted. The current mode, inactive presets,
temperature/target readings, unconfirmed writes, and capability loss have explicit
presentations. System fonts remove the remote-font dependency. The screenshot in
README uses simulated telemetry, not measured hardware data.

Both web and Qt clients now time out a missing initial activity stream without
extending the deadline for unrelated state or heartbeat messages. Monitoring
being explicitly unavailable suppresses the warning; restored availability gets
its own grace period. Inactive curves/presets can be edited without changing fan
mode. The web preset shortcut keeps the active editor reachable on narrow screens.

The review also reproduced startup continuing after both initial fan setup and
BIOS restoration failed. That path now rejects startup so existing shutdown
recovery retries the handoff. It does not claim firmware restoration succeeded.
Linux RAPL previously accepted matching limit values while its package zone
was disabled. Discovery, application and rollback now verify the separate
`enabled` state and never turn a disabled zone on. This follows the
[Linux Intel RAPL driver](https://github.com/torvalds/linux/blob/master/drivers/powercap/intel_rapl_common.c)
package zone operations; readback is not a measurement of actual CPU power.

The widget's documented `/ws/` URL now upgrades through the same method/Origin
validation as `/ws`. The Windows temporary launcher and installer print the local web address
rather than opening a browser before initialization/listening finishes. Remote
HTTPS/proxy examples no longer imply supported browser management.

A further lifecycle review bounded optional GitHub release checks to ten seconds,
including response-body parsing, and schedules each subsequent check after the
previous one settles. HTTP error bodies are discarded before parsing; timed-out
or unmounted checks cannot replace a newer result. Local hardware controls do
not depend on this external request.

Real Bun filesystem fixtures reproduced an asset symlink escaping the frontend
directory. Static serving now checks resolved filesystem containment as well as
decoded URL containment. Installation directories still need to be protected
from modification; this check does not authenticate other local processes or
eliminate concurrent filesystem replacement races. An isolated AUR build also
reproduced a missing service template yielding an empty unit with a successful
exit. Packaging now fails on a missing template and verifies its rendered unit
against the shared service definition.

The final bug hunt confirmed a separate Windows service race against the pinned
[WinSW v2.12 command implementation](https://github.com/winsw/winsw/blob/v2.12.0/src/WinSW/Program.cs):
`stop` requests a stop without waiting, whereas `stopwait` waits for the stopped
state. Installation and removal now require successful `stopwait` completion
before uninstalling, reinstalling, or reporting that files may be deleted. This
closes the script ordering gap. Windows-only fixtures run the actual batch files
with disposable command substitutes; restoring the old `stop` command reproduces
pending deletion and premature deletion advice, while the corrected scripts
complete in order and abort after a failed stop. Actual UAC, SCM, and firmware
handoff still need Windows runtime validation.

The Windows regression then exposed a second failure: the installer's nested
existing-service branch stopped execution after failed shutdown but returned a
successful process status. That branch now uses top-level commands with explicit
failure guards. Fresh installation and service-removal failures are also covered
by the isolated batch cases.

The expanded [Windows run](https://github.com/ThatMarko/alfc/actions/runs/38666384147)
confirmed that failed elevation was also reported as success by all three
entrypoints. Their elevation branches now capture the command's actual status
and explicitly return that numeric value with `exit /b`, outside conditional
blocks, following [Microsoft's EXIT contract](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/exit).
The same run verified the existing missing-release preflight and the corrected
service-failure paths.

The original PR description contained historical test counts and unmeasured
nanosecond/CPU/memory comparisons. Those claims are not evidence for this
implementation; the checks and physical release gates here supersede them.

[Back to top](#contents)

## Experimental Windows CPU tuning boundary

The shipped `IntelOverclockingSDK.dll` is managed AnyCPU .NET Framework 4
assembly version 6.5.0.114, SHA-256
`4d0fc01b076fd59ea3e19c82f82be8c200e2903abc713becee30dbb4b2cc1e98`.
Its metadata/code references WCF named-pipe services, the XTU Windows service,
SQL Server CE, and Intel companion assemblies absent from this project.

Actual source compilation against that assembly succeeds, but that does not
establish deployment. Cross-OS Windows NativeAOT compilation is unsupported;
a separate native-compiler dependency-closure probe also failed on missing
`System.Data.SqlServerCe`. Therefore the project explicitly gates publish behind
`AllowExperimentalCpuocPublish=true`, and normal Windows archives omit CPUOC.
The flag is for investigation, not a workaround proving compatibility.

Controlled export fixtures verify initialization, real-time tunability,
application/readback, both rollback attempts, and permanent failure after an
unverifiable rollback. Real XTU/driver execution remains unverified. A deployable
replacement needs a supported runtime boundary and complete licensed dependencies.
NativeAOT libraries cannot be explicitly unloaded; their owning worker remains
loaded until process exit.

[Back to top](#contents)

## Historical pre-merge verification results

- Frozen installation, ESLint, strict TypeScript, and both workspace builds pass.
  Vitest executes 25 files: 335 tests pass on Linux and twelve Windows-only cases
  are explicitly skipped there (effective-token detection and eleven isolated
  batch service-lifecycle scenarios). Those cases run on Windows CI.
- All 17 Chromium scenarios pass, covering authoritative state, independent
  drafts, correlated failures, reconnect/no replay, retired-socket callbacks, transport pressure, capability changes, invalid
  versions, stale activity, exact raw values, tooltips, and a 320px layout.
- All 67 Qt checks pass with matching Plasma/Kirigami modules. Qt-only execution
  passes 59 and explicitly skips eight Plasma editor cases on both Qt 6.8.2
  and Qt 6.12.0. A broken installed
  Plasma plugin is a failure, not an unavailable-module skip.
- Portable C++ packing checks and the strict MinGW Windows DLL compile/link pass.
  The C# native-export regression project passes against its controlled SDK;
  actual source also compiles against the shipped legacy SDK. These are not XTU
  hardware or successful NativeAOT publishing results.
- Real Bun source/compiled worker checks, cross-listener networking, runtime
  source-production/compiled paths, startup/shutdown, and eight isolated
  packaging/service regressions pass. The local Linux archive builds without
  containing itself and includes its linked documentation and screenshot.
- Actual packaged and source-production backends serve the UI through
  `localhost`, `127.0.0.1`, and `::1`. Chromium confirms that unavailable-hardware
  controls match state and correlated native errors settle their own request.
- The live registry audit reports no advisories after the toolchain changes.
  This is a point-in-time result, not a promise about future advisories.

These results were recorded before the merge; they are not fresh mainline test
results. Tests using controlled native fixtures do not access real firmware or
Intel drivers. Review the linked baseline CI run for its actual Linux/Windows
outcomes, including MSVC and the Windows COM regression executable.

[Back to top](#contents)

## Authoritative grounding

- [Bun compiled workers](https://bun.com/docs/bundler/executables#worker),
  [Workers](https://bun.com/docs/runtime/workers),
  [FFI](https://bun.com/docs/runtime/ffi),
  [WebSockets](https://bun.com/docs/runtime/http/websockets), and installed
  `bun-types` declarations: bundling, ownership, close events, pointer lifetimes,
  backpressure, explicit loopback binding, and `stop(true)`.
- [Bun audit](https://bun.com/docs/pm/cli/audit): read-only audit versus intentional
  fixes, with installed Vitest/lint-staged manifests for Node requirements.
- [React](https://react.dev/reference/react/useEffect), installed
  `react-use-websocket` APIs, [Floating UI](https://floating-ui.com/docs/tooltip), and
  [WAI tooltips](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/): event delivery,
  cleanup, request replay prevention, keyboard and descriptive associations.
- [Vite 8 migration](https://vite.dev/guide/migration),
  [React 19 upgrade](https://react.dev/blog/2024/04/25/react-19-upgrade-guide),
  [React plugin v6](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md),
  [ESLint React](https://eslint-react.xyz/docs/getting-started), and installed
  package peer/engine declarations: supported major upgrades and compiler pin.
- [Playwright WebSocket routing](https://playwright.dev/docs/api/class-websocketroute):
  controlled protocol scenarios alongside actual backend smoke checks.
- [Microsoft WMI](https://learn.microsoft.com/en-us/windows/win32/wmisdk/calling-a-method)
  and its `IWbemCallResult` documentation: asynchronous completion, output
  variants, parameter IDs, and COM ownership.
- [NativeAOT libraries](https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/libraries)
  and [limitations](https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/):
  unsupported unloading, dynamic dependency limits, and publishing requirements.
- [Linux acpi_call](https://github.com/nix-community/acpi_call),
  [powercap](https://docs.kernel.org/power/powercap/powercap.html), and
  [WinSW v2.12 documentation](https://github.com/winsw/winsw/tree/v2.12.0/doc):
  response encoding, RAPL constraints, and exact service XML names.
- [Qt JavaScript](https://doc.qt.io/qt-6/qtqml-javascript-hostenvironment.html),
  [WebSocket](https://doc.qt.io/qt-6/qml-qtwebsockets-websocket.html),
  [Canvas](https://doc.qt.io/qt-6/qml-qtquick-canvas.html), and installed Plasma
  modules: actual URL, reconnect, rendering, and layout behavior.

When documentation sites were blocked, official upstream source and installed
declarations were used. Vendor SDK inspection establishes its contract and
missing dependencies, not driver compatibility.

[Back to top](#contents)

## Remaining physical release gates

1. Exercise fan, temperature, and supported GPU calls on compatible Windows and
   Linux hardware, including multi-argument methods and driver failures.
2. Verify BIOS control during service stop and OS shutdown, and power-limit
   readback/rollback with the actual Intel driver.
3. Run the complete widget on the oldest supported and a current Plasma 6
   desktop, including panel/tray/desktop contexts and accessibility.
4. Soak-test simultaneous web/widget clients through backend restarts and
   measure latency, CPU use, and power on real hardware.

A JavaScript watchdog cannot cancel firmware, kernel ACPI, or a native driver
call already executing. Hardware recovery and BIOS handoff cannot be guaranteed
for a hung device. No timing comparison here is a physical performance benchmark.

[Back to top](#contents)
