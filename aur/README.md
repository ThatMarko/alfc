# AUR package: alfc-bin

This directory prepares an **unpublished** x86_64 package for the glibc Linux
release. A stable, published release and its verified archive digest are required
before submitting it to the AUR. Checked-in local helper files
(`alfc-stop-service.hook`, `alfc-package-stop`, and `alfc.desktop`) already pin
real SHA-256 digests in `PKGBUILD`; the remaining `'SKIP'` entry for the
unpublished release tarball is a development placeholder and must never be
shipped as a published package.
The [AUR RPC lookup](https://aur.archlinux.org/rpc/v5/info?arg%5B%5D=alfc-bin)
returned no `alfc-bin` package on 2026-11-06; recheck before claiming publication.

## Package sources and service

`PKGBUILD` downloads `alfc-v${pkgver}-linux-x64.tar.gz` from the matching GitHub
tag and declares `options=('!strip' '!debug')` so `makepkg` never strips or
splits debug symbols out of the compiled Bun ELF binary (which corrupts the
embedded payload). It declares `depends=('glibc' 'gcc-libs' 'systemd')`,
`provides=("alfc=${pkgver}")`, and optional dependencies for `acpi_call`,
`acpi_call-lts`, `acpi_call-dkms`, `python`, `qt6-websockets`,
`plasma-workspace`, `kpackage`, and `quickshell`.

It installs the executable into `/usr/lib/alfc` with `install -Dm755` and the
read-only UI/desktop resource trees with `cp -a --no-preserve=ownership`,
creates `/usr/bin/alfc`, installs the default
configuration at `/etc/alfc/alfc.config.json` (marked in
`backup=('etc/alfc/alfc.config.json')`), installs a desktop launcher entry at
`/usr/share/applications/alfc.desktop`, and places docs and license files under
the usual `/usr/share` locations. Widget and Omarchy scripts retain their
executable permission; both desktop integrations are opt-in and installed in
each user's account. The documentation directory preserves
root/common/plasmoid/AUR Markdown paths so relative links in the installed README
remain usable. The optional [Omarchy integration](../OMARCHY.md) helpers and
Quickshell module are staged under `/usr/lib/alfc/omarchy`; the packaged Plasma
protocol guard remains available for its user-session installer. Both installers
require Python 3; runtime requirements are documented separately from the
backend's native-library requirements.

The systemd service is generated in `package()` from the release archive's
`bootstrap/scripts/linux/alfc.service` template (delivered at archive root as
`alfc.service`). `PKGBUILD` substitutes `/usr/lib/alfc`, injects
`Environment=ALFC_CONFIG_PATH=/etc/alfc/alfc.config.json` and
`ConfigurationDirectory=alfc`, and removes `/usr/lib/alfc` from
`ReadWritePaths=` so `/usr/lib/alfc` remains strictly read-only while settings
save under `/etc/alfc`. `aur/alfc.service` in this repository is a rendered
reference copy verified by automated tests — **do not copy `aur/alfc.service`
into the AUR repository**. The unit uses `Type=exec`, `Restart=on-failure`,
`StartLimitIntervalSec=60s`, `StartLimitBurst=5`, a 15-second shutdown
allowance, and Bun-compatible systemd sandboxing (`ProtectSystem=strict`,
`PrivateDevices=true`, kernel/cgroup/clock/hostname/namespace/capability
restrictions, omitting `MemoryDenyWriteExecute` for Bun/JSC JIT and omitting
`ProtectKernelTunables` so `/proc/acpi/call` and
`/sys/devices/virtual/powercap` remain writable). It is not enabled by the
package automatically.

The installed ALPM `PreTransaction` hook
(`/usr/share/libalpm/hooks/50-alfc-stop-service.hook`) runs
`/usr/share/libalpm/scripts/alfc-package-stop` before an upgrade or removal
changes package files. When PID 1 systemd is not active (`[ ! -d /run/systemd/system ]`,
such as inside an offline `arch-chroot` or recovery image), both
`alfc-package-stop` and `alfc.install`'s `pre_remove()` exit `0` cleanly as a
safe no-op instead of blocking package operations. On a booted systemd host,
`AbortOnFail` prevents the transaction when the helper cannot verify the vendor
unit and its effective executable or cannot finish the stop. This also waits for
an already activating or deactivating unit, which an `is-active` check would
skip. Policy drop-ins that retain the packaged executable remain supported; an
override that selects another installation is refused. After upgrading, restart
the service explicitly when it should be running.

This protection requires the hook to be installed before the transaction begins.
When migrating from an older package that lacks it, stop ALFC successfully before
the first upgrade or removal. Package hook overrides can also disable it. Even
if the hook was masked or unavailable, `pre_remove()` in `alfc.install` still
checks `[ -d /run/systemd/system ]` and runs
`/usr/share/libalpm/scripts/alfc-package-stop` ownership verification before
calling `systemctl disable`, so a masked hook can never stop or disable a
foreign unit. Note that libalpm ignores scriptlet return values and continues
removing files; the aborting hook is what retains the package on a shutdown
failure. See the pacman source
[hook documentation](https://github.com/devkitPro/pacman/blob/cf473bcfbd275044250fa6ce3703dd7059a52273/doc/alpm-hooks.5.asciidoc#L86-L88),
[transaction guard](https://github.com/devkitPro/pacman/blob/cf473bcfbd275044250fa6ce3703dd7059a52273/lib/libalpm/trans.c#L201-L204),
and [removal scriptlet call](https://github.com/devkitPro/pacman/blob/cf473bcfbd275044250fa6ce3703dd7059a52273/lib/libalpm/remove.c#L706-L713)
in its public source mirror. The effective-command check follows systemd's
[property output](https://github.com/systemd/systemd/blob/70bae7648f2c18010187c9cf20093155eaa26029/src/systemctl/systemctl-show.c#L1405-L1455).

Do not run the manual `/opt/alfc` installer over an AUR installation. The manual
installer rejects a command owned by another installation; use pacman to remove
or update the AUR package instead.

### Packaging-source licensing

Following Arch Linux
[RFC-0040](https://rfc.archlinux.page/0040-license-package-sources/), AUR
packaging sources (`PKGBUILD`, `alfc.install`, hooks, helper scripts, and
`LICENSE`) are submitted under `0BSD` (SPDX) while the upstream ALFC software
remains licensed under `MIT`. The `LICENSE` file in this directory contains the
0BSD text.

## Prepare and verify a release

1. Package stable releases only: `pkgver` cannot contain a hyphen, so prerelease
   tags such as `v2.0.0-alpha.8` are tested from their archives instead. Set
   `pkgver` to the release version without the `v` prefix and reset `pkgrel` to 1.
2. Download the published archive and `SHA256SUMS`. Verify the release asset
   digest, then run `updpkgsums` to replace the tarball's `'SKIP'` placeholder
   with that pinned digest (keeping the local file digests up to date).
3. Generate `.SRCINFO` with `makepkg --printsrcinfo > .SRCINFO`.
4. Build in a clean chroot with `pkgctl build` (from `devtools`) and lint both
   the recipe and built package archive with `namcap PKGBUILD *.pkg.tar.zst`.
   Also review `PKGBUILD`, `.SRCINFO`, hooks, and `alfc.desktop`, run
   `makepkg --verifysource`, and test installation on an isolated Arch machine.
   This changes system packages and is not part of cloud unit tests.
5. Validate service start, stop, upgrade, preserved `/etc/alfc/alfc.config.json`
   configuration, desktop launcher entry, and optional widget/Omarchy
   installation on supported hardware before publishing.

### Pre-submission verification

Before submitting or updating `alfc-bin`, verify the packaged documentation
tree and generated unit in addition to the build checks above:

- Extract the built package into a temporary root and run `python3
tools/check_docs.py` against `usr/share/doc/alfc-bin`; every installed
  Markdown link and anchor must resolve without source-tree files.
- Render `usr/lib/systemd/system/alfc.service` from the archive template and
  verify it matches the expected reference/`systemd-analyze verify` result.
- Confirm `backup=('etc/alfc/alfc.config.json')` is present, no `'SKIP'` or
  prerelease `pkgver` remains, `.SRCINFO` matches `PKGBUILD`, and `namcap`
  reports no unresolved package errors.

For the first submission, clone `ssh://aur@aur.archlinux.org/alfc-bin.git` and
copy these six checked-in files from this checkout — **do not copy
`aur/alfc.service`** (it is generated from the archive template during
`package()`):

- `PKGBUILD`
- `alfc.install`
- `alfc-stop-service.hook`
- `alfc-package-stop`
- `alfc.desktop`
- `LICENSE`

Generate `.SRCINFO` in that AUR checkout (`makepkg --printsrcinfo > .SRCINFO`),
commit those **seven** files (`PKGBUILD`, `.SRCINFO`, `alfc.install`,
`alfc-stop-service.hook`, `alfc-package-stop`, `alfc.desktop`, `LICENSE`), and
push it.
Later updates follow the same version/checksum/source-info sequence. Do not
assume a path such as `../PKGBUILD` points back to this repository after cloning
elsewhere.

## User operations

After the package is published, install with an AUR helper and choose the
kernel module from the [Linux requirements](../LINUX.md#requirements).
`acpi_call` targets Arch's `linux` kernel; `acpi_call-lts` targets `linux-lts`.
Other kernels need a matching module package or `acpi_call-dkms` with that
kernel's headers. These module packages are alternatives. Then run:

```sh
sudo modprobe acpi_call
sudo systemctl enable --now alfc
journalctl -u alfc -f
```

The UI is at `http://localhost:5522` (or launch it from your desktop app menu
via the installed `ALFC` desktop entry). IPv4 loopback is required for backend
startup; `http://127.0.0.1:5522` always works, and `http://[::1]:5522` works
when the optional IPv6 listener can bind. Configuration lives at
`/etc/alfc/alfc.config.json`. Install the optional KDE widget and/or Omarchy bar
module as the desktop user:

```sh
# KDE Plasma 6 widget (optional)
/usr/lib/alfc/plasmoid/install.sh
# Omarchy bar module (optional)
/usr/lib/alfc/omarchy/install.sh
```

After an upgrade, restart the service and rerun the relevant desktop helper to
upgrade an already installed widget or Omarchy bar module. To remove them, run
`/usr/lib/alfc/plasmoid/uninstall.sh` or `/usr/lib/alfc/omarchy/uninstall.sh` as
the desktop user before removing the package. If the package has already been
removed, use `plasmoid/uninstall.sh` or `omarchy/uninstall.sh` from an extracted
ALFC release. These helpers check installed identity before changing files and
require Python 3.

### Migrating between manual and package installs

Do not run both installations concurrently. They share the `alfc` service name
and can leave conflicting unit definitions:

1. **Manual `/opt/alfc` to `alfc-bin`:** Run the manual uninstaller
   (`/opt/alfc/uninstall.sh`) as root; it stops and removes the manual unit while
   preserving `/opt/alfc/alfc.config.json`. Copy that file to
   `/etc/alfc/alfc.config.json` if you want to keep your settings, then install
   `alfc-bin` and confirm `systemctl show alfc -p FragmentPath` reports
   `/usr/lib/systemd/system/alfc.service`. A leftover
   `/etc/systemd/system/alfc.service` shadows the packaged unit and makes the
   package stop hook refuse to proceed.
2. **`alfc-bin` to manual `/opt/alfc`:** Remove `alfc-bin` with pacman (back up
   `/etc/alfc/alfc.config.json` if desired), confirm the vendor unit is gone,
   install the manual release with its `install.sh`, and copy the saved config
   to `/opt/alfc/alfc.config.json` before starting the service.

Pacman preserves a modified `/etc/alfc/alfc.config.json` as
`/etc/alfc/alfc.config.json.pacsave` on ordinary removal; `--nosave` suppresses
that backup. When upgrading from an older AUR package that stored configuration
at `/usr/lib/alfc/alfc.config.json`, `alfc.install`'s `pre_upgrade()`
automatically copies a regular legacy file to `/etc/alfc/alfc.config.json`
(preserving permissions without following symlinks or overwriting an existing
destination) before pacman replaces package files. Inspect pacman's output and
service logs if the pre-transaction stop fails, then retry after resolving the
shutdown issue. The hook does not prove that unresponsive firmware completed its
BIOS handoff.
