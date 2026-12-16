# Hardware and platform support

ALFC targets compatible Gigabyte Aorus/Aero laptops. Support is detected at
runtime per function and is never a certification of a model, BIOS version, or
laptop. This guide explains what is tested, how to read the community report
table, and what to include in a hardware report.

## Contents

- [Supported versus certified](#supported-versus-certified)
- [Function support matrix](#function-support-matrix)
- [Community report history](#community-report-history)
- [Collect a hardware report](#collect-a-hardware-report)
- [Related guides](#related-guides)

## Supported versus certified

The backend probes fan control, GPU boost, and CPU power tuning independently at
startup. A supported fan controller does not establish CPU-tuning or GPU-boost
support, and a model name alone does not establish firmware compatibility.

- **Linux:** fan control, sensors, and GPU boost require the `acpi_call` kernel
  module and compatible firmware methods in `/proc/acpi/call`. CPU power limits
  require an enabled, readable Intel RAPL package-zero zone; ALFC never enables
  a disabled zone and manages only package zero.
- **Windows:** fan control, sensors, and GPU boost require the vendor WMI
  provider (`GB_WMIACPI_Get`/`GB_WMIACPI_Set` classes) through `WmiDll.dll`
  beside `alfc.exe` and an elevated token. Standard archives omit the
  experimental CPUOC/legacy Intel SDK adapter; CPU tuning on Windows remains
  unverified.
- Detection happens once per start. Fixing a missing prerequisite requires
  restarting the service.

Capability results and troubleshooting are documented in
[OPERATIONS.md](OPERATIONS.md#diagnosing-an-unavailable-feature),
[LINUX.md](LINUX.md), and [WINDOWS.md](WINDOWS.md). Native limitations and
historical evidence are in [PORTING_REVIEW.md](PORTING_REVIEW.md).

## Function support matrix

| Function                          | Linux                                                    | Windows                                                               |
| --------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| Fan control and temperature reads | `acpi_call`, with compatible firmware methods            | ABI 2 `WmiDll.dll`, with compatible vendor WMI provider               |
| GPU boost                         | Supported vendor ACPI method, when detected              | Supported vendor WMI method, when detected                            |
| CPU power limits                  | Writable Intel RAPL constraints, when detected           | Optional experimental CPUOC adapter; not included in release archives |
| Desktop integration               | KDE Plasma 6 widget; Omarchy 4.0.4–4.6.0 status/launcher | Use the web UI                                                        |

The bundled Intel SDK is a legacy managed .NET Framework assembly with
additional XTU/WCF dependencies. Its presence does not make the experimental
.NET 8 NativeAOT CPUOC adapter deployable. NativeAOT publishing and actual
driver compatibility remain unverified; Windows version alone does not
determine whether CPU tuning works.

## Community report history

These are historical community reports from earlier ALFC implementations, not
certification of the current native bindings:

| Model        | Fan control reports  | CPU limit reports | GPU boost reports    |
| ------------ | -------------------- | ----------------- | -------------------- |
| Aorus 15G    | Windows 10/11, Linux | Windows 10, Linux | Windows 10/11, Linux |
| Aorus 15G XC | Windows 10, Linux    | Windows 10, Linux | Unconfirmed          |
| Aorus 15P XD | Windows 10           | Windows 10        | Unconfirmed          |
| Aorus 15 FSB | Windows 11           | Unconfirmed       | Unconfirmed          |
| Aorus 5 SE4  | Windows 11           | Unconfirmed       | Unconfirmed          |
| Aero 15 SA   | Windows 10/11, Linux | Unconfirmed       | Unconfirmed          |

GPU boost methods are particularly model-dependent. Report the exact model,
firmware, OS, driver, and ALFC revision when confirming support.

## Collect a hardware report

Use the
[hardware report template](https://github.com/ThatMarko/alfc/issues/new?template=hardware_report.yml&title=%5BHardware+report%5D+)
and include:

1. **Laptop identity:** exact model, BIOS/firmware version, and hardware
   revision if known.
2. **Operating system:** OS version, Linux kernel/distro or Windows build, and
   relevant firmware/module versions.
3. **Drivers/tooling:** GPU and Intel chipset/driver versions for power
   behavior; `acpi_call` module status on Linux or WMI provider presence on
   Windows.
4. **ALFC revision:** release tag or git commit, plus install method (manual,
   AUR template, extracted release, or source).
5. **What worked and failed:** which capabilities initialized, exact fan/
   temperature/GPU-boost/power-limit controls exercised, and any partial
   initialization or failed method call.
6. **Redacted logs:** the startup log from `[Server] Checking permissions...`
   through `[Server] Start finished` (or the first error), plus relevant
   failures. See [ERRORS_AND_LOGS.md](ERRORS_AND_LOGS.md#where-logs-live) and
   [OPERATIONS.md](OPERATIONS.md#logs) for log locations. Remove usernames,
   paths, serial numbers, or other personal data before posting.

Physical results must be reported as observed on that machine; mocked,
browser, headless Qt, or CI results are not hardware certification. Never post
security-sensitive details in a public hardware issue; follow
[SECURITY.md](SECURITY.md) instead.

## Related guides

- [LINUX.md](LINUX.md) — kernel module, installation, and Linux troubleshooting
- [WINDOWS.md](WINDOWS.md) — WMI provider, service setup, and Windows troubleshooting
- [OPERATIONS.md](OPERATIONS.md) — startup health, dashboard states, and logs
- [CONFIGURATION.md](CONFIGURATION.md) — accepted value bounds and defaults
- [common/COMPATIBILITY.md](common/COMPATIBILITY.md) — protocol and platform scope
- [MAINTENANCE_REVIEW.md](MAINTENANCE_REVIEW.md) — historical validation evidence
