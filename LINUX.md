# ALFC on Linux

Use ALFC on a laptop whose firmware interface has been verified against the
[compatibility information](README.md). ACPI writes change hardware state and can
outlive the process. Cloud tests cannot establish that another laptop uses
the same firmware methods.

On Linux, ALFC is one root service plus optional per-user desktop clients:

1. Install and load the `acpi_call` kernel module ([Requirements](#requirements)).
2. Install the service from a release archive, or try it in the foreground
   first ([Install, upgrade, or run temporarily](#install-upgrade-or-run-temporarily)).
3. Confirm it started and open `http://localhost:5522`
   ([Check that it works](#check-that-it-works)).
4. Optionally add the [Plasma widget](#kde-plasma-6-widget) or the
   [Omarchy module](#omarchy-desktop-integration) as your desktop user.

Configuration, dashboard states and cross-platform troubleshooting are in
[OPERATIONS.md](OPERATIONS.md). [ARCHITECTURE.md](ARCHITECTURE.md) explains how
the parts fit together.

## Contents

- [Requirements](#requirements)
- [Install, upgrade, or run temporarily](#install-upgrade-or-run-temporarily)
- [Check that it works](#check-that-it-works)
- [Configuration](#configuration)
- [systemd service hardening](#systemd-service-hardening)
- [Stop and uninstall](#stop-and-uninstall)
- [Troubleshooting](#troubleshooting)
- [KDE Plasma 6 widget](#kde-plasma-6-widget)
- [Omarchy desktop integration](#omarchy-desktop-integration)

## Requirements

Published Linux archives target x86_64 with glibc. The archive includes a
systemd unit template, and `install.sh` generates the OpenRC init script
during installation; an OpenRC machine still needs a compatible binary.
Musl-only distributions such as a default Alpine installation need a separately
validated musl build or compatible runtime; the glibc archive is not universal.

Install an `acpi_call` module built for the kernel you boot. On Arch-based
systems, choose a matching prebuilt package or DKMS with the target kernel's
headers:

| Kernel                                            | Prebuilt module              | DKMS alternative                         |
| ------------------------------------------------- | ---------------------------- | ---------------------------------------- |
| `linux`                                           | `acpi_call`                  | `acpi_call-dkms` + `linux-headers`       |
| `linux-lts`                                       | `acpi_call-lts`              | `acpi_call-dkms` + `linux-lts-headers`   |
| `linux-zen`, `linux-hardened`, or a custom kernel | Check for a matching package | `acpi_call-dkms` + that kernel's headers |

For example, with the standard `linux` kernel:

```sh
sudo pacman -Syu acpi_call-dkms linux-headers
sudo modprobe acpi_call
```

Use `uname -r` and `pacman -Q` to identify the running and installed kernels;
install headers for every kernel you intend to boot. A kernel upgrade may need
a reboot before its newly built module can load. Check `dkms status` and pacman
build output after upgrades. The prebuilt and DKMS module packages conflict;
choose one approach. See the current Arch package pages for
[`acpi_call`](https://archlinux.org/packages/extra/x86_64/acpi_call/),
[`acpi_call-lts`](https://archlinux.org/packages/extra/x86_64/acpi_call-lts/), and
[`acpi_call-dkms`](https://archlinux.org/packages/extra/any/acpi_call-dkms/), and
the [DKMS instructions](https://wiki.archlinux.org/title/Dynamic_Kernel_Module_Support).

For other distributions, use their matching kernel-module packages or follow
[nix-community/acpi_call](https://github.com/nix-community/acpi_call). Secure Boot
may require signing the module according to your distribution's instructions;
do not disable signature enforcement as an installation shortcut.

Check that `/proc/acpi/call` exists. On systemd, enable loading on boot with:

```sh
echo acpi_call | sudo tee /etc/modules-load.d/acpi_call.conf
```

On OpenRC, configure your distribution's module loader (`/etc/modules` on some
systems or `/etc/conf.d/modules` on Gentoo). Fan access and Intel RAPL CPU tuning
are separate capabilities. RAPL may be unavailable even when fan control works.
The selected Intel RAPL package zone must expose a readable enabled state of
`1`; ALFC does not turn disabled zones on. It checks enablement before and after
applying limits, because matching limit registers alone do not establish active
long-term power limiting.
The UI and widget display backend availability rather than assuming all hardware
features exist.

## Install, upgrade, or run temporarily

Download a published Linux archive and `SHA256SUMS` from the same release. Verify
the archive's SHA-256 entry before extracting it; see
[VERIFYING_RELEASES.md](VERIFYING_RELEASES.md) for checksum, inspection, and
rollback steps. Keep the extracted release
outside `/opt/alfc`, then run its installer:

```sh
sudo ./install.sh
```

The installer validates required files and service-manager support before making
changes, stops an existing service before replacing files, installs under
`/opt/alfc`, and creates `/usr/bin/alfc`. It then enables and starts the
service with systemd or OpenRC. If `/proc/acpi/call` is missing it prints a
warning and still installs; fan control stays unavailable until the module is
loaded and ALFC is restarted. It preserves existing
`/opt/alfc/alfc.config.json` on upgrades and removes obsolete frontend assets
and optional desktop resources omitted from the new release. Required source
paths must have the expected file or directory type. Installation also rejects
symlinked destination roots, executables, helpers, configuration and service
definitions before stopping services or replacing files.
The release must include a regular `frontend/index.html`; an empty frontend
directory cannot replace a working installation.
The source release must be outside the installation tree, including when reached
through a directory symlink, so retiring old resources cannot delete its source.
Subsequent production settings saves retain the configuration's POSIX permission
bits; if `alfc.config.json` is missing when a setting is saved, it is created
with mode `0600`.
Run the installer again from a newly extracted release to upgrade. It refuses to
overwrite `/usr/bin/alfc` if that command belongs to another installation.
Both installation and removal also verify the service's declared executable.
They refuse foreign systemd units and OpenRC startup registrations even when
the launcher symlink is missing. Systemd must resolve the service to the manual
unit, and its effective `ExecStart` must still be this installation's single
command. A drop-in that redirects the executable or adds another start command
therefore blocks manual installation or removal, while unrelated service policy
drop-ins remain supported. Every OpenRC runlevel link must resolve to the owned
init script.

For a temporary foreground run without installing a service:

```sh
sudo ./run.sh
```

Stop it with Ctrl+C. Avoid running a service and a foreground instance together.
The required IPv4 listener and optional IPv6 listener use port 5522, so a second
instance fails instead of sharing control. Open `http://localhost:5522` or
`http://127.0.0.1:5522`; `http://[::1]:5522` works when IPv6 is available. The
privileged backend deliberately listens only on loopback.

The unpublished AUR package is documented in [aur/README.md](aur/README.md).
Once published, use its package manager for installation and upgrades rather
than mixing it with the manual `/opt/alfc` installation. If you need to switch
between manual and packaged installs, remove the old installation first and
follow [Migrating between manual and package installs](aur/README.md#migrating-between-manual-and-package-installs).

## Check that it works

With systemd:

```sh
systemctl status alfc
journalctl -u alfc -b
```

Look for `Start finished` in the boot log. With OpenRC:

```sh
rc-service alfc status
```

A healthy start ends with
`[Server] Start finished - UI available @ http://localhost:5522`. Warnings
before it, such as `[Native] CPU tuning is not available.`, mean that one
feature is missing while the others work. Open `http://localhost:5522` in a
browser as your normal user. See
[What a healthy start looks like](OPERATIONS.md#what-a-healthy-start-looks-like)
for the full log sequence and
[Reading the dashboard](OPERATIONS.md#reading-the-dashboard) for status labels.

## Configuration

Settings are saved in `/opt/alfc/alfc.config.json` for manual installs, or
`/etc/alfc/alfc.config.json` for the Arch package (via
`Environment=ALFC_CONFIG_PATH=/etc/alfc/alfc.config.json` and
`ConfigurationDirectory=alfc`, keeping `/usr/lib/alfc` strictly read-only;
upgrading from an older AUR package automatically copies a regular legacy
`/usr/lib/alfc/alfc.config.json` to `/etc/alfc/alfc.config.json` without
following symlinks or overwriting an existing file).
Any deployment can override the configuration file path with the
`ALFC_CONFIG_PATH` environment variable. Change settings in the web UI or
widget. To edit the file by hand, stop the service first, because the running
service does not reread the file and its next save would replace your edit:

With systemd, stop ALFC, back up the active file, edit it, and start ALFC again:

```sh
sudo systemctl stop alfc
sudo cp /opt/alfc/alfc.config.json /root/alfc.config.json.bak
sudoedit /opt/alfc/alfc.config.json
sudo systemctl start alfc
```

With OpenRC:

```sh
sudo rc-service alfc stop
sudo cp /opt/alfc/alfc.config.json /root/alfc.config.json.bak
sudoedit /opt/alfc/alfc.config.json
sudo rc-service alfc start
```

For the Arch package (`alfc-bin`), replace `/opt/alfc/alfc.config.json` with
`/etc/alfc/alfc.config.json` in these commands. The fields and their limits are
listed in [OPERATIONS.md](OPERATIONS.md#configuration) and
[CONFIGURATION.md](CONFIGURATION.md). A file that cannot be parsed or is not an
object uses all built-in defaults; for a parseable object, invalid field groups
reset to safe defaults and valid groups are preserved (`pl1` and `pl2` reset
together when either is invalid).

## systemd service hardening

The shipped systemd unit uses `Type=exec`, `Restart=on-failure`,
`StartLimitIntervalSec=60s`, `StartLimitBurst=5`, and `TimeoutStopSec=15s`, and
orders after `local-fs.target` and `systemd-modules-load.service`. It applies
Bun-compatible sandboxing (`ProtectSystem=strict`, `ProtectHome=true`,
`PrivateTmp=true`, `PrivateDevices=true`, `NoNewPrivileges=true`,
`ProtectKernelModules=true`, `ProtectKernelLogs=true`,
`ProtectControlGroups=true`, `ProtectClock=true`, `ProtectHostname=true`,
`RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`, `RestrictNamespaces=true`,
`RestrictRealtime=true`, `RestrictSUIDSGID=true`, `LockPersonality=true`,
`SystemCallArchitectures=native`, `ReadOnlyPaths=-/proc/sys`,
`InaccessiblePaths=-/proc/kcore -/proc/kallsyms`, and a restricted
`CapabilityBoundingSet`). `MemoryDenyWriteExecute` is intentionally omitted
because Bun/JavaScriptCore JIT requires W+X mappings, and
`ProtectKernelTunables` is omitted so `/proc/acpi/call` and
`/sys/devices/virtual/powercap` remain writable under `ReadWritePaths=`. On
manual installs `/opt/alfc` stays writable for its in-place config file; on the
Arch package `/usr/lib/alfc` is strictly read-only and writes go only to
`/etc/alfc`.

## Stop and uninstall

Normal shutdown stops admitted work and attempts both BIOS automatic-control
commands within a bounded budget. systemd and OpenRC grant at least 15 seconds
before forced termination. A hung native call or forced kill can still prevent a
confirmed firmware handoff; check shutdown logs when diagnosing control problems.

```sh
sudo /opt/alfc/uninstall.sh
```

This stops the service before deleting files and preserves only the top-level
configuration. To delete it too, run the same command with `--purge`. A failed
service stop or unknown init system aborts removal, leaving files in place.
Removal also refuses a foreign `/usr/bin/alfc` command before touching the
shared `alfc` service name; remove a package installation with its package
manager instead. Symlinked installation roots and service definitions also
cause removal to stop before service mutations.
OpenRC removal deregisters the service from every runlevel, including boot and
custom runlevels, before removing the init script. If stopping succeeds but
disabling the systemd unit or removing any OpenRC runlevel registration fails,
removal returns an error and keeps the installation files and configuration for
retry. The service has been stopped;
it has not been fully uninstalled. Inspect the reported registration failure
and rerun the uninstaller after correcting it.
Remove optional per-user desktop integrations before deleting the backend
release tree; the backend uninstaller only prints these instructions and leaves
user-owned files untouched. Each helper checks its installed metadata/ownership
and requires Python 3:

| Integration    | Manual install                    | Arch package                          | Extracted release         |
| -------------- | --------------------------------- | ------------------------------------- | ------------------------- |
| Plasma widget  | `/opt/alfc/plasmoid/uninstall.sh` | `/usr/lib/alfc/plasmoid/uninstall.sh` | `./plasmoid/uninstall.sh` |
| Omarchy module | `/opt/alfc/omarchy/uninstall.sh`  | `/usr/lib/alfc/omarchy/uninstall.sh`  | `./omarchy/uninstall.sh`  |

See [plasmoid/README.md](plasmoid/README.md) and [OMARCHY.md](OMARCHY.md) for
installation ownership and removal details.

## Troubleshooting

With systemd:

```sh
systemctl status alfc
journalctl -u alfc -f
```

With OpenRC, use `rc-service alfc status`. The generated background service does
not capture stdout/stderr into a dedicated file; stop it and use `run.sh` for
foreground logs when needed.

An execution failure such as systemd `203/EXEC` can indicate an absent executable,
missing execute permission, wrong architecture, or a missing glibc loader. Check
`ls -l /opt/alfc/alfc` and that the archive matches the host. An unavailable fan
backend requires checking module loading, `/proc/acpi/call`, and firmware support.
An unavailable CPU tuner requires checking Intel RAPL sysfs support; it does not
justify treating fan commands as failed. A port conflict must be resolved by
stopping the other instance, not by opening the service on all network interfaces.
If ALFC started before `acpi_call` was loaded, load the module and restart ALFC:

```sh
# systemd
sudo systemctl restart alfc
# OpenRC
sudo rc-service alfc restart
```

Availability is cached for the process; loading the module alone does not
refresh the capability.

ALFC owns its paired ACPI fan writes and Intel RAPL package limits while running.
Review other configured controllers before enabling it: for example,
[`fancontrol` and NBFC](https://wiki.archlinux.org/title/Fan_speed_control) also
control fans, while RAPL tools can write the same
[`constraint_*_power_limit_uw` attributes](https://docs.kernel.org/power/powercap/powercap.html).
Whether they conflict depends on the actual device and configured controls.
CPU governors, energy preferences, and RAPL limits are different controls; the
presence of a power-profile service alone is not proof of conflict. ALFC's
installers do not disable other services or change system power policy. Choose
one owner for overlapping controls and validate behavior on the laptop,
including suspend/resume and service restart.

## KDE Plasma 6 widget

Install QtWebSockets QML support using the package names in
[plasmoid/DEPENDENCIES.md](plasmoid/DEPENDENCIES.md). Then, as the desktop user,
run the helper for your installation layout:

```sh
# Manual install
/opt/alfc/plasmoid/install.sh
# Arch package (alfc-bin)
/usr/lib/alfc/plasmoid/install.sh
# Extracted release
/path/to/alfc/plasmoid/install.sh
```

The helper requires Python 3 to validate package metadata and upgrades an
existing user installation. It explicitly targets the desktop user's data
directory, leaving system-installed copies to their package manager. Add the
widget through Plasma's Add Widgets interface. Remove it with the matching
`uninstall.sh` path (`/opt/alfc/plasmoid/uninstall.sh` for a manual install,
`/usr/lib/alfc/plasmoid/uninstall.sh` for the Arch package, or
`plasmoid/uninstall.sh` from an extracted release) before removing the backend
installation. The helper refuses mismatched metadata that could make KPackage
remove another widget.

The widget depends on the running backend and mirrors its capabilities and
confirmed state. See [plasmoid/README.md](plasmoid/README.md) for supported controls,
connection settings, and runtime test instructions. For development,
`plasmoidviewer -a plasmoid/package` requires the Plasma development tools;
`plasmawindowed org.kde.alfc` opens an installed widget.

## Omarchy desktop integration

Omarchy uses Hyprland and Quickshell rather than Plasma. The optional
status/launcher module is staged under `/opt/alfc/omarchy` by the manual installer
and `/usr/lib/alfc/omarchy` by the AUR `PKGBUILD` `package()` step. Run its
`install.sh` as the desktop user and follow [OMARCHY.md](OMARCHY.md) for supported
versions, runtime packages, configuration, upgrade, removal, and the separate
physical-device validation requirements. The backend and local web UI operate
independently of this module.
