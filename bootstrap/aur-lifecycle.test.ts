import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const aurDirectory = path.resolve(import.meta.dirname, "../aur");
const ownedCommand =
  "{ path=/usr/lib/alfc/alfc ; argv[]=/usr/lib/alfc/alfc ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }";

function renderAurUnit(template: string): string {
  return template
    .replaceAll("@@INSTALL_DIR@@", "/usr/lib/alfc")
    .replace(
      /^Environment=NODE_ENV=production$/m,
      "Environment=NODE_ENV=production\nEnvironment=ALFC_CONFIG_PATH=/etc/alfc/alfc.config.json\nConfigurationDirectory=alfc",
    )
    .replace(
      /^ReadWritePaths=-\/proc\/acpi\/call \/usr\/lib\/alfc -\/sys\/devices\/virtual\/powercap$/m,
      "ReadWritePaths=-/proc/acpi/call -/sys/devices/virtual/powercap",
    );
}

describe("AUR packaging metadata and systemd hardening", () => {
  it("pins !strip/!debug options, trimmed dependencies, /etc/alfc backup, and local SHA-256 digests", async () => {
    const pkgbuild = await readFile(
      path.join(aurDirectory, "PKGBUILD"),
      "utf8",
    );
    expect(pkgbuild).toContain("options=('!strip' '!debug')");
    expect(pkgbuild).toContain("depends=('glibc' 'gcc-libs' 'systemd')");
    expect(pkgbuild).not.toMatch(/depends=\([^)]*'icu'/);
    expect(pkgbuild).toContain('provides=("alfc=${pkgver}")');
    expect(pkgbuild).toContain("backup=('etc/alfc/alfc.config.json')");
    expect(pkgbuild).toContain("cp -a --no-preserve=ownership");
    expect(pkgbuild).not.toContain("cp -r ");
    for (const opt of [
      "python:",
      "qt6-websockets:",
      "plasma-workspace:",
      "kpackage:",
      "quickshell:",
    ]) {
      expect(pkgbuild).toContain(opt);
    }
    expect(pkgbuild).toContain(
      '"${pkgdir}/usr/share/libalpm/scripts/alfc-package-stop"',
    );
    expect(pkgbuild).toContain(
      '"${pkgdir}/usr/share/libalpm/hooks/50-alfc-stop-service.hook"',
    );
    expect(pkgbuild).toContain(
      '"${pkgdir}/usr/share/applications/alfc.desktop"',
    );
    expect(pkgbuild).toContain('"${pkgdir}/etc/alfc/alfc.config.json"');

    const sumsBlock = pkgbuild.match(/sha256sums=\(([\s\S]*?)\)/)?.[1];
    expect(sumsBlock).toBeDefined();
    const sums = Array.from(sumsBlock!.matchAll(/'([^']+)'/g), (m) => m[1]);
    expect(sums).toHaveLength(4);
    expect(sums[0]).toBe("SKIP");

    const localFiles = [
      "alfc-stop-service.hook",
      "alfc-package-stop",
      "alfc.desktop",
    ] as const;
    for (const [index, filename] of localFiles.entries()) {
      const contents = await readFile(path.join(aurDirectory, filename));
      const digest = createHash("sha256").update(contents).digest("hex");
      expect(sums[index + 1], `SHA-256 mismatch for aur/${filename}`).toBe(
        digest,
      );
    }

    const desktop = await readFile(
      path.join(aurDirectory, "alfc.desktop"),
      "utf8",
    );
    expect(desktop).toContain("Exec=xdg-open http://127.0.0.1:5522/");
    expect(desktop).toContain("Categories=System;Monitor;");
    expect(desktop).toContain("Terminal=false");
    expect(desktop).toContain("Icon=computer-laptop");
  });

  it("ships the 0BSD packaging-source license and lists it for AUR submission", async () => {
    const license = await readFile(path.join(aurDirectory, "LICENSE"), "utf8");
    expect(license).toContain("BSD Zero Clause License");
    expect(license).toContain(
      "Permission to use, copy, modify, and/or distribute this software",
    );
    expect(license).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
    const readme = await readFile(path.join(aurDirectory, "README.md"), "utf8");
    expect(readme).toContain("`LICENSE`");
    expect(readme).toMatch(/^- `LICENSE`$/m);
  });

  it("keeps aur/alfc.service aligned with the shared template and Bun-compatible systemd hardening", async () => {
    const template = await readFile(
      path.join(import.meta.dirname, "scripts/linux/alfc.service"),
      "utf8",
    );
    const aurUnit = await readFile(
      path.join(aurDirectory, "alfc.service"),
      "utf8",
    );
    expect(aurUnit).toBe(renderAurUnit(template));

    const requiredDirectives = [
      "After=local-fs.target systemd-modules-load.service",
      "StartLimitIntervalSec=60s",
      "StartLimitBurst=5",
      "Type=exec",
      "Restart=on-failure",
      "RestartSec=5",
      "TimeoutStopSec=15s",
      "ProtectHome=true",
      "ProtectSystem=strict",
      "PrivateTmp=true",
      "PrivateDevices=true",
      "NoNewPrivileges=true",
      "ProtectKernelModules=true",
      "ProtectKernelLogs=true",
      "ProtectControlGroups=true",
      "ProtectClock=true",
      "ProtectHostname=true",
      "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX",
      "RestrictNamespaces=true",
      "RestrictRealtime=true",
      "RestrictSUIDSGID=true",
      "LockPersonality=true",
      "SystemCallArchitectures=native",
      "ReadOnlyPaths=-/proc/sys",
      "InaccessiblePaths=-/proc/kcore -/proc/kallsyms",
      "CapabilityBoundingSet=~CAP_SYS_ADMIN CAP_SYS_MODULE CAP_SYS_PTRACE CAP_SYS_BOOT CAP_SYS_TIME CAP_NET_ADMIN CAP_NET_RAW",
    ];
    for (const unit of [template, aurUnit]) {
      for (const directive of requiredDirectives) {
        expect(unit).toContain(directive);
      }
      // Bun/JSC JIT requires W+X; ProtectKernelTunables conflicts with /proc/acpi/call mount ordering.
      expect(unit).not.toContain("MemoryDenyWriteExecute");
      expect(unit).not.toContain("ProtectKernelTunables");
    }

    expect(aurUnit).toContain("ConfigurationDirectory=alfc");
    expect(aurUnit).toContain(
      "Environment=ALFC_CONFIG_PATH=/etc/alfc/alfc.config.json",
    );
    expect(aurUnit).toContain(
      "ReadWritePaths=-/proc/acpi/call -/sys/devices/virtual/powercap",
    );
    expect(aurUnit).not.toMatch(/^ReadWritePaths=.*\/usr\/lib\/alfc/m);
  });

  it("defines pre_upgrade() in aur/alfc.install with symlink, non-overwrite, and cp -p guards", async () => {
    const installScriptlet = await readFile(
      path.join(aurDirectory, "alfc.install"),
      "utf8",
    );
    const preUpgradeBody = installScriptlet.match(
      /pre_upgrade\(\)\s*\{[\s\S]*?\n\}/,
    )?.[0];
    expect(preUpgradeBody).toBeDefined();
    if (!preUpgradeBody) {
      return;
    }

    expect(preUpgradeBody).toContain(
      'old_config="/usr/lib/alfc/alfc.config.json"',
    );
    expect(preUpgradeBody).toContain('new_dir="/etc/alfc"');
    expect(preUpgradeBody).toContain(
      'new_config="${new_dir}/alfc.config.json"',
    );
    expect(preUpgradeBody).toContain('[ -L "$old_config" ]');
    expect(preUpgradeBody).toContain('[ ! -f "$old_config" ]');
    expect(preUpgradeBody).toContain('[ -L "$new_dir" ]');
    expect(preUpgradeBody).toContain(
      '[ -e "$new_dir" ] && [ ! -d "$new_dir" ]',
    );
    expect(preUpgradeBody).toContain(
      '[ -L "$new_config" ] || [ -e "$new_config" ]',
    );
    expect(preUpgradeBody).toContain('install -dm755 "$new_dir"');
    expect(preUpgradeBody).toContain('cp -p -- "$old_config" "$new_config"');
    expect(preUpgradeBody).toContain(
      "==> Migrated ALFC configuration from ${old_config} to ${new_config}.",
    );
    expect(preUpgradeBody).not.toMatch(/\bmv\b/);
  });
});

