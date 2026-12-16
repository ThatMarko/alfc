describe("linux RAPL CPUOC adapter", () => {
  let writes: Array<{ path: string; data: string }> = [];
  let values: Map<string, string>;
  let failSecondWrite = false;
  let kernelClamps = false;
  let rollbackClamps = false;
  let unreadablePaths: Set<string>;
  let readOnlyPaths: Set<string>;
  let afterWrite: (() => void) | undefined;
  const root = "/sys/devices/virtual/powercap/intel-rapl/intel-rapl:0";

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    writes = [];
    failSecondWrite = false;
    kernelClamps = false;
    rollbackClamps = false;
    unreadablePaths = new Set();
    readOnlyPaths = new Set();
    afterWrite = undefined;
    values = new Map([
      [`${root}/enabled`, "1"],
      [`${root}/constraint_0_power_limit_uw`, "45000000"],
      [`${root}/constraint_1_power_limit_uw`, "95000000"],
      [`${root}/constraint_0_name`, "long_term"],
      [`${root}/constraint_1_name`, "short_term"],
    ]);

    const originalBun = global.Bun;
    vi.stubGlobal("Bun", {
      ...originalBun,
      file: vi.fn((path: string) => ({
        exists: () => Promise.resolve(values.has(path)),
        text: () => {
          if (!values.has(path))
            return Promise.reject(new Error(`ENOENT: ${path}`));
          if (unreadablePaths.has(path))
            return Promise.reject(new Error("Permission denied"));
          return Promise.resolve(values.get(path) ?? "");
        },
      })),
      write: vi.fn((path: string, data: string) => {
        writes.push({ path, data });
        if (readOnlyPaths.has(path))
          return Promise.reject(new Error("Permission denied"));
        if (failSecondWrite && writes.length === 2)
          return Promise.reject(new Error("Permission denied"));
        values.set(
          path,
          (kernelClamps && writes.length <= 2) ||
            (rollbackClamps && writes.length >= 3)
            ? "30000000"
            : data,
        );
        afterWrite?.();
        return Promise.resolve(data.length);
      }),
    } as unknown as typeof Bun);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects a disabled package zone before initialization or writes", async () => {
    values.set(`${root}/enabled`, "0");
    const cpuoc = await import("./cpuoc");
    await expect(cpuoc.tuneInit()).rejects.toThrow(
      "power limiting is disabled",
    );
    await expect(cpuoc.tune(37, 106)).rejects.toThrow(
      "power limiting is disabled",
    );
    expect(writes).toEqual([]);
    expect(values.get(`${root}/enabled`)).toBe("0");
  });

  it.each([undefined, "", "invalid"])(
    "rejects missing or invalid enabled state %j without writes",
    async (value) => {
      if (value === undefined) values.delete(`${root}/enabled`);
      else values.set(`${root}/enabled`, value);
      const cpuoc = await import("./cpuoc");
      await expect(cpuoc.tune(37, 106)).rejects.toThrow(
        "Invalid Intel RAPL enabled state",
      );
      expect(writes).toEqual([]);
    },
  );

  it.each(["disabled", "unreadable"])(
    "rechecks a cached zone that becomes %s before writing",
    async (condition) => {
      const cpuoc = await import("./cpuoc");
      await cpuoc.tuneInit();
      if (condition === "disabled") values.set(`${root}/enabled`, "0");
      else unreadablePaths.add(`${root}/enabled`);
      await expect(cpuoc.tune(37, 106)).rejects.toThrow(
        condition === "disabled"
          ? "power limiting is disabled"
          : "Permission denied",
      );
      expect(writes).toEqual([]);
    },
  );

  it.each(["disabled", "unreadable"])(
    "rolls back and requires restart if a zone becomes %s during application",
    async (condition) => {
      const cpuoc = await import("./cpuoc");
      afterWrite = () => {
        if (writes.length !== 2) return;
        if (condition === "disabled") values.set(`${root}/enabled`, "0");
        else unreadablePaths.add(`${root}/enabled`);
      };
      await expect(cpuoc.tune(37, 106)).rejects.toMatchObject({
        restartRequired: true,
      });
      expect(writes).toHaveLength(4);
      expect(values.get(`${root}/constraint_0_power_limit_uw`)).toBe(
        "45000000",
      );
      expect(values.get(`${root}/constraint_1_power_limit_uw`)).toBe(
        "95000000",
      );
      expect(
        writes.every((write) => write.path.endsWith("_power_limit_uw")),
      ).toBe(true);
      await expect(cpuoc.tune(45, 95)).rejects.toMatchObject({
        restartRequired: true,
      });
      expect(writes).toHaveLength(4);
    },
  );

  it("confirms rollback only after the zone is readable and enabled again", async () => {
    const cpuoc = await import("./cpuoc");
    afterWrite = () => {
      if (writes.length === 2) values.set(`${root}/enabled`, "0");
      if (writes.length === 4) values.set(`${root}/enabled`, "1");
    };
    await expect(cpuoc.tune(37, 106)).rejects.toMatchObject({
      restartRequired: false,
    });
    expect(values.get(`${root}/constraint_0_power_limit_uw`)).toBe("45000000");
    expect(values.get(`${root}/constraint_1_power_limit_uw`)).toBe("95000000");
    expect(writes).toHaveLength(4);
  });

  it.each([
    "/sys/class/powercap/intel-rapl:0",
    "/sys/class/powercap/intel-rapl-mmio:0",
  ])(
    "checks the selected fallback zone enable state at %s",
    async (directory) => {
      values = new Map(
        [...values].map(([path, value]) => [
          path.replace(root, directory),
          value,
        ]),
      );
      values.set(`${directory}/enabled`, "0");
      const cpuoc = await import("./cpuoc");
      await expect(cpuoc.tune(37, 106)).rejects.toThrow(
        "power limiting is disabled",
      );
      expect(writes).toEqual([]);
    },
  );

  it("restores both previous limits when PL2 fails after PL1 succeeded", async () => {
    const cpuoc = await import("./cpuoc");
    failSecondWrite = true;
    await expect(cpuoc.tune(37, 106)).rejects.toThrow(
      "previous power limits restored",
    );
    expect(values.get(`${root}/constraint_0_power_limit_uw`)).toBe("45000000");
    expect(values.get(`${root}/constraint_1_power_limit_uw`)).toBe("95000000");
  });

  it("rejects silent kernel clamping and restores the hardware values", async () => {
    const cpuoc = await import("./cpuoc");
    kernelClamps = true;
    await expect(cpuoc.tune(37, 106)).rejects.toThrow(
      "previous power limits restored",
    );
    expect(values.get(`${root}/constraint_0_power_limit_uw`)).toBe("45000000");
  });

  it("treats a verified rollback as restored when a no-op restore write is rejected", async () => {
    const cpuoc = await import("./cpuoc");
    readOnlyPaths.add(`${root}/constraint_1_power_limit_uw`);
    const firstFailure = await cpuoc.tune(37, 106).then(
      () => null,
      (error: unknown) => error as Error & { restartRequired?: boolean },
    );
    expect(firstFailure?.restartRequired).toBe(false);
    expect(firstFailure?.message).toContain("previous power limits restored");
    await expect(cpuoc.tune(37, 106)).rejects.toThrow(
      "previous power limits restored",
    );
    expect(values.get(`${root}/constraint_0_power_limit_uw`)).toBe("45000000");
    expect(values.get(`${root}/constraint_1_power_limit_uw`)).toBe("95000000");
    expect(writes).toHaveLength(8);
  });

  it("requires restart and prevents further writes after an unverifiable rollback", async () => {
    const cpuoc = await import("./cpuoc");
    failSecondWrite = true;
    rollbackClamps = true;
    await expect(cpuoc.tune(37, 106)).rejects.toMatchObject({
      restartRequired: true,
    });
    const writeCount = writes.length;
    await expect(cpuoc.tune(45, 95)).rejects.toMatchObject({
      restartRequired: true,
    });
    await expect(cpuoc.tuneInit()).rejects.toMatchObject({
      restartRequired: true,
    });
    expect(writes).toHaveLength(writeCount);
  });

  it("resolves PL1 and PL2 by constraint name when driver indices are reversed", async () => {
    values.set(`${root}/constraint_0_name`, "short_term");
    values.set(`${root}/constraint_1_name`, "long_term");
    const cpuoc = await import("./cpuoc");
    await cpuoc.tune(37, 106);
    expect(writes[0]).toEqual({
      path: `${root}/constraint_1_power_limit_uw`,
      data: "37000000",
    });
    expect(writes[1]).toEqual({
      path: `${root}/constraint_0_power_limit_uw`,
      data: "106000000",
    });
  });

  it("tries the next zone when the first zone is disabled", async () => {
    const fallback = "/sys/class/powercap/intel-rapl:0";
    values.set(`${root}/enabled`, "0");
    for (const [path, value] of [...values]) {
      values.set(path.replace(root, fallback), value);
    }
    values.set(`${fallback}/enabled`, "1");
    const cpuoc = await import("./cpuoc");
    await cpuoc.tuneInit();
    await cpuoc.tune(37, 106);
    expect(writes).toEqual([
      {
        path: `${fallback}/constraint_0_power_limit_uw`,
        data: "37000000",
      },
      {
        path: `${fallback}/constraint_1_power_limit_uw`,
        data: "106000000",
      },
    ]);
  });

  it("reports the disabled zone instead of a later generic failure", async () => {
    const second = "/sys/class/powercap/intel-rapl:0";
    values.set(`${root}/enabled`, "0");
    for (const [path, value] of [...values]) {
      values.set(path.replace(root, second), value);
    }
    // The second zone's name file is unreadable: a generic failure that
    // must not displace the actionable disabled-zone error.
    unreadablePaths.add(`${second}/constraint_0_name`);
    const cpuoc = await import("./cpuoc");
    await expect(cpuoc.tuneInit()).rejects.toThrow(
      "power limiting is disabled",
    );
  });

  it.each([
    {
      label: "only long_term at index 0",
      names: ["long_term", ""],
      pl1Index: 0,
      pl2Index: 1,
    },
    {
      label: "only short_term at index 1",
      names: ["", "short_term"],
      pl1Index: 0,
      pl2Index: 1,
    },
    {
      label: "only short_term at index 0",
      names: ["short_term", ""],
      pl1Index: 1,
      pl2Index: 0,
    },
    {
      label: "only long_term at index 1",
      names: ["", "long_term"],
      pl1Index: 1,
      pl2Index: 0,
    },
  ])(
    "resolves the unnamed constraint from the named one when $label",
    async ({ names, pl1Index, pl2Index }) => {
      values.set(`${root}/constraint_0_name`, names[0] ?? "");
      values.set(`${root}/constraint_1_name`, names[1] ?? "");
      const cpuoc = await import("./cpuoc");
      await cpuoc.tune(37, 106);
      expect(writes).toEqual([
        {
          path: `${root}/constraint_${pl1Index}_power_limit_uw`,
          data: "37000000",
        },
        {
          path: `${root}/constraint_${pl2Index}_power_limit_uw`,
          data: "106000000",
        },
      ]);
    },
  );

  it.each([
    ["an unknown constraint name", ["long_term", "peak_power"]],
    ["only an unknown constraint name", ["peak_power", ""]],
    ["duplicate long_term names", ["long_term", "long_term"]],
    ["duplicate short_term names", ["short_term", "short_term"]],
  ])(
    "rejects a RAPL zone with %s and falls back to a healthy zone",
    async (_label, badNames) => {
      const fallback = "/sys/class/powercap/intel-rapl:0";
      values.set(`${root}/constraint_0_name`, badNames[0] ?? "");
      values.set(`${root}/constraint_1_name`, badNames[1] ?? "");
      values.set(`${fallback}/constraint_0_power_limit_uw`, "37000000");
      values.set(`${fallback}/constraint_1_power_limit_uw`, "106000000");
      values.set(`${fallback}/constraint_0_name`, "long_term");
      values.set(`${fallback}/constraint_1_name`, "short_term");
      values.set(`${fallback}/enabled`, "1");
      const cpuoc = await import("./cpuoc");
      await cpuoc.tune(37, 106);
      expect(writes).toEqual([
        {
          path: `${fallback}/constraint_0_power_limit_uw`,
          data: "37000000",
        },
        {
          path: `${fallback}/constraint_1_power_limit_uw`,
          data: "106000000",
        },
      ]);
    },
  );

  it("skips a RAPL zone whose power-limit files are unreadable or malformed", async () => {
    const fallback = "/sys/class/powercap/intel-rapl:0";
    unreadablePaths.add(`${root}/constraint_1_power_limit_uw`);
    values.set(`${fallback}/constraint_0_power_limit_uw`, "37000000");
    values.set(`${fallback}/constraint_1_power_limit_uw`, "106000000");
    values.set(`${fallback}/constraint_0_name`, "long_term");
    values.set(`${fallback}/constraint_1_name`, "short_term");
    values.set(`${fallback}/enabled`, "1");
    const cpuoc = await import("./cpuoc");
    await cpuoc.tuneInit();
    await cpuoc.tune(37, 106);
    expect(writes).toEqual([
      {
        path: `${fallback}/constraint_0_power_limit_uw`,
        data: "37000000",
      },
      {
        path: `${fallback}/constraint_1_power_limit_uw`,
        data: "106000000",
      },
    ]);
  });

  it("rejects unsupported hardware and invalid watt limits without writes", async () => {
    const cpuoc = await import("./cpuoc");
    await expect(cpuoc.tune(NaN, 106)).rejects.toThrow(RangeError);
    values.clear();
    await expect(cpuoc.tuneInit()).rejects.toThrow("unavailable");
    expect(writes).toEqual([]);
  });

  it("converts PL1 and PL2 watt limits to microwatts and writes both RAPL constraints", async () => {
    const cpuoc = await import("./cpuoc");

    await cpuoc.tuneInit();
    await cpuoc.tune(37, 106);

    expect(writes).toEqual([
      {
        path: "/sys/devices/virtual/powercap/intel-rapl/intel-rapl:0/constraint_0_power_limit_uw",
        data: "37000000",
      },
      {
        path: "/sys/devices/virtual/powercap/intel-rapl/intel-rapl:0/constraint_1_power_limit_uw",
        data: "106000000",
      },
    ]);

    expect(() => cpuoc.cpuocCleanup()).not.toThrow();
  });
});
