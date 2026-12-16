# Releasing ALFC

This guide is for maintainers preparing artifacts and drafts. User-facing
checksum verification and rollback are in [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md);
test tiers and limits are in [TESTING.md](TESTING.md); version history and
current release status are in [CHANGELOG.md](CHANGELOG.md).

## Contents

- [Validate the source revision](#validate-the-source-revision)
- [Automated artifacts](#automated-artifacts)
- [Windows CPU tuning is experimental](#windows-cpu-tuning-is-experimental)
- [Distribution follow-up](#distribution-follow-up)

## Validate the source revision

Use the pinned Bun 1.4.5 and tested Node 24.22.0 LTS (minimum Node 24.11 within major 24). Run `bun install --frozen-lockfile`,
`bun run all-checks`, and the documented browser and Qt runtime checks before
creating a tag. CI runs the shared checks on Linux and Windows, browser/Qt checks
on Linux, and builds the Windows WMI DLL with MSVC. Native SDK substitute tests
verify export behavior; they do not establish production Intel SDK compatibility.
Windows CI also runs the actual COM completion and integer decoder regression
without a firmware provider or elevation.
Record physical laptop models and OS versions tested, or explicitly say when
hardware validation was unavailable.

### Why Bun and Node are both in the build environment

Bun installs dependencies, runs the backend/FFI workers, and compiles the server.
Node runs the current Vite, Vitest, and other Node-shebang development CLIs:
`bun run` preserves their shebangs. The current test fixtures also prevent a
simple switch to `--bun`. See [the toolchain explanation](CONTRIBUTING.md#toolchain-and-development)
for the runtime roles and versioned API reference.

Use one Node.js 24.22.0 LTS installation, matching both platform workflows.
Current version and release-history pointers are in [CHANGELOG.md](CHANGELOG.md).
The minimum engine remains 24.11 within major 24; newer Node majors exist (the
v26 line is now Active LTS/"Lithium"), but ALFC stays on the Node 24 LTS line
used by both workflows. Its declared engine and checked patch have different
purposes. Release users install neither development runtime: the compiled
executable embeds Bun.

### Release checklist

1. Update the version in root `package.json`, `frontend/package.json`,
   `server/package.json`, and `plasmoid/package/metadata.json`; run
   `bun install` so `bun.lock` records the workspace versions. The
   version-sync test verifies these manifests stay aligned.
2. Use a SemVer prerelease suffix (for example `2.0.0-alpha.8` or
   `2.0.0-rc.1`) for prereleases. KPackage ignores that suffix when deciding
   whether a widget upgrade is newer, so when the widget's numeric version does
   not increase, release notes must tell widget users to uninstall and reinstall
   it (see [the widget README](plasmoid/README.md#installation-and-removal)).
3. Change `aur/PKGBUILD` (`pkgver`) only for a stable release: `pkgver` cannot
   contain a hyphen, and the AUR package tracks stable assets.
4. Stage the intended files, commit the release change, then create and push the
   specific tag from the reviewed revision:

   ```sh
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

   Avoid publishing every local tag with `--tags`. The workflow validates that
   the release tag is a version-shaped `v...` value matching root `package.json`.

### Release notes checklist

Every draft release should state:

- the artifact list and their `SHA256SUMS` digests, plus the supported install
  channels and any widget uninstall/reinstall requirement when the numeric
  widget version did not increase;
- per-platform upgrade notes for manual Linux/Windows installs, the widget, and
  the optional Omarchy module;
- whether physical hardware validation is complete or still pending, with tested
  laptop/OS details when available;
- known limitations and the update-check caveat below when relevant.

The workflow creates a draft release with generated notes; edit that draft to
include the checklist before publishing.

### Release authorization and prerelease policy

No release is authorized by merging a maintenance PR. As checked on 2026-11-06,
`v2.0.0-alpha.7` is the latest published prerelease and predates PR #1’s merge;
older alpha drafts are not stable releases. Recheck the
[GitHub releases page](https://github.com/ThatMarko/alfc/releases) when preparing
a tag. A prerelease tag may be cut before the physical gates below to give
testers fresh artifacts; its release notes must state that hardware validation
is pending. Complete the physical gates and inspect the final revision’s CI
before preparing a stable tag.

The web UI's update check compares the latest stable GitHub release with its
build's package version. `v2.0.0-alpha.7` was built with version `2.0.0`, so it
will not report a stable `v2.0.0` as newer; say so in the stable release notes.

## Automated artifacts

`.github/workflows/release.yml` builds Linux x64 and Windows x64 independently,
runs lint/type/tests/build checks (`all-checks`), browser protocol checks
(`test:web`), cross-client web/Qt integration (`test:integration`), per-user
Plasma and Omarchy installer fixtures, `CPUOC.Tests.csproj` on both Linux and
Windows, `bash -n`/`sh -n` syntax checks across the AUR recipe and helpers
(`aur/PKGBUILD`, `aur/alfc.install`, `aur/alfc-package-stop`), dynamic
dependency inspection (`readelf -d server/dist/alfc | grep NEEDED`), staged Linux
documentation link checks (`python3 tools/check_docs.py "${RELEASE_DIR}"`), and
builds `WmiDll.dll` on Windows before assembling these assets into a **draft**
GitHub Release. Release publication also calls the full CI workflow as a prerequisite,
so the Qt-only and matching Plasma-component tiers must pass for the tag. Tags with a SemVer
prerelease suffix (any `-` in the tag) create a draft already marked as a
prerelease, so publishing it does not make it the repository's latest release:

| Asset                          | Contents                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alfc-vX.Y.Z-linux-x64.tar.gz` | Executable, frontend, default config, systemd unit template and service install/uninstall scripts (OpenRC init script is generated at install time), widget package/helpers, optional Omarchy module/install helpers, `plasmoid/package/contents/ui/Protocol.js`, LICENSE, `assets/screenshot.png`, and root/common/plasmoid/AUR Markdown docs |
| `alfc-vX.Y.Z-windows-x64.zip`  | Executable, frontend, default config, WmiDll.dll, WinSW v2.12.0 x64 and its `WinSW-LICENSE.txt` notice, service scripts, optional Omarchy module/install helpers, `plasmoid/package/contents/ui/Protocol.js`, LICENSE, `assets/screenshot.png`, and the same Markdown documentation paths                                                      |
| `org.kde.alfc.plasmoid`        | Zip of `plasmoid/package`, including its MIT copyright/permission notice, for per-user KDE installation                                                                                                                                                                                                                                        |
| `SHA256SUMS`                   | SHA-256 digests of all three distributable artifacts                                                                                                                                                                                                                                                                                           |

The Windows service XML uses WinSW's exact `stopparentprocessfirst` and
`stoptimeout` element names. The 15-second wrapper allowance covers the backend's
13-second bounded shutdown attempt. Review archive contents and checksum entries,
release notes, platform results, and hardware limitations before publishing the
draft. Validate extracted Markdown with `python3 tools/check_docs.py PATH_TO_STAGE`
from the source checkout. The Omarchy installer needs its QML files and the
canonical `plasmoid/package/contents/ui/Protocol.js` guard, which both archives
preserve; the optional installer uses Python 3 and the running module uses Qt,
without adding a Node/Bun runtime requirement. Also check an isolated AUR stage’s
`usr/share/doc/alfc-bin` as its own documentation root: runtime resources are
installed separately under `usr/lib/alfc`, so archive-relative source links do
not automatically remain valid there. Generated checksums detect asset changes; they are not a detached signature.

Both Windows builders copy the unmodified
[WinSW v2.12.0 copyright and permission notice](https://github.com/winsw/winsw/blob/v2.12.0/LICENSE.txt)
from `bootstrap/WinSW-LICENSE.txt` into the archive as `WinSW-LICENSE.txt`, beside
`alfc-service.exe`. Keep that notice aligned with the pinned wrapper version;
ALFC's separate root `LICENSE` does not replace it.

The Windows installer and uninstaller use `stopwait` before removing an existing
service and abort if shutdown fails. The pinned wrapper's `stop` command only
requests shutdown; [its v2.12.0 implementation](https://github.com/winsw/winsw/blob/v2.12.0/src/WinSW/Program.cs#L406)
waits for `Stopped` only with `stopwait`. Waiting prevents removal/reinstallation
from racing the backend's shutdown and pending service deletion.
User-facing install, upgrade and removal steps are in [WINDOWS.md](WINDOWS.md)
and the Linux packaging/service notes are in [LINUX.md](LINUX.md).
Before either operation, the scripts verify the WinSW XML service ID and the
registered service's executable path. A service registered from another release
directory must be removed using that installation's uninstaller first. Copy the
retained configuration into the new directory before installing there; the
scripts do not migrate settings between extracted releases. Query or identity
failures leave the existing registration intact. Repeated removal of an absent
service succeeds without invoking WinSW.

WinSW XML names are case-sensitive and deliberately mix naming conventions.
For the pinned **v2.12.0** wrapper, use these exact spellings:

| Setting                         | XML element                  |
| ------------------------------- | ---------------------------- |
| Working directory               | `workingdirectory`           |
| Delayed automatic start         | `delayedAutoStart`           |
| Stop parent before children     | `stopparentprocessfirst`     |
| Stop allowance                  | `stoptimeout`                |
| Log rotation size and retention | `sizeThreshold`, `keepFiles` |

`workingDirectory` is ignored by this parser; `directiory` is a misspelling.
Do not lowercase the valid camelCase names. The current XML matches the
[versioned WinSW parser](https://github.com/winsw/winsw/blob/v2.12.0/src/WinSW.Core/Configuration/XmlServiceConfig.cs).
The regression checks element and attribute names at every nesting depth,
independently of indentation.

Local `./build.sh` assembles the versioned `dist/alfc-v<version>-linux-x64/` tree
and `dist/alfc-v<version>-linux-x64.tar.gz` without including the archive inside
itself, validates staged documentation, and creates a deterministic `tar`/`gzip`
archive using `SOURCE_DATE_EPOCH` (defaulting to the current commit time).
`ALFC_RELEASE_VERSION` overrides the version derived from `package.json`. Run it
from any working directory. Local `build.bat` assembles `dist\alfc\` and a
deterministic `dist\alfc.zip` through the shared `tools/zip-release.ts` writer
using a timestamp derived from git (it clears any caller-supplied
`SOURCE_DATE_EPOCH`); release `.plasmoid` and Windows zips use the same writer
so member order, permissions and timestamps are fixed. `build.bat` requires an
x64 MSVC developer shell and a separately obtained WinSW v2.12.0 x64 wrapper
saved as `bootstrap/scripts/alfc-service.exe`. Neither script installs a host
service.

### Local build outputs vs CI release artifacts

| Entry point  | Local outputs                                                                                                                                                                                                                                                          | Release-workflow outputs                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `./build.sh` | Builds frontend and server; assembles `dist/alfc-v<version>-linux-x64/` with the Linux service scripts, desktop assets, docs, and screenshot; validates staged docs when `tools/check_docs.py` is present; emits deterministic `dist/alfc-v<version>-linux-x64.tar.gz` | Adds `org.kde.alfc.plasmoid` and `SHA256SUMS` alongside the Linux tar             |
| `build.bat`  | Builds `WmiDll.dll`, frontend, and server; assembles `dist\alfc\` with the pre-supplied WinSW wrapper/scripts, docs, and screenshot; emits deterministic `dist\alfc.zip` (no Python staged-doc check)                                                                  | Adds `SHA256SUMS` alongside the Windows zip; `.plasmoid` comes from the Linux job |

`./build.sh` honors a supplied `SOURCE_DATE_EPOCH` and otherwise defaults to the
latest git commit time; `build.bat` always derives the timestamp from the latest
git commit (clearing any caller-supplied value). Both fall back to `0` when git
is unavailable.

## Windows CPU tuning is experimental

The published Windows archive and default local archive omit `CPUOC.dll` and the
proprietary `IntelOverclockingSDK.dll`. Fan control and GPU boost do not depend on
that optional CPU tuning channel. The current wrapper remains an unsupported
prototype against a legacy SDK; its dependency closure, NativeAOT compatibility,
and real-hardware behavior have not been established by the substitute test suite.
Do not claim universal Windows 10/11 compatibility or copy SDK binaries into
redistributable release archives.

For explicit local investigation only, the .NET 8 SDK and compatible MSVC/native
build tools are required. `build.bat --experimental-cpuoc` opts into the guarded
publish using `-p:AllowExperimentalCpuocPublish=true`, then includes locally
available CPUOC/SDK binaries in the local archive. The flag acknowledges the
prototype status; it does not establish correctness or redistribution rights.
Keep resulting archives private unless licensing and compatibility are verified.
The NativeAOT library must remain loaded until process exit.

## Distribution follow-up

GitHub Releases are the primary delivery channel. For AUR publication, first verify
the released Linux archive and replace the development `'SKIP'` checksum for the
release tarball in `aur/PKGBUILD` with the pinned digest (checked-in local AUR
helper, hook, and desktop files already carry pinned SHA-256 digests). Generate
`.SRCINFO`, test on an isolated Arch system, and follow
[aur/README.md](aur/README.md). The AUR package remains unpublished
until that submission is complete.

Upload `org.kde.alfc.plasmoid` to KDE Store only after testing it on the supported
Plasma runtime. The widget does not bundle the privileged backend; describe that
separate requirement clearly. Flatpak packaging would need a separately designed
privileged service interface because the current implementation accesses ACPI and
sysfs directly; it is not an existing distribution target.
