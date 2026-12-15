import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import path from "node:path";

const {
  readConfigMock,
  renameMock,
  unlinkMock,
  statMock,
  openMock,
  fileMock,
  fsConstantsMock,
  stateRuntime,
} = vi.hoisted(() => {
  const fileMock = {
    chmod: vi.fn(),
    writeFile: vi.fn(),
    sync: vi.fn(),
    close: vi.fn(),
  };
  return {
    readConfigMock: vi.fn(),
    renameMock: vi.fn().mockResolvedValue(undefined),
    unlinkMock: vi.fn().mockResolvedValue(undefined),
    statMock: vi.fn(),
    openMock: vi.fn(),
    fileMock,
    fsConstantsMock: {
      O_WRONLY: 1,
      O_CREAT: 64,
      O_EXCL: 128,
      O_NOFOLLOW: 131072,
    },
    stateRuntime: { isDev: true, isCompiledBinary: false },
  };
});

vi.mock("node:fs", () => ({
  readFileSync: readConfigMock,
  constants: fsConstantsMock,
}));

vi.mock("node:fs/promises", () => ({
  rename: renameMock,
  unlink: unlinkMock,
  stat: statMock,
  open: openMock,
}));
vi.mock("../utils/consts", () => stateRuntime);

const VALID_CONFIG = {
  cpuFanTable: [
    [50, 20],
    [70, 90],
  ],
  gpuFanTable: [
    [45, 15],
    [85, 100],
  ],
  gpuBoost: false,
  pl1: 40,
  pl2: 90,
  doFixedSpeed: true,
  fixedPercentage: 55,
};

const DEFAULT_CPU_TABLE = [
  [40, 15],
  [83, 50],
  [88, 100],
];
const DEFAULT_GPU_TABLE = [
  [40, 15],
  [78, 50],
  [83, 100],
];

// loadPersistedState runs at module load, so every case imports the module
// fresh against its own mocked config file.
function importState() {
  vi.resetModules();
  return import("./index");
}

function mockConfigFile(content: string) {
  readConfigMock.mockReturnValue(content);
}

