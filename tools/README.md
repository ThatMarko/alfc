# Repository tools

Contributor-only utilities in `tools/` are not copied into release archives or
installed package documentation. Run them from the repository root with the
pinned toolchain unless a section notes otherwise. They do not install
services or touch hardware.

## Contents

- [`check_docs.py`](#check_docspy)
- [`check-cloud-runtime.sh`](#check-cloud-runtimesh)
- [`ensure-ubuntu-apt-sources.sh`](#ensure-ubuntu-apt-sourcessh)
- [`zip-release.ts`](#zip-releasets)
- [`zip_release.test.ts`](#zip-release-test)

## `check_docs.py`

Validates local Markdown destinations and heading anchors, ignoring fenced
placeholder examples and external URLs. Without arguments it scans tracked and
untracked non-ignored Markdown in the repository; with a directory argument it
scans every Markdown file under that staged documentation root and rejects
links that escape the root.

```bash
python3 tools/check_docs.py
python3 tools/check_docs.py /path/to/extracted-release
```

It is read-only. CI and `bun run check:docs` use it for source checks;
`build.sh` and the release workflow use it against staged archive trees.

## `check-cloud-runtime.sh`

Read-only preflight for cloud/dev-image shells. It checks that `bun` reports
exactly `1.4.5` and `node` reports `v24.22.0` (the tested CI pins) on `PATH`,
prints activation guidance, and exits nonzero on mismatch or missing runtime.
It never installs or changes runtimes and does not relax `package.json` engine
minima. The tracked `.hoplite` cloud setup runs it before a frozen install.

```bash
sh tools/check-cloud-runtime.sh
```

## `ensure-ubuntu-apt-sources.sh`

Ubuntu CI-only repair for an empty `/etc/apt/sources.list.d/ubuntu.sources` on
GitHub Actions Ubuntu runners. It reads `/etc/os-release`; on non-Ubuntu systems
it exits without changes. On Ubuntu it only acts when the sources file is
empty and no active `deb` lines exist in `/etc/apt/sources.list`, then writes a
signed archive/security sources file using root or `sudo`.

Do not run this blindly on a developer workstation or a non-Ubuntu
distribution; it is a workflow workaround for a specific runner-image issue.
It mutates `/etc/apt/sources.list.d/ubuntu.sources` only in that empty-file
case.

## `zip-release.ts`

Deterministic ZIP writer used by `build.bat`, the release workflow, and the
deterministic archive checks. It sorts entries, normalizes permissions and
timestamps from `SOURCE_DATE_EPOCH`, stores directory-aware relative paths, and
fails on invalid roots, oversized entries, or ZIP64 limits. The archive root
must be a relative POSIX path with no empty, dot, or parent segments.

```bash
bun tools/zip-release.ts dist/alfc dist/alfc.zip --root alfc
```

It writes only the requested output archive (creating its parent directory if
needed); it does not modify the input tree. `SOURCE_DATE_EPOCH` must be a
non-negative whole number of seconds when set; invalid values fail rather than
silently choosing a timestamp. It does not run tests or publish artifacts.

<a id="zip-release-test"></a>

## `zip_release.test.ts`

Vitest regression for the deterministic writer (ordering, timestamps,
permissions, compression method, root validation, and invalid epoch cases). Run
it with the normal unit suite or directly:

```bash
bunx vitest run tools/zip_release.test.ts
```
