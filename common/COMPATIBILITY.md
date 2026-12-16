# ALFC compatibility matrix

The current server emits **protocol 1.1**. This matrix describes the shipped
source, not a hardware certification or a promise about every historical binary.
See [PROTOCOL.md](PROTOCOL.md) for the normative wire contract, exact envelope,
constraints, and errors; this matrix summarizes compatibility scope and client
or platform differences. "Client" means the React web UI, the KDE Plasma widget,
or the optional Omarchy status module unless a row names one specifically.

## Contents

- [Client compatibility](#client-compatibility)
- [Capability-dependent behavior](#capability-dependent-behavior)
- [Native platform support](#native-platform-support)
- [Optional fields and evolution](#optional-fields-and-evolution)
- [Validation and release evidence](#validation-and-release-evidence)

[Back to top](#contents)

## Client compatibility

| Client                                   | Supported backend protocol                  | Platform                                   | Scope                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Current React web UI                     | 1.1 and later major-1 minors                | Modern desktop browser on Linux or Windows | Managed fan mode/percentage/curves, CPU tuning, GPU boost, telemetry, and web-only raw diagnostics.                                   |
| Current Plasma widget                    | 1.1 and later major-1 minors                | KDE Plasma 6 on Linux                      | The same primary managed controls and telemetry, with panel, tray, and desktop presentations.                                         |
| Omarchy status/launcher module           | 1.1 and later major-1 minors                | Omarchy 4.0.4–4.6.0 Quickshell on Linux    | Read-only validated status and telemetry, plus a user-session launcher for the existing web controls; no hardware mutations.          |
| Older/custom clients without `requestId` | The 1.1 server still accepts their envelope | Local WebSocket client                     | Must obey current method/payload validation; responses can echo method metadata, but safe correlation is the client's responsibility. |
| Current clients with a 1.0 server        | Unsupported                                 | Any                                        | Current clients require the request correlation introduced in 1.1 and reject the snapshot.                                            |

The web and Plasma clients can save inactive fan presets without changing mode. The web
UI retains its last validated settings and edits to unchanged fields across reconnects, with
controls disabled until the new socket supplies a valid snapshot. A connection
that opens without supplying a validated initial snapshot is retired after ten
seconds by the web and Plasma clients. Interrupted
requests stay unconfirmed and are not replayed.

The web and Plasma clients validate incoming snapshots and telemetry before using them,
correlate their commands with `requestId`, ignore malformed response metadata,
stop pending commands on connection
loss, align on a 60-second client request timeout, and mark activity older than
ten seconds stale. They resubscribe after reconnecting and do not replay
uncertain writes. Sharing one machine or listening
on a different loopback address does not create separate backend state.

The optional [Omarchy module](../OMARCHY.md) reuses the QML protocol guards.
It holds one read-only WebSocket subscription, with bounded reconnect and
heartbeat timers, and distinguishes waiting, offline, stale, sensor failure,
unconfirmed output, unavailable capability and restart-required states. It
opens the web UI from the desktop user’s session. This desktop integration
does not establish laptop firmware compatibility.

The local `/ws` and `/ws/` endpoints are equivalent and enforce the same GET and
Origin policy. The shipped browser UI requires plain HTTP on the local hostname
and backend port 5522 (Vite uses port 3000 for its page in development). The Plasma widget's URL parsing also accepts other ports, TLS schemes, and
prefixes; the Omarchy module accepts only its three documented loopback `/ws`
endpoints. Neither establishes a supported HTTPS, proxy, or remote browser
deployment.

The server accepts JSON requests in text frames and valid UTF-8 binary frames,
and sends responses in text frames. Malformed UTF-8 binary input receives
`INVALID_JSON` without executing a command or echoing corrupted request metadata.
The server enforces its 1 MiB outbound buffering threshold in application code
as well as Bun's native configuration, terminating slow peers individually while
continuing broadcasts to healthy clients on both listeners. A dropped direct
reply also retires its connection; clients reconnect without replaying writes.

A client accepting a major-1 minor version still requires the documented base
fields and valid values. Unknown optional fields are ignored. Malformed version
strings, protocol 1.0, and other major versions are rejected by current guards.

[Back to top](#contents)

## Capability-dependent behavior

| State field             | Meaning when `true`                                                       | Behavior when `false` or unavailable                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `isFanControlAvailable` | Native fan control initialized.                                           | Explicit `false` disables fan mutations. Absence is retained for older-server compatibility; the fan UI uses its legacy permissive behavior. |
| `isCpuTuningAvailable`  | CPU power-limit initialization and initial tuning succeeded.              | CPU tuning controls require explicit `true`; a failed optional tuning backend does not disable fan control.                                  |
| `isGpuBoostAvailable`   | The initial validated GPU-boost command succeeded.                        | GPU-boost controls require explicit `true`.                                                                                                  |
| `restartRequired`       | A native channel permanently failed and ALFC needs a restart to retry it. | Missing/`false` means no restart warning is asserted. This flag alone does not disable unaffected features.                                  |

Current servers initialize and report capability booleans from the running native
services. Capability flags describe backend availability, not a guarantee that
firmware will accept every later operation. Runtime failures can downgrade them
and push new state. Configuration files cannot override capabilities or inject a
restart warning; those fields are never persisted. The full snapshot field list
and persisted defaults are in [PROTOCOL.md](PROTOCOL.md#state-snapshot-schema).

Production atomic saves preserve existing POSIX permission bits and create
missing settings privately. A leftover staging entry is removed by name and
recreated exclusively, so a symlink or hard link at the staging path never
redirects the save or changes its target. A directory at the staging path
still rejects the save. The active configuration is still broadcast with a
`PERSISTENCE_ERROR`; fixing the staging path permits a later save to recover.

`fixedPercentage` is an integer `0..100`; CPU limits are integer watts PL1
`15..115`, PL2 `15..150`, with PL1 no higher than PL2.
CPU/GPU curves accept non-empty, strictly ascending temperatures `0..90` and
percentages `0..100`, including fractions, with non-decreasing speeds, at most
16 entries, and a last entry reaching at least 85% by 90°C. These constraints are shared by the
server, web UI, and Plasma widget. Errors use
`INVALID_RANGE` or `INVALID_PAYLOAD`; `INVALID_DATA` and `INVALID_FAN_TABLE` are
not emitted wire codes. When loading a persisted configuration on upgrade,
field groups that fail these bounds reset to safe defaults while independently
valid groups are preserved; `pl1` and `pl2` are validated as one pair and reset
together if either is invalid. When upgrading separately installed
Plasma or Omarchy clients alongside an existing service, upgrade the backend
first or together so legacy settings are migrated before stricter clients
validate incoming state snapshots.

A configuration acknowledgement and the paired-command result in telemetry have
different meanings. Stored inactive percentages and curves can be accepted before
a later control cycle issues a new fan command. The web UI and Plasma widget
derive active configuration from state broadcasts and the last successfully
acknowledged paired fan command from telemetry; the Omarchy module is read-only
and displays validated state without sending hardware commands. `appliedSpeed` is a requested percentage, not actual
RPM or proof of physical fan rotation. Raw RPM diagnostic reads are separate.
`appliedSpeed: null` means a fan write is unconfirmed; it must not be displayed as
a confirmed zero or maximum.

[Back to top](#contents)

## Native platform support

| Component                     | Linux                                                                                                                                | Windows                                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fan/temperature/GPU interface | `/proc/acpi/call` using the catalog opcodes and positional byte packing; needs the `acpi_call` kernel module and supported firmware. | `WmiDll.dll` using the catalog WMI method/argument names in a dedicated worker; needs the supported AORUS WMI classes and an elevated token.                                                                                                             |
| CPU power limits              | Enabled, readable CPU package `intel-rapl` sysfs power-limit interfaces; unsupported machines report tuning unavailable.             | Unsupported CPUOC/Intel XTU prototype, excluded from standard archives. Experimental builds/publication require explicit opt-in and an independently validated proprietary legacy SDK dependency closure; see [PORTING_REVIEW.md](../PORTING_REVIEW.md). |
| Failure isolation             | ACPI access is serialized. A kernel call already blocked in the kernel cannot be forcibly cancelled by a JavaScript timeout.         | CPU and WMI channels are separate. Permanently failed/timed-out channels are not reused and advertise `restartRequired`.                                                                                                                                 |
| Packaging                     | Bun-compiled executable plus frontend, config, and service scripts.                                                                  | Bun-compiled executable plus frontend, config, supported `WmiDll.dll`, and service wrapper. Standard archives omit CPUOC and the proprietary SDK.                                                                                                        |

Catalog support is not proof that every listed operation exists on every AORUS
model or BIOS. Unsatisfied native prerequisites should yield unavailable
capabilities or explicit operation errors. Hardware control requires elevation on
both platforms. The service listens only on IPv4/IPv6 loopback; it provides no
remote-management endpoint.

The raw method catalog is shared between both native backends and the web UI.
Inputs use their declared integer widths and canonical order. Large packed reads
are exact decimal strings when they exceed JavaScript's safe integer range.
Linux packs inputs into one 64-bit ACPI integer and rejects signatures wider
than eight bytes before dispatch. Its ten-byte `SetDeepFan` input is unsupported;
ten-byte outputs such as `GetDeepFan` remain supported. Windows uses named WMI
arguments and does not share that input limit.
Direct raw fan setters are intentionally rejected with `MANAGED_FAN_CONTROL` to
preserve the configuration/output relationship. The Plasma widget does not
expose the raw diagnostics catalog.

[Back to top](#contents)

## Optional fields and evolution

| Field                              | Current contract                                                                                                                                                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `State.protocolVersion`            | Required string; current server value `"1.1"`. Current clients require major 1, minor at least 1.                                                                                                                                                                    |
| State capability booleans          | Optional in the wire type for older snapshots; current servers populate them from initialization/runtime status.                                                                                                                                                     |
| `State.restartRequired`            | Optional runtime warning introduced in the current 1.1 implementation; never a saved preference.                                                                                                                                                                     |
| `FanControlActivity.sensorFailure` | Optional; true means temperatures are last-known. Automatic mode fails hot; fixed mode keeps its target except 0%, which fails hot; at or above 95°C either mode commands full speed. See [telemetry details](PROTOCOL.md#telemetry-and-runtime-capability-changes). |
| `FanControlActivity.appliedSpeed`  | Number `0..100` or `null` when paired writes are unconfirmed.                                                                                                                                                                                                        |
| Request/response `requestId`       | Optional for server acceptance, required by current clients for safe command correlation. Server pushes do not contain it.                                                                                                                                           |

Before the first successful temperature collection, no activity with fabricated
measurements is emitted. Afterwards sensor failures reuse the last real averages
with `sensorFailure: true`; clients must present the failure rather than treat the
numbers as current. Fixed output recovery does not depend on sensor recovery.
Automatic startup uses the highest configured fan target until a valid collection
allows its measured curve target to replace it. Fixed-mode startup retains the
stored fixed percentage except fixed 0%, which fails hot until the first healthy
non-critical collection.

Additive protocol changes may introduce optional fields or messages that older
clients ignore. Changes that remove, rename, or change established required
fields need a major-version compatibility plan, coordinated clients, tests, and
updated protocol documents. Tightening native input validation and reserving
managed fan setters are intentional safety constraints; a raw client relying on
arbitrary opcodes or direct fan writes must migrate to supported commands.

[Back to top](#contents)

## Validation and release evidence

`bun run all-checks` covers TypeScript, ESLint, Vitest contracts, and package
builds. Relevant tests include shared decoder checks, handler validation and
cross-listener broadcasts, persistence recovery, fan-control timing/failures, and
web/Qt guard parity. `bun run test:integration` uses built production web assets
and the actual QML connection client with production HTTP/WebSocket/state/native
queue code and explicit fake hardware adapters. It requires the documented Qt
runtime and a free loopback port 5522; it covers correlated errors, cross-family
broadcasts, interrupted writes without replay, capability failures, persistence
failure and restart/readback. Browser scenarios and Qt Quick tests retain their
focused controlled-response coverage. Matching Qt/KDE component tests are a
separate required CI job; a substituted shell boundary is not a desktop session. Linux cloud checks can validate protocol behavior and package startup
without proving physical fan, RAPL, WMI, or XTU operation.

A release still needs recorded manual evidence for supported devices and desktop
sessions: Plasma installation/upgrade, panel/tray/desktop presentation, recovery
from a service restart, simultaneous web UI and Plasma widget changes, BIOS handoff on shutdown,
and real fan/power behavior on the target Linux/Windows systems. Build success,
mocked FFI tests, and a headless QML test are not substitutes for those checks.
See [PORTING_REVIEW.md](../PORTING_REVIEW.md) for the repository's validation scope.

[Back to top](#contents)
