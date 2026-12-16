# Errors, logs, and recovery

This reference maps the messages you can see in ALFC clients, wire errors, and
service logs to their likely causes and next actions. For everyday setup and
dashboard reading, see [OPERATIONS.md](OPERATIONS.md); for the exact wire
contract, see [common/PROTOCOL.md](common/PROTOCOL.md).

## Contents

- [Wire error codes](#wire-error-codes)
- [Dashboard and client states](#dashboard-and-client-states)
- [Log prefixes](#log-prefixes)
- [Where logs live](#where-logs-live)
- [Recovery steps](#recovery-steps)
- [Related guides](#related-guides)

## Wire error codes

Errors on the WebSocket use `CODE: detail` strings. They are correlated with the
request's `requestId` when the request carried one. Clients must treat a
disconnected or timed-out request as unconfirmed rather than replaying a write.

| Code                  | Trigger                                                                                                                                   | What to do                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `INVALID_JSON`        | Invalid UTF-8 binary input or JSON that cannot be parsed                                                                                  | Check the client or script; the server did not admit the message                                                        |
| `UNKNOWN_KIND`        | Missing or unsupported message `kind`                                                                                                     | Update the client to a protocol-compatible version                                                                      |
| `MISSING_DATA`        | A required `data` value is absent or `null`                                                                                               | Send the complete payload for that message kind                                                                         |
| `INVALID_PAYLOAD`     | Wrong shape, invalid curve or method signature, opcode/name mismatch, or invalid GPU-boost value                                          | Fix the request values or update client protocol guards                                                                 |
| `INVALID_RANGE`       | Invalid fixed percentage, malformed `tune` payload, or invalid/out-of-range CPU watt limits (including PL1/PL2 order)                     | Use the bounded values in [CONFIGURATION.md](CONFIGURATION.md#field-reference)                                          |
| `UNSUPPORTED_FEATURE` | The relevant capability is explicitly `false`                                                                                             | Check the capability state; fix the feature on the backend or restart after the hardware prerequisite is met            |
| `ACPI_ERROR`          | A native `get` returned a non-finite result, including Linux read failure                                                                 | Check the kernel/firmware path and logs for the failed read                                                             |
| `MANAGED_FAN_CONTROL` | A raw setter tried to bypass managed fan control                                                                                          | Use the managed mode, percentage, and curve messages instead                                                            |
| `BUSY`                | The shared 64-request capacity or the per-connection 4-pending-request limit was reached                                                  | Wait for pending work to finish and retry; do not replay a timed-out write blindly                                      |
| `SHUTTING_DOWN`       | New or queued work arrived during service shutdown                                                                                        | Wait for the service to finish stopping and reconnect after it starts                                                   |
| `PERSISTENCE_ERROR`   | The configuration is active, but writing the config file failed                                                                           | Check file/directory permissions and disk space; see [CONFIGURATION.md](CONFIGURATION.md#saving-and-atomic-replacement) |
| `RESTART_REQUIRED`    | A native channel failed permanently and cannot safely accept another call                                                                 | Restart the ALFC service to retry that channel; unaffected features keep working                                        |
| `INTERNAL_ERROR`      | Other native or handler failure, including a timed native operation; manual fan-write timeouts include explicit unconfirmed-output detail | Check the service log; a timed-out hardware write may still complete later and is not rolled back automatically         |

Detailed triggers and timeout deadlines are in
[common/PROTOCOL.md](common/PROTOCOL.md#server-messages-and-errors) and
[common/PROTOCOL.md](common/PROTOCOL.md#server-side-timeouts-and-operation-deadlines).

## Dashboard and client states

These states appear in the web UI, Plasma widget, or Omarchy module; not every
client displays every label.

| State or message                                        | Meaning                                                                                                                | Next action                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Connecting** / **Reconnecting**                       | No backend connection yet, or the connection dropped; the client keeps its last validated settings and disables writes | Wait for automatic retry, or start the service                                              |
| **Invalid response** / **Protocol error**               | The backend sent a snapshot or version the client cannot validate                                                      | Use matching service and client versions; protocol 1.1 within major 1 is required           |
| **Live**                                                | Telemetry is current                                                                                                   | No action                                                                                   |
| **Waiting for readings**                                | Connected, but no telemetry has arrived yet                                                                            | Normal for a few seconds after start                                                        |
| **Stale**                                               | No valid telemetry for ten seconds while monitoring is expected, including a missing first packet                      | Check the service log; restart if it persists                                               |
| **Sensor error**                                        | A temperature read failed; displayed temperatures are last-known values, not current measurements                      | Check the log and hardware/firmware; automatic mode fails hot                               |
| **Unconfirmed** / **Last applied command: Unconfirmed** | A paired fan write was not confirmed by firmware (`appliedSpeed: null`)                                                | Check the log; the next successful write clears it; do not assume the old speed             |
| **Unavailable**                                         | The backend could not start fan monitoring or the requested capability                                                 | See [OPERATIONS.md](OPERATIONS.md#diagnosing-an-unavailable-feature) and the platform guide |
| **Restart required**                                    | A native channel failed permanently while running                                                                      | Restart the ALFC service; unaffected features stay usable                                   |
| **Check settings** (Omarchy)                            | The inline `serverUrl` is invalid or not a supported loopback endpoint                                                 | Correct the module setting and reload the shell configuration                               |
| **PERSISTENCE_ERROR**                                   | The setting changed in memory, but the config file could not be saved                                                  | Fix permissions or the staging path; the displayed setting is still active                  |

A confirmed change means ALFC validated and applied any immediate hardware call
and saved the setting in production. It does not prove a fan physically reached
a speed; ALFC does not read RPM as telemetry.

## Log prefixes

Service log lines use bracketed component prefixes. The exact text after a
prefix is diagnostic detail; these prefixes are stable places to start:

| Prefix         | Typical meaning                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `[Server]`     | Permission check, listener startup, `Start finished`, shutdown progress, and BIOS handoff failures                          |
| `[State]`      | Config loading, invalid-field resets, corrupt/default fallback, and persistence warnings                                    |
| `[FanControl]` | Monitoring start/stop, sampling failures, manual/internal write timeouts, reinitialization, and restore attempts            |
| `[Native]`     | Native initialization, capability results, GPU boost setup, Windows WMI/CPU worker state, and channel failures              |
| `[ACPI]`       | Linux `acpi_call` and hardware method dispatch/readback diagnostics                                                         |
| `[WebSocket]`  | Client connect/disconnect, Origin/host rejection, invalid messages, queue pressure, socket errors, and native call timeouts |

Native call timeouts are bounded by the server (6 seconds for raw `get`/`set`/
`tune`, 5 seconds for manual fan writes, 1 second for internal cycle writes) and
cannot cancel a hung kernel or firmware call. See the protocol deadline section
linked above.

## Where logs live

| How ALFC runs                  | Where output goes                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux systemd service          | `journalctl -u alfc -f`; status with `systemctl status alfc`                                                                                  |
| Linux OpenRC service           | Not captured to a file; stop the service and run `sudo /opt/alfc/run.sh` (manual install) or the release directory's `run.sh`                 |
| Windows service                | `alfc-service.out.log`, `alfc-service.err.log` (rotated at 10 MiB, eight rolled files kept), and `alfc-service.wrapper.log` beside `alfc.exe` |
| `run.sh`, `run.bat`, or source | The terminal or console window                                                                                                                |

For the Windows PowerShell log example and log locations, see
[WINDOWS.md](WINDOWS.md#logs). Platform-specific troubleshooting lives in
[LINUX.md](LINUX.md#troubleshooting) and [WINDOWS.md](WINDOWS.md#troubleshooting).

## Recovery steps

1. **Readiness `503` on a fresh page load:** wait for `[Server] Start finished`
   in the log, then reload the page. Already-loaded clients retry their own
   WebSocket connections.
2. **Stale telemetry or sensor failure:** confirm fan monitoring is available,
   inspect the log for failed reads, and restart the service if the channel is
   wedged. Automatic mode fails hot on sensor failure; fixed 0% also fails hot.
3. **Unconfirmed output:** do not assume the previous percentage remains in
   effect. Check the log; a successful later write clears the flag.
4. **`PERSISTENCE_ERROR`:** verify the config file's directory and staging path
   permissions or remove a blocking directory at `<config path>.tmp`. The active
   setting is already in memory; fix the path before relying on it after a
   restart.
5. **`RESTART_REQUIRED`:** restart the service. A permanently failed native
   channel is not retried in-process; unaffected capabilities remain usable.
6. **Fans remain at a fixed speed after stopping:** look for
   `Failed to restore fan control on exit` in the log, start ALFC again, and
   stop it normally so both BIOS restore commands can run. A hung firmware call
   or forced process termination can prevent the handoff.
7. **Invalid or legacy config:** compare the logged reset fields with
   [CONFIGURATION.md](CONFIGURATION.md); keep a backup before editing, and stop
   the service first.

## Related guides

- [OPERATIONS.md](OPERATIONS.md) — configuration, healthy start, dashboard,
  troubleshooting table
- [CONFIGURATION.md](CONFIGURATION.md) — field reference, saves, backup and
  restore
- [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md) — checksum and rollback checks
- [ARCHITECTURE.md](ARCHITECTURE.md#trust-boundary) — trust boundary and
  protocol behavior