describe("state config loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    delete process.env.ALFC_CONFIG_PATH;
    stateRuntime.isDev = true;
    stateRuntime.isCompiledBinary = false;
    renameMock.mockResolvedValue(undefined);
    unlinkMock.mockResolvedValue(undefined);
    statMock.mockResolvedValue({ mode: 0o100600 });
    openMock.mockResolvedValue(fileMock);
    fileMock.chmod.mockResolvedValue(undefined);
    fileMock.writeFile.mockResolvedValue(undefined);
    fileMock.sync.mockResolvedValue(undefined);
    fileMock.close.mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("loads a valid config into state", async () => {
    mockConfigFile(JSON.stringify(VALID_CONFIG));

    const { state } = await importState();

    expect(state.cpuFanTable).toEqual(VALID_CONFIG.cpuFanTable);
    expect(state.gpuFanTable).toEqual(VALID_CONFIG.gpuFanTable);
    expect(state.fixedPercentage).toBe(55);
    expect(state.doFixedSpeed).toBe(true);
    expect(state.gpuBoost).toBe(false);
    expect(state.protocolVersion).toBe("1.1");
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("ignores persisted capability flags and unrelated properties", async () => {
    mockConfigFile(
      JSON.stringify({
        ...VALID_CONFIG,
        isFanControlAvailable: true,
        isCpuTuningAvailable: false,
        restartRequired: true,
        unrelated: 123,
      }),
    );
    const { state } = await importState();
    expect(state.isFanControlAvailable).toBeUndefined();
    expect(state.isCpuTuningAvailable).toBeUndefined();
    expect(state.restartRequired).toBeUndefined();
    expect(state).not.toHaveProperty("unrelated");
  });

  it("serializes distinct save snapshots and strips runtime capabilities", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    const write = fileMock.writeFile;
    const { state, persistState } = await importState();
    state.isFanControlAvailable = true;
    state.restartRequired = true;
    Object.assign(state, { unknownRuntime: "not persisted" });
    state.fixedPercentage = 60;
    const first = persistState();
    state.fixedPercentage = 80;
    const second = persistState();
    await Promise.all([first, second]);
    expect(write).toHaveBeenCalledTimes(2);
    const firstSaved = JSON.parse(String(write.mock.calls[0]?.[0]));
    const secondSaved = JSON.parse(String(write.mock.calls[1]?.[0]));
    expect(firstSaved.fixedPercentage).toBe(60);
    expect(secondSaved.fixedPercentage).toBe(80);
    expect(firstSaved).not.toHaveProperty("isFanControlAvailable");
    expect(firstSaved).not.toHaveProperty("restartRequired");
    expect(firstSaved).not.toHaveProperty("protocolVersion");
    expect(firstSaved).not.toHaveProperty("unknownRuntime");
    expect(Object.keys(firstSaved).sort()).toEqual([
      "cpuFanTable",
      "doFixedSpeed",
      "fixedPercentage",
      "gpuBoost",
      "gpuFanTable",
      "pl1",
      "pl2",
    ]);
    expect(renameMock).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    "loads and saves production config at the expected path (compiled=%s)",
    async (compiled) => {
      stateRuntime.isDev = false;
      stateRuntime.isCompiledBinary = compiled;
      mockConfigFile(JSON.stringify(VALID_CONFIG));
      const write = fileMock.writeFile;
      const configPath = compiled
        ? path.join(path.dirname(process.execPath), "alfc.config.json")
        : path.resolve(import.meta.dirname, "../../alfc.config.json");
      const { persistState } = await importState();
      expect(readConfigMock).toHaveBeenCalledWith(configPath, {
        encoding: "utf8",
      });
      await persistState();
      expect(unlinkMock).toHaveBeenCalledWith(configPath + ".tmp");
      expect(openMock).toHaveBeenCalledWith(
        configPath + ".tmp",
        fsConstantsMock.O_WRONLY |
          fsConstantsMock.O_CREAT |
          fsConstantsMock.O_EXCL |
          fsConstantsMock.O_NOFOLLOW,
        0o600,
      );
      expect(write).toHaveBeenCalledWith(expect.any(String));
      expect(fileMock.chmod).toHaveBeenCalledWith(0o600);
      expect(fileMock.sync).toHaveBeenCalledOnce();
      expect(fileMock.close).toHaveBeenCalledOnce();
      expect(renameMock).toHaveBeenCalledWith(configPath + ".tmp", configPath);
      expect(
        fileMock.writeFile.mock.invocationCallOrder[0] as number,
      ).toBeLessThan(fileMock.sync.mock.invocationCallOrder[0] as number);
      expect(fileMock.sync.mock.invocationCallOrder[0] as number).toBeLessThan(
        renameMock.mock.invocationCallOrder[0] as number,
      );
    },
  );

  it("reports save failures and allows the next queued save to recover", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const write = fileMock.writeFile
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValue(1);
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow("disk full");
    await expect(persistState()).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledTimes(2);
    expect(renameMock).toHaveBeenCalledTimes(1);
    expect(fileMock.close).toHaveBeenCalledTimes(2);
  });

  it("leaves settings untouched when their mode cannot be read and recovers on the next save", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    statMock.mockRejectedValueOnce(
      Object.assign(new Error("access denied"), { code: "EACCES" }),
    );
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow("access denied");
    expect(unlinkMock).not.toHaveBeenCalled();
    expect(openMock).not.toHaveBeenCalled();
    expect(renameMock).not.toHaveBeenCalled();
    await persistState();
    expect(renameMock).toHaveBeenCalledOnce();
  });

  it("removes a leftover staging file before creating it exclusively", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    const { persistState } = await importState();
    await expect(persistState()).resolves.toBeUndefined();
    expect(unlinkMock).toHaveBeenCalledOnce();
    expect(openMock).toHaveBeenCalledOnce();
    // The removal must happen before the exclusive create, or a planted
    // staging file could survive into the save.
    expect(unlinkMock.mock.invocationCallOrder[0] as number).toBeLessThan(
      openMock.mock.invocationCallOrder[0] as number,
    );
    expect(fileMock.writeFile).toHaveBeenCalledOnce();
    expect(renameMock).toHaveBeenCalledOnce();
  });

  it("creates the staging file when there is nothing to remove", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    unlinkMock.mockRejectedValueOnce(
      Object.assign(new Error("missing staging file"), { code: "ENOENT" }),
    );
    const { persistState } = await importState();
    await expect(persistState()).resolves.toBeUndefined();
    expect(openMock).toHaveBeenCalledOnce();
    expect(fileMock.writeFile).toHaveBeenCalledOnce();
    expect(renameMock).toHaveBeenCalledOnce();
  });

  it("refuses a staging path that cannot be removed", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    unlinkMock.mockRejectedValueOnce(
      Object.assign(
        new Error("EISDIR: illegal operation on a directory, unlink"),
        { code: "EISDIR" },
      ),
    );
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow(
      "illegal operation on a directory",
    );
    expect(openMock).not.toHaveBeenCalled();
    expect(fileMock.writeFile).not.toHaveBeenCalled();
    expect(renameMock).not.toHaveBeenCalled();
  });

  it("does not create the staging file after a removal failure and lets the next save recover", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    unlinkMock.mockRejectedValueOnce(
      Object.assign(new Error("EPERM: operation not permitted, unlink"), {
        code: "EPERM",
      }),
    );
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow("operation not permitted");
    expect(openMock).not.toHaveBeenCalled();
    expect(fileMock.writeFile).not.toHaveBeenCalled();
    expect(renameMock).not.toHaveBeenCalled();
    await expect(persistState()).resolves.toBeUndefined();
    expect(renameMock).toHaveBeenCalledOnce();
  });

  it("closes the staged file without writing or replacing settings after a chmod failure", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fileMock.chmod.mockRejectedValueOnce(new Error("chmod failed"));
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow("chmod failed");
    expect(fileMock.close).toHaveBeenCalledOnce();
    expect(fileMock.writeFile).not.toHaveBeenCalled();
    expect(renameMock).not.toHaveBeenCalled();
  });

  it("closes the staged file without replacing settings if fsync fails", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fileMock.sync.mockRejectedValueOnce(new Error("fsync failed"));
    const { persistState } = await importState();
    await expect(persistState()).rejects.toThrow("fsync failed");
    expect(fileMock.close).toHaveBeenCalledOnce();
    expect(renameMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "non-ascending CPU temperatures",
      {
        cpuFanTable: [
          [90, 100],
          [40, 15],
        ],
      },
      "cpuFanTable",
      { cpuFanTable: DEFAULT_CPU_TABLE },
    ],
    [
      "legacy CPU curve ending above 90°C",
      {
        cpuFanTable: [
          [40, 15],
          [93, 100],
        ],
      },
      "cpuFanTable",
      { cpuFanTable: DEFAULT_CPU_TABLE },
    ],
    [
      "an empty GPU table",
      { gpuFanTable: [] },
      "gpuFanTable",
      { gpuFanTable: DEFAULT_GPU_TABLE },
    ],
    [
      "out-of-range CPU speeds",
      { cpuFanTable: [[40, 150]] },
      "cpuFanTable",
      { cpuFanTable: DEFAULT_CPU_TABLE },
    ],
    [
      "out-of-range GPU temperatures",
      { gpuFanTable: [[-10, 15]] },
      "gpuFanTable",
      { gpuFanTable: DEFAULT_GPU_TABLE },
    ],
    [
      "out-of-range fixed percentage",
      { fixedPercentage: 150 },
      "fixedPercentage",
      { fixedPercentage: 50 },
    ],
    [
      "legacy out-of-range PL1 power limit",
      { pl1: 10 },
      "pl1/pl2",
      { pl1: 37, pl2: 106 },
    ],
    [
      "out-of-range PL1 power limit",
      { pl1: 250 },
      "pl1/pl2",
      { pl1: 37, pl2: 106 },
    ],
    ["negative PL2 power limit", { pl2: -5 }, "pl1/pl2", { pl1: 37, pl2: 106 }],
    [
      "non-boolean doFixedSpeed",
      { doFixedSpeed: "yes" },
      "doFixedSpeed",
      { doFixedSpeed: false },
    ],
  ] as [string, Record<string, unknown>, string, Record<string, unknown>][])(
    "resets only %s to defaults while preserving other valid settings",
    async (_label, override, fieldName, expectedReset) => {
      mockConfigFile(JSON.stringify({ ...VALID_CONFIG, ...override }));

      const { state } = await importState();

      expect(state).toMatchObject({
        ...VALID_CONFIG,
        ...expectedReset,
        protocolVersion: "1.1",
      });
      expect(console.warn).toHaveBeenCalledWith(
        `[State] Invalid config field(s) (${fieldName}) reset to defaults; preserved remaining valid settings.`,
      );
    },
  );

  it.each([
    ["empty object", "{}"],
    ["JSON array", "[]"],
    ["JSON null", "null"],
  ])("falls back to all defaults for %s", async (_label, content) => {
    mockConfigFile(content);

    const { state } = await importState();

    expect(state.cpuFanTable).toEqual(DEFAULT_CPU_TABLE);
    expect(state.gpuFanTable).toEqual(DEFAULT_GPU_TABLE);
    expect(state.fixedPercentage).toBe(50);
    expect(state.doFixedSpeed).toBe(false);
    expect(state.gpuBoost).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(
      "[State] Corrupt or invalid config detected, using defaults.",
    );
  });

  it("falls back to defaults for unparseable config files", async () => {
    mockConfigFile("{not json");

    const { state } = await importState();

    expect(state.cpuFanTable).toEqual(DEFAULT_CPU_TABLE);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("Failed to load config"),
    );
  });

  it("falls back to defaults when the config file is missing", async () => {
    readConfigMock.mockImplementation(() => {
      throw new Error("ENOENT: no such file");
    });

    const { state } = await importState();

    expect(state.cpuFanTable).toEqual(DEFAULT_CPU_TABLE);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("Failed to load config"),
    );
  });

  it("uses ALFC_CONFIG_PATH when set, falls back when blank, and rejects null bytes", async () => {
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));

    vi.stubEnv("ALFC_CONFIG_PATH", "  ./custom/alfc.config.json  ");
    const expectedPath = path.resolve("./custom/alfc.config.json");
    const { persistState } = await importState();
    expect(readConfigMock).toHaveBeenCalledWith(expectedPath, {
      encoding: "utf8",
    });
    await persistState();
    expect(renameMock).toHaveBeenCalledWith(
      `${expectedPath}.tmp`,
      expectedPath,
    );

    vi.clearAllMocks();
    vi.stubEnv("ALFC_CONFIG_PATH", "   ");
    const { resolveConfigPath } = await importState();
    expect(readConfigMock).toHaveBeenCalledWith(
      path.resolve(import.meta.dirname, "../../alfc.config.json"),
      { encoding: "utf8" },
    );

    expect(() => resolveConfigPath("/etc/alfc/bad\0path.json")).toThrow(
      "ALFC_CONFIG_PATH must not contain null bytes",
    );
  });

  it("retries EBUSY on Windows during config rename and fails fast on EACCES/EPERM or Linux", async () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(
      process,
      "platform",
    );
    stateRuntime.isDev = false;
    mockConfigFile(JSON.stringify(VALID_CONFIG));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const makeErr = (code: string) =>
      Object.assign(new Error(`${code}: rename failed`), { code });

    try {
      Object.defineProperty(process, "platform", { value: "win32" });
      vi.useFakeTimers();
      const { persistState } = await importState();

      // Recovers after 3 EBUSY errors (attempts 1..3 fail, attempt 4 succeeds).
      renameMock
        .mockRejectedValueOnce(makeErr("EBUSY"))
        .mockRejectedValueOnce(makeErr("EBUSY"))
        .mockRejectedValueOnce(makeErr("EBUSY"))
        .mockResolvedValueOnce(undefined);
      const recover = persistState();
      await vi.advanceTimersByTimeAsync(25 + 50 + 100);
      await expect(recover).resolves.toBeUndefined();
      expect(renameMock).toHaveBeenCalledTimes(4);

      // Exhausts retries after 4 total attempts on persistent EBUSY.
      renameMock.mockClear();
      renameMock.mockRejectedValue(makeErr("EBUSY"));
      const exhausted = persistState();
      const exhaustedExpect = expect(exhausted).rejects.toThrow("EBUSY");
      await vi.advanceTimersByTimeAsync(25 + 50 + 100);
      await exhaustedExpect;
      expect(renameMock).toHaveBeenCalledTimes(4);

      // Does NOT retry EACCES or EPERM (fails immediately on read-only config).
      for (const code of ["EACCES", "EPERM"] as const) {
        renameMock.mockClear();
        renameMock.mockRejectedValueOnce(makeErr(code));
        await expect(persistState()).rejects.toThrow(code);
        expect(renameMock).toHaveBeenCalledTimes(1);
      }

      // Does NOT retry EBUSY on non-Windows platforms.
      Object.defineProperty(process, "platform", { value: "linux" });
      renameMock.mockClear();
      renameMock.mockRejectedValueOnce(makeErr("EBUSY"));
      await expect(persistState()).rejects.toThrow("EBUSY");
      expect(renameMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      if (originalPlatform) {
        Object.defineProperty(process, "platform", originalPlatform);
      }
    }
  });
});
