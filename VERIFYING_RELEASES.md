# Verifying releases

Use this guide to check that an ALFC download matches its published checksum,
inspect archive contents before running it with elevation, and back out a bad
upgrade without losing your settings. For release production and publication
steps, see [RELEASING.md](RELEASING.md).

**Checksums are integrity checks, not a detached signature.** `SHA256SUMS`
helps detect a corrupted or modified download when compared with the checksum
published in the same GitHub release; it does not prove who created the
archive. Download releases only from the official
[repository releases page](https://github.com/ThatMarko/alfc/releases), and
never run an unverified archive with root/Administrator privileges.

## Contents

- [Files in a release](#files-in-a-release)
- [Verify the checksum on Linux](#verify-the-checksum-on-linux)
- [Verify the checksum on Windows](#verify-the-checksum-on-windows)
- [Inspect the archive before installing](#inspect-the-archive-before-installing)
- [Back up and restore settings](#back-up-and-restore-settings)
- [Upgrade, move, or roll back](#upgrade-move-or-roll-back)
- [Report a verification problem](#report-a-verification-problem)

## Files in a release

A GitHub release contains the platform archives, the standalone
`org.kde.alfc.plasmoid` asset, and a `SHA256SUMS` file covering the published
assets. The release workflow and [RELEASING.md](RELEASING.md) list the exact
contents for each platform. The Linux archive includes the
backend, web UI, service scripts, docs, Plasma/Omarchy assets, and screenshot.
The standard Windows archive includes `alfc.exe`, the frontend, config, service
scripts, `WmiDll.dll`, and WinSW wrapper files; it does not include the
experimental CPUOC/SDK components.

## Verify the checksum on Linux

Download `SHA256SUMS` and the archive into the same directory, then verify from
that directory:

```bash
sha256sum --check SHA256SUMS
```

If you downloaded only one asset, verify that line while allowing the other
missing assets to be reported as ignored:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

A successful line ends in `OK`. Any `FAILED` line means the file does not match
the published checksum; delete the download and fetch it again from the release
page. `SHA256SUMS` uses the conventional `sha256sum` format: a 64-character hex
digest, two spaces, and the asset filename.

## Verify the checksum on Windows

In elevated PowerShell only if you need elevation to read the download folder;
the verification itself does not require administrator rights:

```powershell
Select-String -Path .\SHA256SUMS -Pattern 'windows-x64\.zip$'
Get-FileHash .\alfc-v<version>-windows-x64.zip -Algorithm SHA256 | Format-List
```

Compare the 64-character hexadecimal `Hash` from `Get-FileHash` with the digest
on the matching filename line in `SHA256SUMS`; hexadecimal comparison is
case-insensitive. If the lines do not match, do not extract or run the archive.
The same check works for `org.kde.alfc.plasmoid` or any other downloaded asset.

## Inspect the archive before installing

On Linux, list the archive members without extracting or running anything:

```bash
tar -tzf alfc-v<version>-linux-x64.tar.gz | head -n 40
```

The archive has a single top-level `alfc-v<version>-linux-x64/` directory with
`alfc`, `frontend/`, `alfc.config.json`, service scripts, docs, and desktop
integration assets. Verify that the expected executable and scripts are present
before extracting; follow [LINUX.md](LINUX.md) for installation as root.

On Windows, inspect the archive without running its scripts:

```powershell
Expand-Archive .\alfc-v<version>-windows-x64.zip -DestinationPath .\alfc-check
Get-ChildItem .\alfc-check\alfc | Select-Object Name
```

Confirm that the extracted folder contains `alfc.exe`, `frontend\`,
`alfc.config.json`, `WmiDll.dll`, the WinSW wrapper and XML, and the install/run
scripts before running `install.bat` as Administrator. Keep `C:\Program Files`
or wherever you install ALFC writable only by administrators.

## Back up and restore settings

Settings live in one file; the exact path depends on the installation:

| Installation                                    | Config file                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| Manual Linux `/opt/alfc`                        | `/opt/alfc/alfc.config.json`                                       |
| Arch package template (`alfc-bin`, unpublished) | `/etc/alfc/alfc.config.json`                                       |
| Extracted Linux or Windows release folder       | `alfc.config.json` beside the executable                           |
| Source development                              | Repository-root `alfc.config.json` (development never saves to it) |

Stop the service before copying or restoring the file so a running save cannot
overwrite your copy:

```bash
# Linux example; use the path for your installation.
sudo systemctl stop alfc
sudo cp /opt/alfc/alfc.config.json /opt/alfc/alfc.config.json.bak
```

```powershell
# Windows example in an elevated terminal.
Stop-Service alfc
Copy-Item .\alfc.config.json .\alfc.config.json.bak
```

To restore, stop the service, copy the backup back with the original permissions
(`0600` or package-managed permissions on Linux), and start the service. See
[CONFIGURATION.md](CONFIGURATION.md) for field bounds and migration behavior.

## Upgrade, move, or roll back

- **Manual Linux install:** run the new release's `install.sh`. It stops the
  service, replaces `/opt/alfc`, and keeps `alfc.config.json`. To roll back,
  download the previous verified release, stop the service, and run its
  `install.sh`; keep a copy of your config first.
- **Arch package template:** pacman preserves an edited
  `/etc/alfc/alfc.config.json` as a `.pacsave` backup; see
  [aur/README.md](aur/README.md) for package-specific migration and rollback
  caveats. The package is unpublished; do not treat the checked-in template as
  an installed package.
- **Windows:** releases are self-contained folders. To move or roll back,
  uninstall the service from the old folder, copy `alfc.config.json` into the
  chosen verified release folder, and install from that folder. Do not run two
  installations at once; only one service can own port 5522.
- **Plasma widget (`org.kde.alfc.plasmoid`):** KPackage only upgrades when the
  new numeric `KPlugin.Version` is greater; prerelease suffixes are ignored.
  To move between numeric-equal versions, run `./plasmoid/uninstall.sh` and then
  `./plasmoid/install.sh`. Uninstalling and reinstalling preserves Plasma's
  applet configuration; see [plasmoid/README.md](plasmoid/README.md#installation-and-removal).
- **Omarchy module:** rerun `bash omarchy/install.sh` from the verified release
  to replace owned module files, then reload the shell configuration. Unrelated
  files and inline settings are preserved; see [OMARCHY.md](OMARCHY.md#upgrade-and-remove).

Never bypass signature or checksum verification to make a failed install
succeed. If a checksum fails, discard the file and report the mismatch rather
than trying the archive on a laptop.

## Report a verification problem

Open a bug report through
[the issue templates](https://github.com/ThatMarko/alfc/issues/new/choose) with
the release tag, asset name, expected checksum line, and the output of your
checksum command (redact usernames or unrelated paths). Use the
[hardware report template](https://github.com/ThatMarko/alfc/issues/new?template=hardware_report.yml&title=%5BHardware+report%5D+)
for device support results. For security-sensitive download or packaging
problems, follow [SECURITY.md](SECURITY.md) instead of a public issue.