describe.skipIf(process.platform === "win32")("AUR service lifecycle", () => {
  let directory: string;
  let log: string;
  let systemdDir: string;
  let stopHelperPath: string;
  let installScriptletPath: string;
  let legacyDir: string;
  let legacyConfigPath: string;
  let etcAlfcDir: string;
  let etcAlfcConfigPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "alfc-aur-lifecycle-"));
    log = path.join(directory, "systemctl.log");
    systemdDir = path.join(directory, "run/systemd/system");
    legacyDir = path.join(directory, "usr/lib/alfc");
    legacyConfigPath = path.join(legacyDir, "alfc.config.json");
    etcAlfcDir = path.join(directory, "etc/alfc");
    etcAlfcConfigPath = path.join(etcAlfcDir, "alfc.config.json");
    await mkdir(systemdDir, { recursive: true });

    const helperSource = await readFile(
      path.join(aurDirectory, "alfc-package-stop"),
      "utf8",
    );
    stopHelperPath = path.join(directory, "alfc-package-stop");
    await writeFile(
      stopHelperPath,
      helperSource.replaceAll("/run/systemd/system", systemdDir),
      { mode: 0o755 },
    );

    const installSource = await readFile(
      path.join(aurDirectory, "alfc.install"),
      "utf8",
    );
    installScriptletPath = path.join(directory, "alfc.install");
    await writeFile(
      installScriptletPath,
      installSource
        .replaceAll("/run/systemd/system", systemdDir)
        .replaceAll(
          "/usr/share/libalpm/scripts/alfc-package-stop",
          stopHelperPath,
        )
        .replaceAll("/usr/lib/alfc/alfc.config.json", legacyConfigPath)
        .replaceAll("/etc/alfc", etcAlfcDir),
      "utf8",
    );

    await writeFile(
      path.join(directory, "systemctl"),
      `#!/bin/sh
printf '%s\\n' "$*" >> "$ALFC_AUR_TEST_LOG"
case "$1" in
  show)
    [ "$ALFC_AUR_TEST_QUERY_FAIL" != 1 ] || exit 31
    printf 'LoadState=%s\\nFragmentPath=%s\\nDropInPaths=%s\\nActiveState=%s\\n' \\
      "$ALFC_AUR_TEST_LOAD" "$ALFC_AUR_TEST_FRAGMENT" "$ALFC_AUR_TEST_DROPINS" "$ALFC_AUR_TEST_STATE"
    printf '%s\\n' "$ALFC_AUR_TEST_EXEC"
    ;;
  is-active)
    case "$ALFC_AUR_TEST_STATE" in active|reloading) exit 0 ;; *) exit 3 ;; esac
    ;;
  is-enabled) [ "$ALFC_AUR_TEST_ENABLED" = 1 ] ;;
  stop)
    [ "$ALFC_AUR_TEST_STOP_FAIL" != 1 ] || exit 47
    printf 'stopped\\n' > "$ALFC_AUR_TEST_STOPPED"
    ;;
  disable) [ "$ALFC_AUR_TEST_DISABLE_FAIL" != 1 ] || exit 53 ;;
  *) exit 61 ;;
esac
`,
      { mode: 0o755 },
    );
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function run(
    name: "hook" | "scriptlet",
    options: {
      state?: string;
      load?: string;
      fragment?: string;
      dropins?: string;
      exec?: string;
      queryFailure?: boolean;
      stopFailure?: boolean;
      disableFailure?: boolean;
      enabled?: boolean;
      offlineChroot?: boolean;
      missingHelper?: boolean;
    } = {},
  ) {
    if (options.offlineChroot) {
      await rm(systemdDir, { recursive: true, force: true });
    }
    if (options.missingHelper) {
      await rm(stopHelperPath, { force: true });
    }
    const env = {
      ...process.env,
      PATH: directory + path.delimiter + process.env.PATH,
      ALFC_AUR_TEST_LOG: log,
      ALFC_AUR_TEST_STOPPED: path.join(directory, "stopped"),
      ALFC_AUR_TEST_LOAD: options.load ?? "loaded",
      ALFC_AUR_TEST_FRAGMENT:
        options.fragment ?? "/usr/lib/systemd/system/alfc.service",
      ALFC_AUR_TEST_DROPINS: options.dropins ?? "",
      ALFC_AUR_TEST_EXEC: options.exec ?? `ExecStart=${ownedCommand}`,
      ALFC_AUR_TEST_STATE: options.state ?? "active",
      ALFC_AUR_TEST_QUERY_FAIL: options.queryFailure ? "1" : "0",
      ALFC_AUR_TEST_STOP_FAIL: options.stopFailure ? "1" : "0",
      ALFC_AUR_TEST_DISABLE_FAIL: options.disableFailure ? "1" : "0",
      ALFC_AUR_TEST_ENABLED: options.enabled ? "1" : "0",
    };
    if (name === "scriptlet") {
      return execute(
        "bash",
        [
          "-c",
          'source "$1"; pre_remove',
          "alfc-aur-fixture",
          installScriptletPath,
        ],
        { env },
      );
    }
    const hook = await readFile(
      path.join(aurDirectory, "alfc-stop-service.hook"),
      "utf8",
    );
    // Execute the hook's installed entrypoint with /run/systemd/system and
    // systemctl isolated. No actual package database, service manager, or hardware runs.
    const entrypoint = hook.match(/^Exec = (.+)$/m)?.[1];
    expect(entrypoint).toBe("/usr/share/libalpm/scripts/alfc-package-stop");
    return execute("sh", [stopHelperPath], {
      env,
    });
  }

  it.each([
    "active",
    "reloading",
    "activating",
    "deactivating",
    "inactive",
    "failed",
  ])("waits for a stop even when the loaded service is %s", async (state) => {
    await run("hook", { state });
    expect(await readFile(path.join(directory, "stopped"), "utf8")).toBe(
      "stopped\n",
    );
    const commands = (await readFile(log, "utf8")).trim().split("\n");
    expect(commands).toEqual([
      "show alfc.service --property=LoadState,FragmentPath,ExecStart",
      "stop alfc.service",
    ]);
  });

  it("exits cleanly in offline chroots when /run/systemd/system is absent", async () => {
    await run("hook", { offlineChroot: true });
    await expect(readFile(log, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
    await run("scriptlet", { offlineChroot: true, enabled: true });
    await expect(readFile(log, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("allows policy drop-ins that preserve the effective owned command", async () => {
    await run("hook", {
      dropins:
        "/usr/lib/systemd/system/service.d/10-timeout-abort.conf /etc/systemd/system/alfc.service.d/environment.conf",
    });
    expect(await readFile(log, "utf8")).toContain("stop alfc.service\n");
  });

  it.each([
    { fragment: "/etc/systemd/system/alfc.service" },
    { fragment: "/run/systemd/system/alfc.service" },
    {
      exec: "ExecStart={ path=/opt/alfc/alfc ; argv[]=/opt/alfc/alfc ; ignore_errors=no ; pid=12 }",
    },
    {
      exec: `ExecStart=${ownedCommand.replace("argv[]=/usr/lib/alfc/alfc ;", "argv[]=/usr/lib/alfc/alfc --foreign ;")}`,
    },
    { exec: `ExecStart=${ownedCommand}\nExecStart=${ownedCommand}` },
    { exec: `ExecStart=${ownedCommand} ${ownedCommand}` },
    { exec: "" },
    { load: "not-found", fragment: "", exec: "" },
    { queryFailure: true },
  ])("refuses unverified or replaced service identity: %j", async (options) => {
    await expect(run("hook", options)).rejects.toMatchObject({ code: 1 });
    expect(await readFile(log, "utf8")).not.toContain("stop alfc.service");
    await expect(readFile(path.join(directory, "stopped"))).rejects.toThrow();
  });

  it("propagates the stop failure for AbortOnFail without deregistering", async () => {
    await expect(run("hook", { stopFailure: true })).rejects.toMatchObject({
      code: 47,
    });
    expect(await readFile(log, "utf8")).not.toContain("disable");
    await expect(readFile(path.join(directory, "stopped"))).rejects.toThrow();
  });

  it.each(["activating", "deactivating"])(
    "verifies ownership and stops via helper before disabling while %s",
    async (state) => {
      await run("scriptlet", { state, enabled: true });
      expect((await readFile(log, "utf8")).trim().split("\n")).toEqual([
        "show alfc.service --property=LoadState,FragmentPath,ExecStart",
        "stop alfc.service",
        "is-enabled --quiet alfc.service",
        "disable alfc.service",
      ]);
    },
  );

  it("refuses to stop or disable a foreign unit in pre_remove when the hook was masked", async () => {
    await expect(
      run("scriptlet", {
        fragment: "/etc/systemd/system/alfc.service",
        enabled: true,
      }),
    ).rejects.toMatchObject({ code: 1 });
    const commands = (await readFile(log, "utf8")).trim().split("\n");
    expect(commands).toEqual([
      "show alfc.service --property=LoadState,FragmentPath,ExecStart",
    ]);
  });

  it("refuses to touch alfc.service in pre_remove if the ownership helper is missing", async () => {
    await expect(
      run("scriptlet", { missingHelper: true, enabled: true }),
    ).rejects.toMatchObject({ code: 1 });
    await expect(readFile(log, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("preserves the fallback stop failure instead of disabling the service", async () => {
    await expect(
      run("scriptlet", { stopFailure: true, enabled: true }),
    ).rejects.toMatchObject({ code: 47 });
    expect((await readFile(log, "utf8")).trim().split("\n")).toEqual([
      "show alfc.service --property=LoadState,FragmentPath,ExecStart",
      "stop alfc.service",
    ]);
  });

  function runPreUpgrade() {
    return execute(
      "bash",
      [
        "-c",
        'source "$1"; pre_upgrade',
        "alfc-aur-fixture",
        installScriptletPath,
      ],
      { env: process.env },
    );
  }

  it("reports the fallback deregistration failure after the stop", async () => {
    await expect(
      run("scriptlet", { disableFailure: true, enabled: true }),
    ).rejects.toMatchObject({ code: 53 });
    expect(await readFile(path.join(directory, "stopped"), "utf8")).toBe(
      "stopped\n",
    );
  });

  it("migrates a regular legacy config with mode 0600 and preserves contents and permissions in pre_upgrade", async () => {
    const legacyContent = '{"fanMode":"fixed","fixedSpeed":72}\n';
    await mkdir(legacyDir, { recursive: true });
    await writeFile(legacyConfigPath, legacyContent, { mode: 0o600 });
    await chmod(legacyConfigPath, 0o600);

    const { stdout } = await runPreUpgrade();
    expect(stdout).toContain(
      `==> Migrated ALFC configuration from ${legacyConfigPath} to ${etcAlfcConfigPath}.`,
    );
    expect(await readFile(etcAlfcConfigPath, "utf8")).toBe(legacyContent);
    expect((await stat(etcAlfcConfigPath)).mode & 0o777).toBe(0o600);
    expect((await stat(etcAlfcDir)).mode & 0o777).toBe(0o755);
    expect(await readFile(legacyConfigPath, "utf8")).toBe(legacyContent);
  });

  it("leaves an existing /etc/alfc/alfc.config.json untouched in pre_upgrade", async () => {
    const legacyContent = '{"fanMode":"fixed","fixedSpeed":80}\n';
    const existingContent = '{"fanMode":"auto"}\n';
    await mkdir(legacyDir, { recursive: true });
    await writeFile(legacyConfigPath, legacyContent, { mode: 0o600 });
    await mkdir(etcAlfcDir, { recursive: true });
    await writeFile(etcAlfcConfigPath, existingContent, { mode: 0o600 });

    const { stdout } = await runPreUpgrade();
    expect(stdout).not.toContain("Migrated ALFC configuration");
    expect(await readFile(etcAlfcConfigPath, "utf8")).toBe(existingContent);
  });

  it("skips pre_upgrade migration when the legacy source is a symlink", async () => {
    const outsideTarget = path.join(directory, "outside-legacy.json");
    await writeFile(outsideTarget, '{"fanMode":"fixed"}\n', { mode: 0o600 });
    await mkdir(legacyDir, { recursive: true });
    await symlink(outsideTarget, legacyConfigPath);

    const { stdout } = await runPreUpgrade();
    expect(stdout).not.toContain("Migrated ALFC configuration");
    await expect(lstat(etcAlfcDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("skips pre_upgrade migration when /etc/alfc is a symlink", async () => {
    const outsideDir = path.join(directory, "outside-etc");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(legacyConfigPath, '{"fanMode":"fixed"}\n', {
      mode: 0o600,
    });
    await mkdir(outsideDir, { recursive: true });
    await mkdir(path.dirname(etcAlfcDir), { recursive: true });
    await symlink(outsideDir, etcAlfcDir);

    const { stdout } = await runPreUpgrade();
    expect(stdout).not.toContain("Migrated ALFC configuration");
    expect((await lstat(etcAlfcDir)).isSymbolicLink()).toBe(true);
    await expect(
      lstat(path.join(outsideDir, "alfc.config.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("skips pre_upgrade migration when the destination file is a symlink", async () => {
    const danglingTarget = path.join(directory, "should-not-be-created.json");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(legacyConfigPath, '{"fanMode":"fixed"}\n', {
      mode: 0o600,
    });
    await mkdir(etcAlfcDir, { recursive: true });
    await symlink(danglingTarget, etcAlfcConfigPath);

    const { stdout } = await runPreUpgrade();
    expect(stdout).not.toContain("Migrated ALFC configuration");
    expect((await lstat(etcAlfcConfigPath)).isSymbolicLink()).toBe(true);
    await expect(lstat(danglingTarget)).rejects.toMatchObject({
      code: "ENOENT",
    });

    const existingTarget = path.join(directory, "existing-target.json");
    await writeFile(existingTarget, '{"keep":true}\n', { mode: 0o600 });
    await rm(etcAlfcConfigPath, { force: true });
    await symlink(existingTarget, etcAlfcConfigPath);

    const secondRun = await runPreUpgrade();
    expect(secondRun.stdout).not.toContain("Migrated ALFC configuration");
    expect(await readFile(existingTarget, "utf8")).toBe('{"keep":true}\n');
  });

  it("skips pre_upgrade migration safely when /etc/alfc exists as a regular file", async () => {
    await mkdir(legacyDir, { recursive: true });
    await writeFile(legacyConfigPath, '{"fanMode":"fixed"}\n', {
      mode: 0o600,
    });
    await mkdir(path.dirname(etcAlfcDir), { recursive: true });
    await writeFile(etcAlfcDir, "not-a-directory\n", "utf8");

    const { stdout } = await runPreUpgrade();
    expect(stdout).not.toContain("Migrated ALFC configuration");
    expect(await readFile(etcAlfcDir, "utf8")).toBe("not-a-directory\n");
  });

  it("no-ops cleanly in pre_upgrade when the legacy source does not exist", async () => {
    const { stdout } = await runPreUpgrade();
    expect(stdout.trim()).toBe("");
    await expect(lstat(etcAlfcDir)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
