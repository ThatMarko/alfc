# Merged-mainline maintenance evidence

## Contents

- [Revision and publication state](#revision-and-publication-state)
- [Pass summary and scope](#pass-summary-and-scope)
- [Toolchain decision](#toolchain-decision)
- [Findings ledger](#findings-ledger)
- [Reproducible validation boundaries](#reproducible-validation-boundaries)
- [Manual release gates](#manual-release-gates)
- [First maintenance pass automated execution](#first-maintenance-pass-automated-execution)
- [Second deep pass](#second-deep-pass)
- [Third peer review](#third-peer-review)
- [Fourth bug-hunting pass](#fourth-bug-hunting-pass)
- [Installation, removal, services and persistence review](#installation-removal-services-and-persistence-review)
- [Complete tracked-file reading](#complete-tracked-file-reading)

## Revision and publication state

The 2026-10-15 review started from a clean checkout of remote default branch
`master`, commit `79791f67b7c544b9a9f61e168a88bce5f22fc085`. Remote HEAD was
queried and fetched before implementation. PR #1 is merged. The pre-merge
`ee6ae26` results in [PORTING_REVIEW.md](PORTING_REVIEW.md) remain historical.

GitHub release metadata and remote tags were checked separately. The latest
published release was `v2.0.0-alpha.7`, explicitly a prerelease from before the
merge; alpha.5 and alpha.6 draft records also exist. There is no published stable
2.0.0 release. The official AUR RPC query for `alfc-bin` returned zero results in the
2026-11-06 lookup recorded in [the AUR publication check](aur/README.md); the
checked-in recipe remains a development template. This review does not publish it. No release tags, drafts, or public assets are changed
by this maintenance work.

[Back to top](#contents)

## Pass summary and scope

This document is a historical evidence ledger for review passes recorded
between 2026-10-15 and 2026-10-18. Commit IDs, file counts, line counts, and
test counts in each section are snapshots at those starting revisions, not
current-HEAD measurements. Current behavior is specified by
[ARCHITECTURE.md](ARCHITECTURE.md), [OPERATIONS.md](OPERATIONS.md),
[common/PROTOCOL.md](common/PROTOCOL.md), and
[common/COMPATIBILITY.md](common/COMPATIBILITY.md); current release state is in
[ROADMAP.md](ROADMAP.md) and [RELEASING.md](RELEASING.md).

| Pass                                                         | Starting revision | Recorded automated snapshot                                 | Details                                                                      |
| ------------------------------------------------------------ | ----------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| First maintenance pass                                       | `79791f67`        | 343 tests / 25 Vitest files; 18 Chromium scenarios          | [First maintenance pass](#first-maintenance-pass-automated-execution)        |
| Second deep pass                                             | `81172b8f`        | 359 tests / 26 files; 19 Chromium scenarios                 | [Second deep pass](#second-deep-pass)                                        |
| Third peer review (2026-10-16)                               | `432cba5e`        | 366 tests / 27 files; 22 Chromium scenarios                 | [Third peer review](#third-peer-review)                                      |
| Fourth bug-hunting pass (2026-10-17)                         | `3b3123c9`        | 387 tests / 27 files; 22 Chromium scenarios                 | [Fourth bug-hunting pass](#fourth-bug-hunting-pass)                          |
| Installation, removal, services and persistence (2026-10-18) | `a45a875f`        | 428 tests / 30 files; 22 Chromium scenarios                 | [Installation review](#installation-removal-services-and-persistence-review) |
| Complete tracked-file reading (2026-10-18)                   | `4a68de5d`        | 432 tests / 30 files; 224 tracked files / 31,285 text lines | [Complete tracked-file reading](#complete-tracked-file-reading)              |

[Back to top](#contents)

## Toolchain decision

During this 2026-10-15 review, the official [Node release index](https://nodejs.org/dist/index.json)
listed 24.22.0 as Krypton LTS and 26.12.0 as Current. CI tests 24.22.0; the supported
engine stays `^24.11.0`. Bun 1.4.3 was the package-manager/runtime pin at that
revision (subsequently bumped to Bun 1.4.5 in `package.json` and workflows).
Packaged servers embed Bun and do not need either development runtime installed.

TypeScript remains 6.0.3: typescript-eslint 8.71.2 declares
`>=4.8.4 <6.1.0`, and the TypeScript 7 native compiler does not provide the
legacy compiler API expected by the parser. This is a current toolchain
compatibility constraint, not an assumption that every future compiler is unsafe.
Registry metadata and installed manifests supply the exact peer requirements.

Vitest 5.0.5 fixes cleanup and worker-error handling relevant to the lifecycle
fixtures; [its release notes](https://github.com/vitest-dev/vitest/releases/tag/v5.0.5)
explain the patch. React ESLint 5.27.2 includes cleanup detection corrections;
see the [upstream changelog](https://github.com/Rel1cx/eslint-react/blob/main/CHANGELOG.md).
No engine/peer checks or advisories are suppressed.

[Back to top](#contents)

## Findings ledger

| Finding                              | Reproduction and result                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stale mainline guidance              | Root instructions, README, roadmap, security and protocol links still described PR #1 as under review. Updated mainline instructions; preserved historical audit hashes and failures.                                                                                                                                                                           |
| Foreign Linux installation ownership | Isolated systemd/OpenRC removal with a foreign launcher symlink still stopped/disabled the service and deleted files. Removal now rejects before those mutations; regression exercises both init systems.                                                                                                                                                       |
| Web curve deletion focus             | Removing the focused row button lost keyboard position in Chromium. The regression failed before the fix; focus now moves to the next remaining temperature field, or the preceding row at the end.                                                                                                                                                             |
| ACPI hexadecimal dispatch            | The native adapter accepted uppercase `0X` IDs, but upstream `acpi_call` recognizes lowercase `0x` and otherwise uses decimal parsing. Getter/setter regression failed before normalization and passed after it.                                                                                                                                                |
| Desktop resource permissions         | Isolated install under `umask 077` left optional desktop resources unreadable to the desktop user. Installation now normalizes owned resource/script permissions while preserving existing configuration.                                                                                                                                                       |
| Plasma authoritative-field drafts    | A dirty fixed-percentage field stayed at 63 after the backend changed that same authoritative field to 72. Per-field tracking now refreshes changed fields, including focused inputs, while preserving unrelated drafts.                                                                                                                                        |
| Plasma editor keyboard focus         | Removing a focused curve row lost focus in the original QML. Deferred focus now selects the next remaining temperature field; insertion also focuses its new point.                                                                                                                                                                                             |
| Omarchy endpoint changes             | A QML binding-order race could leave a retry pending after an invalid endpoint change. The transport revalidates the endpoint directly before reconnecting or opening a socket.                                                                                                                                                                                 |
| Integration platform boundary        | The test entrypoint replaced Linux adapters only. It now rejects other platforms before any native initialization; a simulated Windows execution verifies the early failure.                                                                                                                                                                                    |
| Qt integration teardown              | Final rerun exposed a child requiring forced termination. Replaced cross-thread stdin/quit with a GUI-thread notifier and explicit QML-engine destruction; retained natural-exit assertions and original error diagnostics. The two scenarios then passed ten consecutive repetitions (20 executions).                                                          |
| Cloud runtime and preview setup      | The cloud checkout initially exposed Bun 1.4.0 and its setup lacked a version preflight. Tracked setup/run/check now validate exact tested pins; stale Bun/Node negative controls fail clearly. The preview serves Vite as a normal user, with the elevated backend started separately.                                                                         |
| Installed AUR documentation          | Archive documentation passed, but the actual AUR staging function placed runtime sources elsewhere than the docs. Two new Omarchy source links were therefore missing in installed docs. They now link to merged-mainline source; the real staged AUR documentation is checked separately.                                                                      |
| Required CI root setup               | The first real component CI run failed before installing Qt because its minimal chroot had no `/proc` backing `/dev/fd`. Setup now mounts and reliably unmounts that process filesystem, and reads the package manifest through a pipeline; component failures remain fatal.                                                                                    |
| Windows token fixture startup        | A rerun timed out at 15.006 seconds after a previous 12.591-second pass during broader runner slowdown. Independent reference/Bun probes now run concurrently with individual 20-second process deadlines, sibling cancellation and labelled failures. Exact boolean token equivalence remains required; the outer 25-second budget allows bounded diagnostics. |
| Standalone widget notice             | The standalone `.plasmoid` zip included only the applet tree, while the project copyright/permission notice lived outside it. The installable tree now carries an unchanged copy of the MIT notice, so both standalone and full archives retain it.                                                                                                             |
| Missing required component tier      | Qt-only jobs legitimately omitted Plasma editor cases. Added a separate matching distro component tier; Qt-only optional skips remain distinct from installed-plugin failures.                                                                                                                                                                                  |

The web review did not reproduce suspected loss of unrelated drafts or unsafe
writes after reconnect: existing snapshot/readiness separation and correlation
checks remain correct. The RAPL review confirmed disabled-zone and rollback
coverage; no change was needed to that contract. Tests now also execute the
permission gate before native/listener traps in both source and compiled builds,
with a granted-token negative control proving the fixture reaches initialization.
Existing correct behavior is retained. No physical fan,
thermal, battery, power, or latency claim follows from fixture execution.

[Back to top](#contents)

## Reproducible validation boundaries

- JavaScript unit and native-adapter fixtures test validation, queueing, failure
  recovery and persistence with controlled hardware boundaries.
- Chromium protocol scenarios use controlled sockets; the separate cross-client
  harness exercises real production handlers and clients against fake hardware.
- Qt-only protocol/connection tests do not establish Plasma component loading.
  The required distro tier uses matching Qt and KDE components and an explicit
  standalone shell boundary where necessary; it is not a running Plasma session.
- Omarchy support targets the verified stable release and its QML module API;
  the actual Hyprland/Quickshell desktop and laptop firmware remain manual gates.
- Portable packing, managed SDK-substitute checks and Windows MSVC/COM CI prove
  different properties. None establishes a supported CPUOC deployment.

Run `python3 tools/check_docs.py` for source local links/heading anchors, or pass
an extracted release directory to validate packaged Markdown paths. The checker
ignores remote URL availability and fenced placeholder examples. Source links in
the protocol point to the merged default branch.

[Back to top](#contents)

## Manual release gates

Record the revision, laptop model, firmware, kernel/OS, drivers and desktop
versions with each result:

1. Confirm fan temperature reads, paired writes, supported GPU boost, and RAPL
   application/readback/rollback on the target machines. Verify disabled RAPL
   zones remain disabled. Actual RPM and CPU consumption need measurements.
2. Verify fresh installation, preserved-config upgrade, stop/restart failure,
   removal and explicit purge in disposable target OS installations, including
   real Windows UAC, SCM, WinSW and BIOS handoff during shutdown.
3. Run the full Plasma applet in panel, tray and desktop contexts at narrow
   widths and scaled displays. Exercise keyboard focus, long translated text,
   simultaneous web changes, service restart and destruction/recreation.
4. Run the Omarchy module in its actual supported shell: absent backend at
   login, late startup, restart, suspend/resume, bar reload, repeated install,
   uninstall with unrelated user files, multiple clients and local UI launch.
5. Inspect the exact final archives and digests before any separately authorized
   release or AUR submission. Standard Windows archives must exclude CPUOC/SDK.

[Back to top](#contents)

## First maintenance pass automated execution

The following were executed during this review, rather than copied from the
pre-merge baseline:

- Frozen installation and live Bun audit passed; no advisories were reported.
- Node 24.22.0 with Bun 1.4.3 passed ESLint, strict workspace and integration
  TypeScript, 343 passing tests across 25 Vitest files, and both production
  workspace builds. Twelve Windows-only cases are explicitly skipped on Linux.
- All 18 Chromium protocol/layout scenarios passed. The new deletion-focus
  regression first failed against the unchanged component.
- Both real web/QML cross-client scenarios passed, using production handlers,
  fake native adapters, real filesystem failure, both loopback families and
  natural child-process cleanup.
- Portable C++ output packing compiled with warnings as errors and passed.
- The matching native Qt 6.8.2 / Plasma 6.3.5 / Kirigami 6.13 widget tier passed
  83 checks without skips. Qt-only 6.12 passed 61 with 22 explicit component
  skips. The actual CMake/Ninja runner and tracked shell-boundary fixtures are
  reproducible tooling rather than a full Plasma session.
- Omarchy installer fixtures passed seven cases; its transport/component runs
  passed 19 checks without skips on both native Qt 6.8.2 and PySide Qt 6.12.
  Desktop-session evidence remains separate.
- Source Markdown links/anchors and staged Linux Markdown paths passed. A
  negative control confirmed the checker rejects links escaping the extracted
  documentation root. The staged archive includes the optional Omarchy module,
  helpers and canonical protocol guard, outside its own archive input tree.

Remote validation is visible in [PR #15's checks](https://github.com/ThatMarko/alfc/pull/15/checks) and the
[CI workflow](https://github.com/ThatMarko/alfc/actions/workflows/ci.yml). The
Windows job compiles WmiDll with MSVC and executes the real COM/integer-decoder
harness plus Windows-only batch cases. Treat that job’s actual conclusion as
Windows evidence; the local Linux results above never establish it.

[Back to top](#contents)

## Second deep pass

A fresh review of PR #15 started at `81172b8f1071c49d6d15e1b6979a6fcab2063887`.
Remote `master` still pointed to the merged revision recorded above. Reviewers
changed areas to examine the implementation independently. The following
regressions reproduced failures before their fixes:

| Finding                          | Reproduction and corrected behavior                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fan monitoring backlog           | A held ACPI read in fixed mode accumulated twelve timed-out reads in one minute and three periodic reinitializations in fifteen minutes. Releasing the real native queue exposed the burst. Monitoring now tracks the actual unresolved read independently of its consumer deadline, and permits one outstanding maintenance sequence. Recovery resumes current work without replaying the backlog; no OS-call cancellation is implied. |
| Pending web form focus           | Submitting with Enter disabled the focused Apply control and left focus on the document. Focus now returns after completion or error only when the user has not navigated elsewhere, including overlapping form operations.                                                                                                                                                                                                             |
| Plasma clock correction          | Moving the wall clock backward kept old telemetry fresh and postponed command/heartbeat deadlines. Future-dated readings are stale and the next clock check retires the session and pending commands without replay.                                                                                                                                                                                                                    |
| Literal Plasma diagnostics       | Real Kirigami messages interpreted backend tags and paths as markup and collapsed whitespace. Escaped pre-wrap formatting now preserves literal tags, ampersands, line breaks and repeated spaces; a native component regression inspects the displayed document.                                                                                                                                                                       |
| Omarchy stalled handshake        | A real TCP peer accepted the connection without completing WebSocket negotiation. The Open-only watchdog never ran. The connection timer now covers Connecting, with a ten-second handshake bound and backward-clock recovery. The ephemeral fixture owns and cleans up its sockets and threads.                                                                                                                                        |
| Omarchy removal ownership        | When a parent prevented removing the empty module directory, removal discarded its marker and made later installation reject the leftover directory. Failed directory cleanup now restores the ownership marker for retry/reinstallation.                                                                                                                                                                                               |
| Linux installation paths         | Isolated systemd/OpenRC fixtures showed destination symlinks redirecting writes outside the installation. Preflight now rejects redirected roots, executable/helper/configuration/service paths before service mutations. Incorrect required source path types also fail before mutation.                                                                                                                                               |
| Linux optional resource upgrades | Upgrading from a release with desktop resources to one omitting them left stale installed integrations. Owned omitted resources are retired; existing service definitions also receive explicit readable/executable permissions under restrictive initial modes.                                                                                                                                                                        |
| AUR stop failure                 | A successful disable operation overwrote the failed stop status in the removal scriptlet. The scriptlet now returns immediately on stop failure. This does not claim that pacman necessarily aborts the package transaction.                                                                                                                                                                                                            |

The existing web insertion focus contract was confirmed by its regression and
preserved. Backend HTTP/listener/origin/persistence review and independent
Windows worker/NativeAOT and Linux RAPL review found no additional reproducible
defect. A suspected numeric-method newline bypass was disproved. The old
fan-controller timeout fixture now settles its held native operation when it
simulates recovery, preserving its fixed-speed outcome assertion while testing
the real distinction between consumer timeout and transport completion.

Fresh combined verification for this pass:

- Frozen Bun 1.4.3 installation and live audit passed; 293 packages had no
  reported vulnerabilities. Node 24.22.0 ran the checked development tools.
- ESLint, strict frontend/server/integration TypeScript, 359 Linux tests across
  26 Vitest files, and both production builds passed. Twelve Windows-only cases
  remain explicitly skipped locally and must execute in the Windows CI job.
- All 19 Chromium scenarios passed, including pending-focus success, error,
  deliberate navigation and overlapping-operation coverage.
- Matching Qt 6.8.2 / Plasma 6.3.5 / Kirigami 6.13 passed 85 checks without
  skips. Explicit Qt-only 6.12 passed 62 checks with 23 component skips.
- Omarchy passed 21 transport/component checks without skips on both native
  Qt 6.8.2 and PySide Qt 6.12, plus eight isolated installer checks.
- Both production web/QML integration scenarios passed with natural process
  cleanup. Portable C++ output packing compiled with warnings as errors and
  passed; Python/shell syntax and source Markdown checks passed.

Full desktop sessions and physical-device behavior remain the manual gates above.

Final-commit CI is linked from [PR #15](https://github.com/ThatMarko/alfc/pull/15/checks).
Local fixture results do not substitute for Windows MSVC/COM execution or the
separate full desktop and physical release gates.

[Back to top](#contents)

## Third peer review

The 2026-10-16 peer review started at PR #15 head
`432cba5e0e559fd8e6378d2b0073a754464bc9df`, with remote `master` unchanged.
Reviewers rotated across frontend, server, fan control, desktop clients and
packaging. Confirmed failures were reproduced before their fixes:

| Finding                       | Reproduction and corrected behavior                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mode-button focus             | A successful keyboard mode change left its button disabled even after the pending operation finished, so restoring focus failed. Selected mode buttons now remain focusable; reactivating the selected mode sends no request. Capability, connection and pending gates remain.                                                                                                                                  |
| Rapid fan-mode transitions    | Entering Fixed and returning to Auto between two sampling ticks retained old cooling history, or the startup-only direct target path. Real native-queue fixtures reproduce premature output reduction. Manual fan operations now retire that history, and regressions verify 29 fresh cooling cycles hold the acknowledged 90% output before the 30th cycle steps to 52%.                                       |
| Settings permissions          | A real production save under umask `022` replaced a `0600` configuration with `0644`. Atomic persistence now preserves existing POSIX permission bits, defaults missing settings to `0600`, and normalizes stale temporary-file permissions before writing. Stat/chmod failures preserve the prior configuration and report failure. Windows content/cleanup checks remain separate from POSIX mode assertions. |
| Web initial settings deadline | A WebSocket that opened but withheld its initial settings remained unready after 120 simulated seconds. The provider now retires it after ten seconds, preserves retained settings/drafts and reconnects without replay. A valid snapshot cancels that socket's deadline; invalid snapshots cannot extend it.                                                                                                   |
| Plasma readiness deadlines    | A real accepted TCP connection could stay Connecting past eleven seconds, and an Open connection supplying pongs without settings also stayed unready. Separate ten-second handshake and initial-snapshot phases now bound these states. Owned native/PySide TCP fixtures cover recovery and cleanup without a desktop shell.                                                                                   |
| Plasma response metadata      | A malformed success/error carrying the widget's own request ID could complete a pending operation despite non-string method metadata. Reply validation now matches the web client's envelope guard. Valid replies with omitted optional metadata and exact large numeric strings still complete correctly.                                                                                                      |
| Omarchy response budget       | A valid 65,536-byte fan-table request produces a 65,734-character state snapshot, which the old 65,536-unit response cap discarded. The bounded input ceiling is now 1,048,576 UTF-16 units; real sockets verify the larger valid snapshot and rejection above the new ceiling. This response budget is separate from the request limit.                                                                        |
| Windows wrapper notice        | Both Windows builders bundled WinSW 2.12.0 without its copyright/permission notice. The exact pinned upstream notice is now staged beside the wrapper by both builders, retaining the separate ALFC license. The actual release assembly was exercised with disposable executable/DLL fixtures; local batch execution is not claimed.                                                                           |

The independent native review found no further reproducible worker, NativeAOT,
ACPI or RAPL defect; 101 focused native checks passed. Omarchy ownership,
clock/session handling and user-configuration preservation remained correct.
The browser's native Connecting-phase timeout was not measured, so this review
does not claim a ten-second browser handshake bound. No physical hardware or
full desktop-session result follows from these fixtures.

Fresh combined checks passed frozen installation, the live dependency audit,
lint, strict workspace/integration types, 366 Linux tests across 27 Vitest files
(12 Windows-only skips), both production builds, all 22 Chromium scenarios and
both real production web/QML integration scenarios. Portable C++ output packing,
Python/shell syntax, source Markdown links and workflow validation also passed.
The whole matching Qt 6.8.2 / Plasma / Kirigami tier passed 93 checks without
skips; explicit PySide Qt 6.12 passed 70 with 23 component skips. Qt 6.12 can
coalesce repeated Connecting status transitions, so retry activation explicitly
arms the deadline; its regression counts actual accepted TCP connections.
Omarchy passed 22 checks without skips on both Qt runtimes, plus eight isolated
installer checks.
The Qt and final-commit CI evidence remains available in
[PR #15's checks](https://github.com/ThatMarko/alfc/pull/15/checks); the required
component tier must execute without optional skips, and Windows MSVC/COM/batch
evidence comes from its actual Windows job.

The first Windows CI run of the new filesystem fixture failed before executing
the store: Bun could not resolve `json-stringify-pretty-compact` through the
staged parent `node_modules` junction. The fixture now stages the actual resolved
package and verifies that the child resolves its copied entry inside the
disposable layout. Production code and filesystem assertions are unchanged;
Windows content/recovery coverage is retained rather than skipped.

[Back to top](#contents)

## Fourth bug-hunting pass

The 2026-10-17 pass started from clean PR #15 head
`3b3123c94c279729a39e13b675eb22a78258aaa2`; remote `master` remained at the
recorded merge. Reviewers again rotated areas. Confirmed findings:

| Finding                                 | Reproduction and corrected behavior                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repeated Omarchy handshakes             | Qt 6.12 retained Connecting across a retry, so the second real TCP attempt kept `connectingAt = 0` and never expired. Retry activation now initializes its own handshake and clock timestamps. The real TCP regressions exercise repeated deadlines and recovery on both Qt versions.                                                                                                                                                        |
| Read-only settings staging (historical) | Superseded: a read-only stale `.tmp` failed at open before descriptor-based staging repair could run. That descriptor-based repair was later replaced by the unlink-by-name + exclusive-create staging described under [Installation, removal, services and persistence review](#installation-removal-services-and-persistence-review); directories still fail without touching contents, permissions, or targets.                           |
| Foreign Linux service identity          | With the launcher missing, regular foreign systemd/OpenRC service definitions were stopped and overwritten/deleted. Preflight now checks the declared executable and systemd's resolved unit identity before mutations, including inactive vendor/runtime units.                                                                                                                                                                             |
| Failed service deregistration           | A failed systemd disable/OpenRC deregistration was ignored and removal reported success after deleting files. Removal now reports the failure and retains the stopped installation for retry; this does not imply that a successfully stopped service is still controlling hardware.                                                                                                                                                         |
| Tooltip output claims                   | A retained sensor-failure packet followed by a newer mode snapshot made Plasma claim a fail-safe maximum or active fixed output without new command telemetry. The shared production tooltip now describes the last acknowledged paired percentage or unconfirmed output, independently of mode configuration. Real Qt transport cases cover both directions, null output and stale readings.                                                |
| Linux ACPI input width                  | A canonical ten-byte `SetDeepFan` input was encoded as an 80-bit integer although the pinned upstream parser uses a 64-bit machine integer on supported targets. Wider signatures now fail before dispatch. Four eight-byte high-bit cases and ten-byte output coverage remain valid. The managed WebSocket guard already blocks that raw setter; this is a direct native API limit, not a new restriction on managed curves or Windows WMI. |

The independent fan-control and frontend reviews found no new confirmed defect;
their focused checks passed 30 and 26 cases respectively. Browser Connecting
latency remains unmeasured, with no ten-second browser-handshake claim. Existing
replacement-snapshot deadline coverage was retained. Linux permission recovery
was reproduced with the actual store in an unprivileged disposable filesystem;
root can bypass some POSIX write restrictions. The dedicated Windows readonly
failure/recovery path requires its actual CI execution.

OpenRC registration regressions also verify that absolute and relative links to
the owned init script work, while foreign registration targets are preserved.
The full combined Linux run passed lint, strict workspace/integration types,
387 tests across 27 Vitest files (12 Windows-only skips), and both production
builds. All 22 Chromium scenarios and both production web/QML integration
scenarios passed. Required matching Qt 6.8.2 components
passed 97 checks without skips; Qt-only 6.12 passed 74 with 23 component skips.
Omarchy passed 22 Qt checks on both runtimes plus eight installer fixtures.
The frozen installation, live advisory audit, source Markdown checks, shell
syntax and portable C++ packing checks also passed. Final remote platform
results remain linked from PR #15's checks above.

[Back to top](#contents)

## Installation, removal, services and persistence review

The 2026-10-18 investigation started at clean PR #15 head
`a45a875f61c2e1a310bc24ebe682f5478978519e`, with remote `master` still at the
recorded merge. Independent reviewers traced manual Linux, Windows, AUR and
desktop installation paths, service startup/shutdown, and configuration saves.
Confirmed failures and fixes:

- **Windows service identity and incomplete releases.** The batch scripts
  trusted the SCM name alone, allowing an invocation from another extracted
  directory to stop and replace that registration while switching configuration
  paths. They now verify the exact registered WinSW path and local XML service
  ID before mutation. Only SCM error 1060 means absence; other query failures
  propagate. Repeated uninstall preserves files and succeeds for an absent
  service. Required binary, WMI DLL and frontend file checks precede replacement.
  Existing shutdown/elevation cases remain, alongside actual PowerShell guard
  fixtures with only the registry boundary replaced.
- **Effective systemd ownership.** A drop-in could replace `ExecStart` while
  retaining an owned main unit and `FragmentPath`. Both manual scripts and the
  AUR transaction helper now check the effective single executable and argv.
  Harmless service-policy drop-ins remain supported. The check follows the
  versioned systemd
  [property renderer](https://github.com/systemd/systemd/blob/70bae7648f2c18010187c9cf20093155eaa26029/src/systemctl/systemctl-show.c#L1405-L1455).
- **OpenRC startup persistence.** Removal previously deregistered only
  `default`, leaving boot/custom registrations behind, and installation ignored
  foreign registrations there. Ownership checks and removal now cover all
  runlevels, including valid leading-dot names. Partial deregistration failure
  keeps installation/configuration files for a later retry.
- **Nested Linux upgrade sources.** An extracted release inside the installed
  frontend could stop the service and delete its own source before copying.
  Physical path checks reject sources anywhere inside the installation before
  service changes, including source aliases and symlinked ancestor directories.
- **AUR transaction ordering.** A deactivating service bypassed `is-active`,
  and a failing `pre_remove` scriptlet did not prevent libalpm from removing
  files. The packaged `PreTransaction`/`AbortOnFail` hook now verifies ownership
  and waits for an unconditional stop before upgrade/removal. The fallback stop
  also covers activating/deactivating units. The hook must already be installed
  before the transaction; first migration from an older package and deliberately
  disabled hooks remain documented limits. The source references and ordinary
  `.pacsave`/`--nosave` behavior are recorded in [aur/README.md](aur/README.md).
- **Duplicate backend startup.** A second instance initialized hardware before
  discovering an occupied control port, then restored BIOS mode over the running
  controller during rollback. Startup now acquires both loopback listeners before
  hardware initialization. HTTP and WebSocket upgrade attempts receive 503 until
  initialization completes. Real Bun fixtures verify no initialization/restore
  on a port conflict and preserve normal ready-state serving and shutdown.
- **Settings staging replacement.** The current persistence path removes any
  existing staging entry by name, then creates a fresh private file with
  `O_CREAT | O_EXCL | O_NOFOLLOW` before writing and renaming it over the
  config. A symlink or hard link at the staging path is unlinked without
  following it and the save proceeds; the durable config and unrelated linked
  files remain untouched. A directory or otherwise non-unlinkable entry fails
  without changing its contents, permissions, or target. Real filesystem
  fixtures cover stale symlinks, hard links, directories, mode preservation,
  and repeated-save recovery. This supersedes earlier link-count and
  descriptor-repair staging notes.
- **Plasma user-package selection and identity.** KPackage's `--show` can find
  a system copy even when no user copy exists. A mismatched metadata ID can also
  redirect removal to a neighboring applet. Helpers now explicitly select the
  user's data root, validate metadata with Python 3, reject redirected paths,
  and propagate package-tool failures instead of reporting absence/success.
- **Incomplete Plasma upgrades.** Actual KPackage upgrade removed a valid user
  package before rejecting a candidate missing `main.qml`. The helper now tests
  an upgrade candidate with a temporary package-root installation first. Failed
  validation preserves the old package and cleans staging. Later I/O failures
  or interruption during the real upgrade can still require reinstallation.

Fresh combined checks passed frozen Bun 1.4.3 installation, the live advisory
audit (293 packages, no vulnerabilities), lint, strict workspace/integration
types, 428 Linux tests across 30 Vitest files, and both production builds.
The 35 local platform skips include 34 Windows batch/PowerShell cases that
require actual Windows CI. All 22 Chromium scenarios and both production
web/QML integration scenarios passed. Matching Qt 6.8.2 / Plasma / Kirigami
passed 97 checks with no skips; explicit Qt-only 6.12 passed 74 with 23 component
skips. Ten Plasma installer and eight Omarchy installer fixtures passed.
The full run's original permission-test negative control expected hardware to
precede listener binding; it now expects the listener trap. Denied-token
assertions still require neither listening nor hardware access in source and
compiled execution.

Additional current-pass checks used real tools in disposable roots:

- Extracted Debian 13 KPackage 6.13 reproduced system-only selection, metadata
  redirection and destructive invalid-candidate upgrade. Corrected helpers
  passed install, upgrade, removal, repeated removal and preservation checks
  without a host desktop installation.
- Extracted pacman 7.0.0 / libalpm 15.0.0 ran real package transactions in an
  unprivileged user namespace. With the current hook/helper and a controlled
  `systemctl` adapter, failed stops aborted upgrade/removal and preserved exact
  package bytes and database versions; successful stops permitted both.
  This minimal package fixture disabled scriptlets to isolate hook ordering;
  it is not a full Arch installation or real systemd/firmware result.

Final-commit Windows, Linux and Qt evidence remains available through
[PR #15's checks](https://github.com/ThatMarko/alfc/pull/15/checks). Real UAC/SCM,
full Plasma/Omarchy sessions, physical fan/RAPL behavior and firmware handoff
remain separate manual release gates.

The first Windows CI attempt exposed fixture mismatches: the compiled SCM
substitute narrowed the missing-service status instead of preserving the native
DWORD value 1060, and the registry substitute supplied a raw temporary path
instead of WinSW's canonical executable path. Those boundaries now use Win32
`ExitProcess` and .NET path normalization, with explicit status and relative-path
regressions and richer failure diagnostics. The production ownership guards
and all positive/negative assertions remain intact. The existing real-token
probe also exceeded its 20-second hosted-runner budget; its test-only limit is
now 40 seconds with sibling-process cancellation and the same token comparison.

[Back to top](#contents)

## Complete tracked-file reading

The next 2026-10-18 review began at
`4a68de5d52c1e07a0084ba4d2c1fa2388f114a61`. Counts below are the historical
snapshot at that revision, not current-HEAD measurements. Its inventory contained 224 tracked
files: 220 text files with 31,285 lines and four binary assets. Every text file
was read start to finish, including the entire lockfile, tests, manifests,
workflows, source, scripts, licenses, and documentation. Bounded reads and
per-file SHA-256 records were used to reconcile coverage; truncated output was
reread rather than counted as complete. Changed sections were reviewed again.
Dependencies and generated build outputs are outside this source inventory.

| Reading area                 | Files | Original text lines |
| ---------------------------- | ----- | ------------------- |
| Root, tooling and docs       | 38    | 4,036               |
| Frontend and public assets   | 49    | 4,679               |
| Native adapters and bindings | 25    | 4,489               |
| Plasma widget and tooling    | 38    | 5,708               |
| Backend and shared protocol  | 36    | 7,310               |
| Bootstrap and AUR            | 20    | 3,215               |
| Omarchy and integration      | 18    | 1,848               |

All three image/icon assets were decoded and visually inspected. The proprietary
Intel DLL was inspected through PE/CLR metadata without execution; its source is
unavailable, and this does not certify its internals or deployment. Its known
Framework/WCF/SQL CE/Intel companion dependencies remain the documented reason
that the CPUOC prototype is excluded from standard archives.

The review checked all 74 frontend relative imports, HTML/manifest resources,
widget resources and local imports, 71 getter and 66 setter declarations, and
all workspace declarations in the lockfile. Its 361 external integrity records
and 698 dependency/peer edges were consistent, allowing explicitly optional
peer absences. Frozen installation and the live audit passed without dependency
changes or advisory suppression.

Three additional issues were reproduced and fixed:

- Linux installation accepted a frontend directory without `index.html`,
  replacing a working installation and reporting success without its UI.
  Missing or directory entry files now fail before service changes; four
  systemd/OpenRC regressions retain the old executable and assets.
- A Plasma source alias or nested installation tree let KPackage remove its
  own source during upgrade. Resolved source/destination overlap now fails
  before package operations. Both adapter fixtures and real isolated KPackage
  reproduced the prior deletion and verified preservation after the fix.
- Cache cleanup omitted `integration/tsconfig.tsbuildinfo`. It now removes all
  five known project caches. An isolated execution verifies that an unrelated
  cache remains untouched.

No further confirmed defect was found in the frontend, backend/shared, native,
or Omarchy review. Fresh combined checks passed lint, strict types, 432 Linux
tests across 30 files (35 Windows-only skips), both production builds, all 22
browser scenarios and both production web/QML scenarios. Matching Qt/Plasma
passed 97 checks without skips; Qt-only 6.12 passed 74 with 23 component skips.
Omarchy passed 22 checks without skips on both runtimes. Twelve Plasma and eight
Omarchy installer fixtures passed. Physical hardware and full desktop sessions
remain separate gates; final remote platform results are linked from PR #15.

[Back to top](#contents)
