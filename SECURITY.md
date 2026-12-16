# Security Policy

## Reporting a vulnerability

Please avoid public issues for security reports. Use GitHub's Security tab →
"Report a vulnerability" if private reporting is enabled, or email the
maintainer at <markox123@icloud.com> (also recorded in `package.json`). Private
GitHub reports are visible to maintainers and any collaborators they authorize;
they are not limited to one person.

Include the ALFC revision or release, installation method, OS, laptop model,
reproduction steps, relevant redacted logs, and whether exploitation requires
local access. Coordinate disclosure with the maintainer. Do not send device
credentials or unrelated personal information. Community-conduct reports use
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Version status

Current version status, the latest published release, and artifact-version
caveats are recorded in [CHANGELOG.md](CHANGELOG.md). PR #1 is merged into
`master`; package metadata names the next prerelease and does not announce a
stable release or a support SLA. Report mainline issues with a commit hash and
released issues with their exact tag; alpha artifacts can use different native
helpers and do not establish current behavior.

## Trust boundaries

- The elevated backend binds explicitly to `127.0.0.1:5522` and, when available,
  `[::1]:5522`. It does not bind wildcard or LAN addresses. An occupied IPv6
  port fails startup instead of silently leaving clients on different services.
  Both listeners are acquired before hardware initialization, so a duplicate
  launch that cannot bind does not take control or restore BIOS mode over the
  existing service. Requests receive HTTP 503 until initialization completes.
- WebSocket upgrades validate browser origins against loopback HTTP(S) hosts on
  port `5522` (`5522` or `3000` in development), and any supplied `Host` header
  must target a loopback host, which guards against DNS rebinding. Together they
  isolate ALFC from pages served by other local web servers on different ports.
  Requests without Origin or Host remain allowed for native clients. This check
  is not authentication: other local processes and local users can send commands.
  Other services hosted on allowed loopback origins are inside that trust boundary.
- HTTP serves local static frontend files and validates paths and methods.
  Asset containment checks resolve symlinks and Windows junctions against the
  real frontend root. The installed tree must still be protected against
  unprivileged modification; these checks do not protect concurrent replacement.
  Hardware changes use WebSocket commands, with bounded message size, queue,
  and backpressure. Raw diagnostics are powerful despite signature validation;
  managed fan setters are blocked to preserve controller ownership.
- Production configuration resides beside the executable (or at
  `ALFC_CONFIG_PATH`, as used by the Arch package). Protect its directory and
  binaries against unprivileged modification. Invalid field groups in a
  parseable configuration reset to safe defaults while independently valid groups
  are preserved (`pl1` and `pl2` reset together when either is invalid; see
  [CONFIGURATION.md](CONFIGURATION.md#loading-and-validation-rules));
  unreadable, unparseable, or non-object files use defaults. Validation bounds
  are not proof that those settings are appropriate for a particular laptop.
- Windows WMI executes native COM/FFI in a dedicated worker. Optional CPU tuning
  uses a separate worker. Workers isolate blocking calls and watchdog state;
  they are not privilege or memory-security sandboxes. NativeAOT libraries
  cannot safely be unloaded, and a timeout cannot cancel a hung driver call.
- Linux hardware access writes to `/proc/acpi/call` and Intel RAPL sysfs files.
  A hung firmware operation can outlive the JavaScript timeout. Shutdown makes
  a bounded best-effort attempt to restore BIOS control.

Remote exposure is unsupported. A proxy does not add protocol authentication;
any future remote-control feature needs an explicit authorization design.
See [the protocol security section](common/PROTOCOL.md#security-boundary) for wire-level
constraints and [PORTING_REVIEW.md](PORTING_REVIEW.md) for native limitations.

Message parsing, native memory/ABI handling, path traversal, unsafe loading or
persistence, and service installation permissions are in scope. Report upstream
Bun, WinSW, Qt, or driver issues here when ALFC exposes them; otherwise report
them upstream. Hardware/BIOS defects without an ALFC vulnerability need platform
vendor support. Development dependencies are audited with `bun audit`; build
and test tooling must not be exposed as a public service.
