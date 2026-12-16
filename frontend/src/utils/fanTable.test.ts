import {
  createFanRowId,
  fanTableInsertionSpeed,
  fanTableInsertionTemperature,
} from "./fanTable";

describe("fan curve row insertion", () => {
  it("inserts strictly between existing rows and allows zero before the first row", () => {
    const table: [string, string][] = [
      ["40", "15"],
      ["83.5", "50"],
    ];
    expect(fanTableInsertionTemperature(table, 0)).toBe(20);
    expect(fanTableInsertionTemperature(table, 1)).toBe(61.75);
    expect(
      fanTableInsertionTemperature([[String(Number.MIN_VALUE), "15"]], 0),
    ).toBe(0);
  });

  it("does not insert a duplicate when adjacent numbers have no representable midpoint", () => {
    expect(
      fanTableInsertionTemperature(
        [
          ["0", "15"],
          [String(Number.MIN_VALUE), "50"],
        ],
        1,
      ),
    ).toBeNull();
    expect(
      fanTableInsertionTemperature(
        [
          ["1", "15"],
          [String(1 + Number.EPSILON), "50"],
        ],
        1,
      ),
    ).toBeNull();
  });

  it("formats row-zero halved temperatures without floating-point noise", () => {
    expect(
      fanTableInsertionTemperature([["0.30000000000000004", "15"]], 0),
    ).toBe(0.15);
    expect(fanTableInsertionTemperature([["0.2", "15"]], 0)).toBe(0.1);
  });

  it("formats fractional temperature midpoints without floating-point noise", () => {
    expect(
      fanTableInsertionTemperature(
        [
          ["0.1", "15"],
          ["0.2", "50"],
        ],
        1,
      ),
    ).toBe(0.15);
    expect(
      fanTableInsertionTemperature(
        [
          ["41.1", "15"],
          ["41.3", "50"],
        ],
        1,
      ),
    ).toBe(41.2);
  });

  it("disables insertion at zero and into invalid drafts", () => {
    for (const value of [
      "0",
      "",
      " ",
      "NaN",
      "Infinity",
      "-1",
      "90.5",
      "91",
      "111",
    ]) {
      expect(fanTableInsertionTemperature([[value, "15"]], 0)).toBeNull();
    }
    expect(fanTableInsertionTemperature([], 0)).toBeNull();
    expect(
      fanTableInsertionTemperature(
        [
          ["83", "15"],
          ["40", "50"],
        ],
        1,
      ),
    ).toBeNull();
  });

  it("interpolates inserted row speed as a compact midpoint between adjacent rows", () => {
    expect(
      fanTableInsertionSpeed(
        [
          ["40", "15"],
          ["83", "50"],
        ],
        0,
      ),
    ).toBe(15);
    expect(
      fanTableInsertionSpeed(
        [
          ["40", "15"],
          ["83", "50"],
        ],
        1,
      ),
    ).toBe(33);
    expect(
      fanTableInsertionSpeed(
        [
          ["40", "15.2"],
          ["83", "15.4"],
        ],
        1,
      ),
    ).toBe(15.3);
  });

  it("keeps inserted fractional speeds between adjacent rows", () => {
    const inserted = fanTableInsertionSpeed(
      [
        ["40", "50.001"],
        ["41", "50.002"],
      ],
      1,
    );
    expect(inserted).toBeGreaterThanOrEqual(50.001);
    expect(inserted).toBeLessThanOrEqual(50.002);
  });

  it("does not round a row-zero insertion above the current fractional speed", () => {
    const table: [string, string][] = [
      ["40", "15.5"],
      ["83", "50"],
    ];
    const inserted = fanTableInsertionSpeed(table, 0);
    expect(inserted).toBeGreaterThanOrEqual(0);
    expect(inserted).toBeLessThanOrEqual(15.5);
  });

  it("generates unique row IDs even without crypto.randomUUID", () => {
    const first = createFanRowId();
    const second = createFanRowId();
    expect(first).not.toBe(second);
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", {});
    try {
      const fallbackA = createFanRowId();
      const fallbackB = createFanRowId();
      expect(fallbackA).not.toBe(fallbackB);
      expect(fallbackA).toMatch(/^fan-row-/);
    } finally {
      vi.stubGlobal("crypto", originalCrypto);
    }
  });
});
