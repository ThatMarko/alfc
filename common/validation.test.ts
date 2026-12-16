import {
  MAX_FAN_TABLE_ENTRIES,
  validateFanTable,
  parsePowerLimits,
  validateFixedPercentage,
  validatePowerLimits,
} from "./validation";

describe("validateFanTable", () => {
  it("accepts the shipped curves", () => {
    expect(
      validateFanTable([
        [40, 15],
        [83, 50],
        [88, 100],
      ]),
    ).toBeNull();
    expect(
      validateFanTable([
        [40, 15],
        [78, 50],
        [83, 100],
      ]),
    ).toBeNull();
  });

  it("accepts fractional entries", () => {
    expect(
      validateFanTable([
        [40.5, 15.5],
        [83.5, 100],
      ]),
    ).toBeNull();
  });

  it("rejects a curve that cannot cool the hardware", () => {
    // An all-zero curve also zeroes the fail-hot fallback.
    expect(validateFanTable([[0, 0]])).toMatch(/at least 85%/);
    // A single low entry caps the fans at 10% at any temperature.
    expect(validateFanTable([[30, 10]])).toMatch(/at least 85%/);
    // Thresholds cannot exceed the emergency ceiling.
    expect(
      validateFanTable([
        [40, 15],
        [95, 100],
      ]),
    ).toMatch(/between 0 and 90/);
  });

  it("accepts the emergency-floor boundary exactly", () => {
    // Exactly 85% at exactly 90°C is the boundary: valid.
    expect(validateFanTable([[90, 85]])).toBeNull();
    expect(
      validateFanTable([
        [40, 15],
        [90, 85],
      ]),
    ).toBeNull();
    // Just past it on either side is invalid.
    expect(validateFanTable([[90, 84.9]])).toMatch(/at least 85%/);
    expect(
      validateFanTable([
        [40, 15],
        [90.5, 100],
      ]),
    ).toMatch(/between 0 and 90/);
  });

  it("accepts a full 16-entry table", () => {
    const table = Array.from({ length: MAX_FAN_TABLE_ENTRIES }, (_, i) => [
      i * 5,
      85 + Math.min(i, 15),
    ]);
    expect(validateFanTable(table)).toBeNull();
  });

  it("rejects speeds that decrease as temperature rises", () => {
    expect(
      validateFanTable([
        [40, 100],
        [83, 50],
        [88, 100],
      ]),
    ).toMatch(/must not decrease/);
  });

  it("rejects unbounded tables", () => {
    const table = Array.from({ length: MAX_FAN_TABLE_ENTRIES + 1 }, (_, i) => [
      i,
      100,
    ]);
    expect(validateFanTable(table)).toMatch(/at most 16 entries/);
  });

  it("keeps the existing shape rules", () => {
    expect(validateFanTable([])).toMatch(/at least one entry/);
    expect(validateFanTable([[111, 50]])).toMatch(/between 0 and 90/);
    expect(validateFanTable([[40, 101]])).toMatch(/between 0 and 100/);
    expect(
      validateFanTable([
        [80, 50],
        [40, 15],
      ]),
    ).toMatch(/strictly ascending/);
    expect(validateFanTable([[40.5, "50"]])).toMatch(/finite numbers/);
  });
});

describe("validateFixedPercentage", () => {
  it("accepts the inclusive percentage bounds", () => {
    expect(validateFixedPercentage(0)).toBeNull();
    expect(validateFixedPercentage(50)).toBeNull();
    expect(validateFixedPercentage(100)).toBeNull();
  });

  it("rejects out-of-range, fractional, and non-number values", () => {
    expect(validateFixedPercentage(-1)).toBe(
      "must be between 0 and 100 (got -1)",
    );
    expect(validateFixedPercentage(101)).toBe(
      "must be between 0 and 100 (got 101)",
    );
    expect(validateFixedPercentage(50.5)).toBe("must be an integer");
    expect(validateFixedPercentage("50")).toBe("must be an integer");
    expect(validateFixedPercentage(Number.NaN)).toBe("must be an integer");
  });
});

describe("validatePowerLimits", () => {
  it("returns narrowed values from parsePowerLimits", () => {
    expect(parsePowerLimits(37, 106)).toEqual({ pl1: 37, pl2: 106 });
    expect(parsePowerLimits(50, 40)).toMatch(/pl2 must be an integer/);
  });

  it("accepts the shipped limits and ordinary retunes", () => {
    expect(validatePowerLimits(37, 106)).toBeNull();
    expect(validatePowerLimits(15, 15)).toBeNull();
    expect(validatePowerLimits(115, 150)).toBeNull();
  });

  it("rejects starving and meaningless limits", () => {
    expect(validatePowerLimits(0, 106)).toMatch(/pl1 must be an integer/);
    expect(validatePowerLimits(14, 106)).toMatch(/pl1 must be an integer/);
    expect(validatePowerLimits(37, 200)).toMatch(/pl2 must be an integer/);
    expect(validatePowerLimits(50, 40)).toMatch(/pl2 must be an integer/);
    expect(validatePowerLimits(37.5, 106)).toMatch(/pl1 must be an integer/);
    expect(validatePowerLimits("37", 106)).toMatch(/pl1 must be an integer/);
  });
});
