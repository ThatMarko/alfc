# Configuration reference

ALFC keeps all persistent settings in one JSON file, `alfc.config.json`. This
page is the canonical reference for its location, fields, validation, atomic
saving, and manual recovery. For the dashboard workflow, see
[OPERATIONS.md](OPERATIONS.md#configuration); for platform installation paths,
see [LINUX.md](LINUX.md) and [WINDOWS.md](WINDOWS.md).

## Contents

- [File locations and precedence](#file-locations-and-precedence)
- [Example configuration](#example-configuration)
- [Field reference](#field-reference)
- [Loading and validation rules](#loading-and-validation-rules)
- [Saving and atomic replacement](#saving-and-atomic-replacement)
- [Manual edit, backup, and restore](#manual-edit-backup-and-restore)
- [Upgrades and migration](#upgrades-and-migration)
- [Source of truth](#source-of-truth)

## File locations and precedence

The config path is selected at startup, independently of `NODE_ENV`:

| Condition                                              | Config path                                                                           | Persistence                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `ALFC_CONFIG_PATH` is set to a non-empty trimmed value | Resolved path from that environment variable; null bytes are rejected at startup      | Production writes; development still skips saving                          |
| Compiled executable (`alfc` or `alfc.exe`)             | `alfc.config.json` beside `process.execPath`                                          | Production writes                                                          |
| Uncompiled source, including `NODE_ENV=production`     | Repository-root `alfc.config.json`                                                    | Production writes; development (`bun run --cwd server start`) skips saving |
| Packaged manual Linux install                          | `/opt/alfc/alfc.config.json`                                                          | Production writes                                                          |
| Arch package template (`alfc-bin`, unpublished)        | `/etc/alfc/alfc.config.json` via `ALFC_CONFIG_PATH` and `ConfigurationDirectory=alfc` | Production writes; `/usr/lib/alfc` stays read-only                         |
| Windows release folder                                 | `alfc.config.json` beside `alfc.exe`                                                  | Production writes; edit or delete under `C:\Program Files` with elevation  |

Setting `ALFC_CONFIG_PATH` overrides the compiled-executable and source
locations. A relative value is resolved by the process; prefer an absolute
path. The service does not reread the file while running: a manual edit is read
at the next start and can be overwritten by the next save from the running
service.

## Example configuration

The built-in defaults are the seven fields shown here:

```json
{
  "cpuFanTable": [
    [40, 15],
    [83, 50],
    [88, 100]
  ],
  "gpuFanTable": [
    [40, 15],
    [78, 50],
    [83, 100]
  ],
  "doFixedSpeed": false,
  "fixedPercentage": 50,
  "gpuBoost": true,
  "pl1": 37,
  "pl2": 106
}
```

The 37 W / 106 W limits are historical defaults, not recommendations for every
CPU. Accepted input bounds are validation limits, not hardware safety ratings.

## Field reference

| Field             | JSON type                   | Default                      | Accepted values                                                                                                                                                       | Effect                                                                     |
| ----------------- | --------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `cpuFanTable`     | array of `[number, number]` | `[[40,15],[83,50],[88,100]]` | Non-empty, at most 16 rows; temperatures `0..90` °C strictly increasing; fan `0..100`% non-decreasing; last entry at least `85%` by `90°C`; fractional values allowed | Automatic-mode CPU temperature threshold curve                             |
| `gpuFanTable`     | array of `[number, number]` | `[[40,15],[78,50],[83,100]]` | Same constraints as `cpuFanTable`                                                                                                                                     | Automatic-mode GPU temperature threshold curve                             |
| `doFixedSpeed`    | boolean                     | `false`                      | `true` or `false`                                                                                                                                                     | `true` selects fixed mode; `false` uses automatic curves                   |
| `fixedPercentage` | number                      | `50`                         | Whole number `0..100`                                                                                                                                                 | Fan speed used in fixed mode; can be stored while automatic mode is active |
| `gpuBoost`        | boolean                     | `true`                       | `true` or `false`                                                                                                                                                     | Saved GPU boost setting, applied at startup when the feature is available  |
| `pl1`             | number                      | `37`                         | Whole number `15..115`, no higher than `pl2`                                                                                                                          | Long-term CPU power limit in watts                                         |
| `pl2`             | number                      | `106`                        | Whole number `15..150`, no lower than `pl1`                                                                                                                           | Short-term CPU power limit in watts                                        |

Curves are step functions, not linear interpolation: each point's speed applies
from its temperature up to the next point; below the first point, the first
point's speed applies. Both fans follow the higher CPU/GPU target because the
heat pipes are shared. See [ARCHITECTURE.md](ARCHITECTURE.md#fan-control-in-brief)
for ramping, emergency fail-hot behavior, the 95 °C full-speed latch, and
sensor-failure rules.

## Loading and validation rules

The loader applies the same curve, fixed-percentage, and power-limit checks used
for live requests:

- **Unreadable, unparseable, or non-object file:** ALFC logs the failure and
  uses all defaults. A missing file is also treated as absent defaults.
- **Parseable object with invalid or missing fields:** valid field groups are
  preserved; invalid or missing groups reset individually to their defaults.
  `pl1` and `pl2` are validated as one pair and reset together when either
  limit is invalid or the pair violates `pl1 <= pl2`.
- **Unknown fields:** ignored. Capability flags (`isFanControlAvailable`,
  `isGpuBoostAvailable`, `isCpuTuningAvailable`) and `restartRequired` describe
  the running machine and can never be injected through the file; they are
  recomputed at every start.
- **Partial or corrupt migrations:** a legacy file with a widened or invalid
  curve or an out-of-range power limit keeps its other valid settings and
  resets only the affected group. The next client change in production saves a
  complete current-schema file.

The active writer never persists keys outside the seven settings fields. See
[common/PROTOCOL.md](common/PROTOCOL.md#state-snapshot-schema) for the wire
snapshot types and [common/COMPATIBILITY.md](common/COMPATIBILITY.md) for
legacy client behavior.

## Saving and atomic replacement

Production saves happen after commands are serialized in the shared mutation
queue. A change is applied in memory first only after hardware accepts it (where
hardware is involved); the new setting remains active even if saving fails.

- **Temporary file:** ALFC writes `<configured config path>.tmp` (default
  `alfc.config.json.tmp`) in the same directory as the config file. A leftover
  entry at that path is removed by name, then a fresh file is created with
  `O_CREAT | O_EXCL | O_NOFOLLOW`; a symlink or hard link at the staging path is
  unlinked without following it or touching linked targets. A directory or
  other non-unlinkable entry rejects the save with `PERSISTENCE_ERROR`.
- **Permissions:** creating a missing config uses mode `0600`. Replacing an
  existing POSIX config preserves its existing permission bits. Windows uses
  ordinary writable/read-only semantics and does not manage ACLs.
- **Durability:** the temporary file contents are fsynced before rename over
  the config path. The directory entry itself is not fsynced, so sudden power
  loss can discard the newest save while leaving the previous file intact.
  Saves replace a symlinked config path with a regular file instead of writing
  through the link.
- **Failures:** if the save fails after the setting became active, the new
  state is broadcast and the client receives `PERSISTENCE_ERROR`. ALFC does not
  claim the hardware or active state reverted. A failed native operation does
  not commit the new configuration, and clients must not infer physical
  rollback from an error response.
- **Development:** `bun run --cwd server start` keeps validated changes in
  memory and deliberately skips all config writes.

## Manual edit, backup, and restore

Stop the service before editing the file by hand; the running service keeps its
in-memory state and its next save overwrites manual changes.

Linux systemd example (use the config path for your installation; the Arch
template uses `/etc/alfc/alfc.config.json`):

```bash
sudo systemctl stop alfc
sudo cp /etc/alfc/alfc.config.json /etc/alfc/alfc.config.json.bak
sudoedit /etc/alfc/alfc.config.json
sudo systemctl start alfc
```

Windows PowerShell example in an elevated terminal:

```powershell
Stop-Service alfc
Copy-Item .\alfc.config.json .\alfc.config.json.bak
notepad .\alfc.config.json
Start-Service alfc
```

To restore a backup, stop the service, copy the backup over the config path
with the original permissions, and start the service again. On Linux, keep the
file mode restrictive (`0600` or the existing package-managed permissions). Use
the web UI or Plasma widget for routine edits so validation and atomic saving
run normally.

## Upgrades and migration

Upgrade paths and configuration retention are platform-specific:

- **Manual Linux install:** rerun the new release's `install.sh`; it stops the
  service, replaces files in `/opt/alfc`, and keeps `alfc.config.json`.
- **Arch package template:** pacman keeps an edited
  `/etc/alfc/alfc.config.json` as a `.pacsave` backup; restart the service after
  upgrading. See [aur/README.md](aur/README.md) for migration between manual
  and package installs and for the unpublished package caveat.
- **Windows:** releases are self-contained folders. Uninstall the service from
  the old folder if moving, copy `alfc.config.json` into the new folder, and
  install from the new folder. See
  [WINDOWS.md](WINDOWS.md#upgrade-or-move-to-a-new-release).
- **Widget and Omarchy clients:** keep separately installed desktop clients at a
  protocol-compatible version with the service; protocol 1.1 request
  correlation is required by current clients. See
  [common/COMPATIBILITY.md](common/COMPATIBILITY.md).

Before replacing a working installation, follow the archive verification and
backup guidance in [VERIFYING_RELEASES.md](VERIFYING_RELEASES.md).

## Source of truth

The executable behavior is defined by
[`common/validation.ts`](https://github.com/ThatMarko/alfc/blob/master/common/validation.ts),
[`common/protocol.ts`](https://github.com/ThatMarko/alfc/blob/master/common/protocol.ts),
[`server/state/index.ts`](https://github.com/ThatMarko/alfc/blob/master/server/state/index.ts),
and the defaults in [`alfc.config.json`](alfc.config.json). If this page and the
code disagree, treat the code and the issue tracker as authoritative and update
this reference.
