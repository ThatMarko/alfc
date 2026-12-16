# ALFC WebSocket protocol

The current server emits protocol **1.1**. This document describes the wire
contract implemented by
[types.ts](https://github.com/ThatMarko/alfc/blob/master/common/types.ts),
[protocol.ts](https://github.com/ThatMarko/alfc/blob/master/common/protocol.ts),
[validation.ts](https://github.com/ThatMarko/alfc/blob/master/common/validation.ts),
and the
[server handlers](https://github.com/ThatMarko/alfc/blob/master/server/websocket/index.ts).
Client and platform support is
listed in [COMPATIBILITY.md](COMPATIBILITY.md). This document is the normative
wire reference; the compatibility matrix and platform guides summarize client
and platform differences.

## Contents

- [Connection lifecycle](#connection-lifecycle)
- [Protocol versions and correlation](#protocol-versions-and-correlation)
- [Message envelope](#message-envelope)
- [Writing a compatible raw client](#writing-a-compatible-raw-client)
- [Client messages](#client-messages)
- [Ordering, state, and persistence](#ordering-state-and-persistence)
- [State snapshot schema](#state-snapshot-schema)
- [Server messages and errors](#server-messages-and-errors)
- [Server-side timeouts and operation deadlines](#server-side-timeouts-and-operation-deadlines)
- [Close codes and reconnection guidance](#close-codes-and-reconnection-guidance)
- [Telemetry and runtime capability changes](#telemetry-and-runtime-capability-changes)
- [Security boundary](#security-boundary)

[Back to top](#contents)

## Connection lifecycle

The production HTTP UI and `/ws` endpoint share port **5522**. During development,
Vite serves the web UI on port 3000 and connects to the backend on 5522. The backend binds
`127.0.0.1` and `::1` explicitly; IPv6 is optional when the operating system does
not support it. It never binds a wildcard address. Supported endpoint forms are:

- `ws://localhost:5522/ws`
- `ws://127.0.0.1:5522/ws`
- `ws://[::1]:5522/ws`, when IPv6 is available

The backend reserves its loopback listeners before initializing hardware. A
port conflict therefore rejects a second start before it can change the running
controller's hardware state. Until initialization finishes, HTTP requests and
WebSocket upgrade attempts receive HTTP `503 Service Unavailable` and no state
snapshot. Clients can reconnect after startup completes.

`/ws/` is an equivalent trailing-slash alias on each listener. Both paths use
the same GET and Origin checks. Other suffixes and prefixed paths are not endpoints.
The shipped web UI connects by plain WebSocket to its page's hostname on port 5522. HTTPS, alternate ports, and proxy prefixes are not supported web deployments;
remote exposure remains unsupported.

Both listeners share one state and request queue. A mutation from either address
broadcasts the same state to clients on both. Each connection immediately receives
a full `state` snapshot and is subscribed to subsequent state updates.

Send `{"kind":"registeractivitysocket"}` once per connection to subscribe to
`fancontrolactivity`. Registration has no acknowledgement and bypasses the
hardware queue, including when that queue is full. Reconnecting creates a new
connection: subscribe again and use its new initial state.
The web and Plasma clients retire an open connection if it supplies no validated
initial snapshot within ten seconds. Plasma and Omarchy also bound the preceding
WebSocket handshake phase to ten seconds. These readiness deadlines are separate
from telemetry freshness and never authorize replaying a command.

Bun sends WebSocket protocol pings automatically (`sendPings: true`); the idle
timeout is 120 seconds. Browser WebSocket implementations answer those protocol
pings. ALFC also accepts a plain text `ping` message and answers plain text `pong`.
The Plasma client and optional Omarchy status module use this application
heartbeat every 25 seconds, with a 60-second response watchdog. The Omarchy
module is read-only and opens the existing web UI for mutations; it adds no
HTTP status endpoint or privileged controller. Heartbeats bypass the hardware queue.

Incoming messages are limited to **64 KiB**. Connections reaching **1 MiB** of outbound
backpressure are terminated. The application checks buffered bytes around direct
replies and native broadcasts, and after Bun flushes corked output; Bun's own
backpressure limit remains enabled. A direct reply dropped on an open connection
also terminates that connection so its client reconnects for a fresh snapshot.
Backpressured replies are already queued and are never resent. At most **64**
queued or executing JSON hardware/config
requests are admitted across all connections, at most **4** pending per
connection, and at most **16** connections at once (a 17th connection is closed
with code 1013). An excess request receives `BUSY`;
subscription and heartbeat traffic remain available.

Requests may use text frames or UTF-8 binary frames. Invalid UTF-8 binary input
receives `INVALID_JSON` before any work is admitted; it is never decoded using
replacement characters. Responses and pushes use text frames.

[Back to top](#contents)

## Protocol versions and correlation

Current shipped clients require **1.1 or a later minor version of major 1**.
Protocol 1.0 lacks the `requestId` echo needed to safely match concurrent commands
and is rejected by current client guards. Version strings must match the complete
`1.<minor>` form; whitespace, trailing newlines, and extra version components are
invalid. Future minor versions may add optional fields; clients ignore unknown
fields. A major change requires an explicit compatibility plan and an updated
version, implementation, tests, and both protocol documents.

The 1.1 server still accepts requests without `requestId` for older/custom local
clients. Such clients must obey the current payload and method validation rules.
This does not make current clients compatible with a 1.0 server.

[Back to top](#contents)

## Message envelope

A native GPU-boost request illustrates the complete envelope:

```json
{
  "kind": "set",
  "methodId": "129",
  "methodName": "SetAIBoostStatus",
  "requestId": "my-client-42",
  "data": { "Data": 1 }
}
```

`kind` identifies the operation. For `get` and `set`, `methodId` is the firmware
opcode, not a request identifier; it accepts decimal or `0x` hexadecimal notation.
`methodName` must identify the same method in the shared
[MOF catalog](https://github.com/ThatMarko/alfc/blob/master/common/methods.ts).
Both fields are required for these native operations.
For configuration and subscription messages they are optional metadata.

`requestId` is optional in the server envelope. Current clients generate a unique
ID per request and match only that request's response. The server echoes string
`methodId`, `methodName`, and `requestId` fields in `success` and `error` messages.
Other request properties are not reflected. Server pushes contain no request
metadata. Clients must reject pending operations on timeout/disconnect and must
not replay a write after reconnecting: a lost acknowledgement does not prove that
hardware rejected the original write.
Current web and Plasma clients align on a 60-second client-side request timeout
to tolerate serialized native hardware writes without premature widget timeouts.
Current web and Plasma clients ignore replies with non-string `methodId` or
`methodName` metadata, or an `error` without string `data`; malformed replies do
not settle a pending request. Omitted optional method metadata remains valid.

[Back to top](#contents)

## Writing a compatible raw client

A minimal local client can follow this sequence:

1. Connect to a supported loopback `/ws` URL and wait for a `state` snapshot that
   passes the protocol 1.1/1.x guards within ten seconds. Do not send writes
   before that validated snapshot arrives.
2. Send `{"kind":"registeractivitysocket"}` if telemetry is needed. It has no
   acknowledgement; subscribe again after every reconnect.
3. Generate a unique, non-empty `requestId` for every request and match only
   replies carrying the same string `requestId`. Validate the reply envelope:
   optional `methodId`, `methodName`, and `requestId` metadata must be strings,
   and `error.data` must be a string. Malformed replies do not settle a pending
   operation.
4. Apply a 60-second client timeout. On timeout, disconnect, or missing or
   mismatched correlation metadata, mark the operation unconfirmed and never
   replay a hardware write after reconnecting.
5. Respect capability state: an explicit `false` capability produces
   `UNSUPPORTED_FEATURE`, and `restartRequired: true` asks for a service restart
   before retrying the failed channel.

For example, setting the stored fixed preset and reading the CPU fan duty:

```json
{ "kind": "fixedpercentage", "data": 63, "requestId": "client-1" }
```

A matching reply carries the same correlation metadata and echoed value:

```json
{ "kind": "success", "requestId": "client-1", "data": 63 }
```

```json
{
  "kind": "get",
  "methodId": "70",
  "methodName": "GetCPUFanDuty",
  "requestId": "client-2"
}
```

The `get` result is a JSON number when safe, or an exact decimal string for
wide packed outputs; preserve strings unchanged. See
[Server messages and errors](#server-messages-and-errors) for error codes.

[Back to top](#contents)

## Client messages

| `kind`                   | Required `data`                        | Behavior                                                                                                                                                      |
| ------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registeractivitysocket` | None                                   | Subscribe this connection to telemetry; no response.                                                                                                          |
| `fixedpercentage`        | Integer `0..100`                       | Store the fixed percentage. In fixed mode, apply both fan writes before committing the value. In automatic mode, store it for the next fixed-mode activation. |
| `dofixedspeed`           | Boolean                                | `true` applies the stored fixed percentage before committing the mode. `false` resumes the existing curve loop from the confirmed current speed.              |
| `fantable`               | `{ "cpu": FanTable, "gpu": FanTable }` | Store both validated curves. The next automatic cycle uses their target at the measured temperature.                                                          |
| `tune`                   | `{ "pl1": number, "pl2": number }`     | Apply integer watt limits PL1 `15..115` and PL2 `15..150`, with PL1 no higher than PL2, through the native backend, then commit both settings on success.     |
| `get`                    | Optional `Args`                        | Read a validated catalog method. Methods with inputs require their complete argument map.                                                                     |
| `set`                    | `Args`                                 | Write a validated catalog method. GPU boost additionally updates `state.gpuBoost`; other diagnostic setters have no corresponding persisted State field.      |

All configuration mutations require the relevant capability to be available.
Current servers explicitly report the capability booleans after native
initialization; an explicit `false` produces `UNSUPPORTED_FEATURE`.

The Windows CPUOC/Intel XTU adapter is an **unsupported prototype**. Standard
release archives do not include `CPUOC.dll` or proprietary XTU SDK dependencies.
An experimental build/publication requires a separately validated legacy SDK
dependency closure and explicit opt-in; the existence of the `tune` message does
not establish Windows CPU-tuning support. Linux RAPL tuning is a separate backend.
See [PORTING_REVIEW.md](../PORTING_REVIEW.md) for the Windows gate and limitations.

A `FanTable` is a non-empty array of `[temperature, percentage]` pairs. Both
numbers must be finite; temperatures are `0..90` degrees Celsius and strictly
ascending, and percentages are `0..100` and must not decrease as temperature
rises. Fractions are valid. A table holds at most 16 entries, and its last
entry must reach at least 85% fan speed by 90°C, so the curve can always cool
a hot machine. Selection is stepwise: choose the last row whose temperature
threshold is at or below the measured temperature; if the measured temperature
is below the first threshold, choose the first row. For example,
`[[40,15],[83,50],[88,100]]` selects `15%` below 83°C (including below 40°C),
`50%` from 83°C up to but not including 88°C, and `100%` at 88°C and above. The
higher CPU/GPU target commands both fans because the heat pipes are shared.

Native `Args` must contain exactly the documented input names, without missing or
extra keys. Values must be integers fitting the declared input type: every current catalog
input is `uint8` (`0..255`). `uint16` (`0..65535`) appears only on output
declarations, and the catalog parser rejects `uint16` inputs. The server orders inputs by the catalog signature
so Linux positional packing and Windows named arguments agree. Supplying an
opcode/name mismatch, whitespace in an opcode, or an unknown method is invalid.
`SetAIBoostStatus` additionally requires `Data` to be `0` or `1` and GPU-boost
availability.

The Linux native input transport packs at most eight `uint8` fields into one
64-bit ACPI integer. Wider signatures fail before a firmware call; this does not
limit wide buffer outputs or Windows named arguments. The raw ten-byte
`SetDeepFan` setter is already blocked by managed fan ownership independently.

Raw setters listed in `managedFanMethods` are rejected with
`MANAGED_FAN_CONTROL`: they would bypass the authoritative fan controller. This
includes direct fan duty/speed, automatic/fixed/step mode, deep-fan curves, fan
indices, super-quiet mode, fan adjustment, and fan-off commands. Use the managed
percentage, mode, and curve messages instead. Other catalog diagnostics remain
available in the web Raw UI; the Plasma widget exposes the primary managed
controls rather than the raw catalog.

[Back to top](#contents)

## Ordering, state, and persistence

Admitted requests are serialized across both listeners and every client. For an
immediate hardware operation, configuration state changes only after the native
backend reports success. A mode change, stored inactive percentage, or curve
change can be acknowledged before a later control cycle changes physical output;
its acknowledgement confirms the configuration. Telemetry identifies the last
successfully acknowledged paired fan command, not a measured physical output.

For a successful configuration change the server saves, broadcasts `state`, and
then acknowledges the request. Production saves serialize captured snapshots to
`<configured config path>.tmp` (by default `alfc.config.json.tmp`) and rename
that file over the config path. This avoids interleaved temporary-file writes
and partial JSON replacement. POSIX permission
bits are preserved when replacing an existing file; missing settings use mode
`0600`. The temporary file receives that mode before settings are written.
A leftover staging entry is removed by name and recreated exclusively with
`O_CREAT | O_EXCL | O_NOFOLLOW`, so a symlink or hard link at the staging path
never redirects the save or changes its target. A directory at the staging path
still rejects the save with `PERSISTENCE_ERROR`; fixing the staging path permits
a later save to recover.
Windows uses its ordinary writable/read-only semantics; this does not preserve
or manage Windows ACLs. Atomic replacement does not
promise persistence across sudden power loss. Development mode intentionally
keeps changes in memory and does not write the config file. Uncompiled source
loads the repository-root config, including when `NODE_ENV=production` enables
persistence. A compiled executable loads/saves the config beside that executable;
production source mode never redirects config to the Bun installation directory.
Setting a non-empty `ALFC_CONFIG_PATH` environment variable overrides the default
config path (for example `/etc/alfc/alfc.config.json` in the Arch package).

If a file save fails after the configuration becomes active, the active state is
still broadcast and the caller receives `PERSISTENCE_ERROR`. The server does not
claim to have reverted hardware. A failed native operation does not commit the
new configuration; partial hardware writes may still require recovery, so clients
must not infer physical rollback from an error response.

The configuration loader uses the same curve, fixed-percentage, and power-limit
constraints. An absent, unparseable, or non-object file selects the complete
defaults: CPU `[[40,15],[83,50],[88,100]]`, GPU `[[40,15],[78,50],[83,100]]`,
automatic mode, 50% stored fixed speed, GPU boost enabled, PL1 37 W, and PL2
106 W. A parseable object preserves valid fields and resets only invalid or
missing fields (PL1 and PL2 reset together when either is invalid). Only these
settings are loaded/saved. `protocolVersion`, capability flags, `restartRequired`,
and unknown properties cannot be injected through a config file.

[Back to top](#contents)

## State snapshot schema

A `state` snapshot is a complete replacement of the client's settings view.
Only the seven setting fields are persisted; runtime capability fields are
recomputed at startup and are never loaded from `alfc.config.json`.

| Field                   | JSON type                   | Persisted default                | Runtime notes                                                                         |
| ----------------------- | --------------------------- | -------------------------------- | ------------------------------------------------------------------------------------- |
| `protocolVersion`       | string                      | runtime-only: `"1.1"`            | Current clients require major 1, minor at least 1.                                    |
| `cpuFanTable`           | array of `[number, number]` | `[[40,15],[83,50],[88,100]]`     | Validated curve; see [Client messages](#client-messages).                             |
| `gpuFanTable`           | array of `[number, number]` | `[[40,15],[78,50],[83,100]]`     | Same curve constraints.                                                               |
| `doFixedSpeed`          | boolean                     | `false`                          | `true` fixed mode, `false` automatic.                                                 |
| `fixedPercentage`       | integer                     | `50`                             | Stored fixed preset, `0..100`.                                                        |
| `gpuBoost`              | boolean                     | `true`                           | Updates after a successful `SetAIBoostStatus` set.                                    |
| `pl1`                   | integer                     | `37`                             | Watts, `15..115`, no higher than `pl2`.                                               |
| `pl2`                   | integer                     | `106`                            | Watts, `15..150`, no lower than `pl1`.                                                |
| `isFanControlAvailable` | boolean                     | runtime-only                     | Missing capability flags keep legacy semantics; explicit `false` disables fan writes. |
| `isCpuTuningAvailable`  | boolean                     | runtime-only                     | CPU tuning requires explicit `true`.                                                  |
| `isGpuBoostAvailable`   | boolean                     | runtime-only                     | GPU boost requires explicit `true`.                                                   |
| `restartRequired`       | boolean                     | runtime-only, omitted or `false` | `true` after a permanent native channel failure; unaffected features keep working.    |

Unknown optional fields are ignored by current clients. Capability and restart
fields cannot be injected through the configuration file. See
[COMPATIBILITY.md](COMPATIBILITY.md#capability-dependent-behavior) for legacy
client behavior.

[Back to top](#contents)

## Server messages and errors

| `kind`               | `data`                                                                | Meaning                                                                      |
| -------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `state`              | Full `State`                                                          | Initial snapshot, active configuration update, or runtime capability change. |
| `success`            | Native result for `get`; otherwise the request's `data`, when present | The correlated operation completed. Subscription has no success response.    |
| `error`              | String `CODE: detail`                                                 | The correlated request failed or was rejected.                               |
| `fancontrolactivity` | `FanControlActivity`                                                  | Telemetry for subscribed connections, including fixed mode.                  |

| Error code            | Trigger                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_JSON`        | The message is invalid UTF-8 binary input or cannot be parsed as JSON.                                                                                                      |
| `UNKNOWN_KIND`        | Missing or unsupported operation kind.                                                                                                                                      |
| `MISSING_DATA`        | A required `data` value is absent or `null`.                                                                                                                                |
| `INVALID_PAYLOAD`     | Wrong shape, invalid curve/signature, opcode/name mismatch, or invalid GPU-boost value.                                                                                     |
| `INVALID_RANGE`       | Invalid fixed percentage, malformed `tune` payload, or out-of-range/invalid CPU watt limits (PL1/PL2 bounds and ordering).                                                  |
| `UNSUPPORTED_FEATURE` | The relevant capability is explicitly unavailable.                                                                                                                          |
| `ACPI_ERROR`          | A native `get` returns a non-finite numeric result, including Linux read failure.                                                                                           |
| `MANAGED_FAN_CONTROL` | A raw setter attempts to bypass managed fan control.                                                                                                                        |
| `BUSY`                | The shared 64-request capacity or the per-connection 4-pending-request limit has been reached.                                                                              |
| `SHUTTING_DOWN`       | New or queued work is rejected during shutdown.                                                                                                                             |
| `PERSISTENCE_ERROR`   | The configuration is active but its file save failed.                                                                                                                       |
| `RESTART_REQUIRED`    | A native channel failed permanently and cannot safely accept another call.                                                                                                  |
| `INTERNAL_ERROR`      | Other thrown native/handler failures, including timed native operations; new configuration was not committed. Manual fan-write timeouts preserve a safe unconfirmed detail. |

For example:

```json
{
  "kind": "error",
  "requestId": "my-client-42",
  "data": "PERSISTENCE_ERROR: Configuration is active but could not be saved"
}
```

Malformed UTF-8 or JSON cannot provide trusted correlation metadata. Valid JSON requests
retain their string metadata in error responses, including shutdown rejection.

A `get` returns an ordinary JSON number within `Number.MAX_SAFE_INTEGER`, or an
exact decimal string for larger packed results such as the ten-byte `GetDeepFan`
response. Preserve that string; converting it to a JavaScript number loses
precision. Both platforms pack output in declared parameter order and widths.
The web Raw UI displays the exact value and hexadecimal form.

[Back to top](#contents)

## Server-side timeouts and operation deadlines

The client's 60-second request timeout is not the only deadline. The server
bounds individual native operations so a stuck call cannot hold the shared
queue indefinitely:

| Operation                                                                                   | Server wait                     | Result on timeout                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Raw `get`, `set`, and `tune` native calls                                                   | 6 seconds (`RAW_CALL_WAIT_MS`)  | Logs a timeout warning, rejects the handler, and returns `INTERNAL_ERROR` unless a permanent channel failure maps to `RESTART_REQUIRED`; the timed-out handler commits no configuration state.                         |
| Manual fixed-percentage fan write (`fixedpercentage` in fixed mode or `dofixedspeed: true`) | 5 seconds (`MANUAL_WRITE_WAIT`) | Marks output unconfirmed (`appliedSpeed: null`) and returns `INTERNAL_ERROR: Manual fan write timed out; output is unconfirmed and the hardware write may still complete`; the requested state value is not committed. |
| Internal automatic/fixed cycle fan writes                                                   | 1 second                        | Marks the cycle output unconfirmed and continues later cycles; this deadline produces no direct request error.                                                                                                         |

A timeout rejects only the server's wait; it cannot cancel an operation already
executing in firmware, kernel ACPI, or a native driver. A timed-out write may
still complete later, and a later queued call may wait behind it in the native
queue. Clients must treat the result as unconfirmed, must not assume rollback,
and must not replay the write after reconnecting. State changes only after the
native operation reports success; a timeout therefore leaves the previous
configuration active and reports `INTERNAL_ERROR` (or `RESTART_REQUIRED`). An
expired manual write still queued behind a stalled native call is discarded
before it reaches hardware. At most two manual writes may remain unresolved at
once; further manual requests fail fast with `INTERNAL_ERROR: A previous fan
write is still unconfirmed; wait for it to complete before trying again` while
recovery telemetry and control cycles continue.

[Back to top](#contents)

## Close codes and reconnection guidance

The server uses standard WebSocket closures where the runtime supports them:

| Closure                                          | Cause                                                                                                                                             | Client handling                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `1013`                                           | More than 16 concurrent connections are attempted; the 17th is closed in `open`.                                                                  | Retry with bounded backoff; do not treat this as a hardware error.                                                  |
| `1011`                                           | A WebSocket socket error occurred while open.                                                                                                     | Reconnect for a fresh snapshot.                                                                                     |
| Closed or terminated without an application code | Server shutdown, a request or upgrade during shutdown, outbound backpressure above 1 MiB, a dropped direct reply, or an input frame above 64 KiB. | Mark pending writes unconfirmed, reconnect with bounded backoff, and wait for a fresh `state`; never replay writes. |

The HTTP layer separately rejects a busy or non-ready listener with `503`, a
wrong Origin or Host with `403`, and a wrong method with `405`; a fresh page load
during startup must be reloaded after readiness. Reconnection never restores a
pending request or guarantees that a timed-out hardware write did not occur.
See [Connection lifecycle](#connection-lifecycle) for the transport limits.

[Back to top](#contents)

## Telemetry and runtime capability changes

```ts
type FanControlActivity = {
  appliedSpeed: number | null;
  avgCPUTemp: number;
  avgGPUTemp: number;
  target: number;
  sensorFailure?: boolean;
};
```

The loop runs on a nominal two-second interval. Automatic mode averages three
CPU/GPU sample sets with 500 ms spacing; fixed mode collects one set per cycle.
Slow native calls can make ticks skip rather than overlap. Ramp-up uses each
eligible cycle; ramp-down waits 30 consecutive eligible cooling cycles. Normal
curve ramps move partway toward the target. Curve edits select the new target at
the measured temperature without resetting to the minimum.
Manual fan commands retire earlier ramp history, including a Fixed-to-Auto
transition completed entirely between sampling ticks. Automatic control resumes
from the last acknowledged paired output with a fresh cooling delay.

Automatic startup commands the highest configured target before the first sensor
collection. It retains that safe target through failed initial collections, then
applies the measured curve target immediately when a valid collection arrives.
The ordinary cooling delay starts after that first measured target. Fixed-mode
startup applies the user's stored fixed percentage, except fixed 0%, which fails
hot until the first healthy collection confirms non-critical temperatures.

`appliedSpeed` is the last requested percentage whose paired fan writes completed
successfully at the native interface. It is not tachometer feedback, actual RPM,
or proof that either fan is rotating at the requested duty. Raw `getRpm1` and
`getRpm2` diagnostics are separate from this telemetry. The value is `null` after
a failed, partial, or timed-out write; this is an unconfirmed command, not zero RPM.
A sensor failure in automatic mode commands the highest percentage anywhere in
either configured curve. Fixed mode retains its selected target and retries
unconfirmed writes even while sensors fail — except a fixed target of 0%,
which fails hot to the highest configured target (at least 80%) instead of
holding the fans stopped with unknown temperatures. At or above 95°C on either
sensor (on any individual valid sample), the controller latches full speed
immediately in both modes, overriding manual lower writes and holding through
sensor failures until healthy readings drop below 90°C.

On a failed collection, `sensorFailure: true` marks the temperatures as the last
successful averages, not fresh measurements. Until the first successful
collection of a run, no activity with invented temperatures is published. Clients
show waiting/stale telemetry instead. Absence of the optional `sensorFailure`
field means no explicit failure flag; it does not replace stale detection. The
web UI, Plasma widget, and Omarchy module each mark telemetry older than ten
seconds stale. When fan monitoring
is available, a missing first activity packet also becomes stale after ten
seconds. State broadcasts and pongs do not postpone that deadline; an explicit
fan-unavailable state suppresses it, and restored availability starts a new grace
period. Reconnection starts a new telemetry session.

A fatal native channel failure sets the affected capability flags to `false`,
latches runtime-only `restartRequired: true`, and broadcasts the snapshot. New
connections receive the same warning. On Windows, CPU tuning and WMI fan/GPU
operations use separate channels; one failed feature does not disable the other
channel. A Linux CPU-tuning rollback that cannot be verified also disables tuning
and requests a restart. Restart ALFC to retry a permanently failed channel.
A timeout cannot guarantee cancellation of an operation already executing in a
driver or firmware.

[Back to top](#contents)

## Security boundary

Browser upgrades require an `http` or `https` Origin on `localhost`, `127.0.0.1`,
or `[::1]` with port `5522` (or `5522`/`3000` in development mode). Origins
containing credentials, paths, queries, or fragments are rejected. Missing Origin
is allowed for native clients such as QML. Rejected Origins receive HTTP 403
before upgrade. `/ws` and `/ws/` require GET. Every request, including upgrades,
must also carry a loopback `Host` (`localhost`, `127.0.0.1`, or `[::1]`); a
foreign Host is rejected with HTTP 403, which blocks DNS-rebinding names that
resolve to the loopback address. A missing Host is allowed for non-browser
clients such as the Plasma widget.

This is a privileged local control interface. Loopback binding and the Origin
check restrict browser access; they are not authentication against another local
process. The native catalog and managed-command validation remain mandatory on
both operating systems.

Bun's limits and ping behavior are documented in the official
[WebSocket API](https://bun.com/docs/runtime/http/websockets); implementation-facing
API details also appear in the installed `bun-types/serve.d.ts` declarations.

[Back to top](#contents)
