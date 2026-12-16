import {
  buildEmergencyStepCoords,
  buildStepCoords,
  EMERGENCY_TEMP,
  isMonotonicCurve,
  MAX_TEMP,
  parseCurveDraft,
  parsePoints,
  targetSpeedAt,
  xForTemp,
  yForSpeed,
} from "./fanCurveGraphHelpers";

describe("FanCurveGraph helpers", () => {
  it("parses valid entries in original order without silently sorting unsorted drafts", () => {
    const unsorted = parsePoints([
      ["80", "50", "r1"],
      ["40", "15", "r2"],
      ["88", "100", "r3"],
    ]);
    expect(unsorted.map((point) => point.temp)).toEqual([80, 40, 88]);
    expect(isMonotonicCurve(unsorted)).toBe(false);

    const draft = parseCurveDraft([
      ["80", "50", "r1"],
      ["40", "15", "r2"],
      ["88", "100", "r3"],
    ]);
    expect(draft.hasInvalid).toBe(false);
    expect(draft.isOrdered).toBe(false);
  });

  it("flags blank, non-finite, out-of-range, or decreasing-speed drafts", () => {
    expect(parseCurveDraft([]).hasInvalid).toBe(true);
    expect(
      parseCurveDraft([
        ["40", "15", "r1"],
        ["", "50", "r2"],
      ]).hasInvalid,
    ).toBe(true);
    expect(
      parseCurveDraft([
        ["40", "15", "r1"],
        ["120", "80", "r2"],
      ]).hasInvalid,
    ).toBe(true);
    expect(
      parseCurveDraft([
        ["40", "15", "r1"],
        ["90", "100", "r2"],
      ]).hasInvalid,
    ).toBe(false);
    expect(
      parseCurveDraft([
        ["40", "15", "r1"],
        ["90.5", "100", "r2"],
      ]).hasInvalid,
    ).toBe(true);
    expect(
      parseCurveDraft([
        ["40", "60", "r1"],
        ["80", "40", "r2"],
      ]).isOrdered,
    ).toBe(false);
  });

  it("computes step target speeds and enforces the 95°C emergency jump to 100%", () => {
    const points = parsePoints([
      ["40", "15", "r1"],
      ["75", "50", "r2"],
      ["88", "85", "r3"],
    ]);
    expect(targetSpeedAt(points, 20)).toBe(15);
    expect(targetSpeedAt(points, 40)).toBe(15);
    expect(targetSpeedAt(points, 74.9)).toBe(15);
    expect(targetSpeedAt(points, 75)).toBe(50);
    expect(targetSpeedAt(points, 88)).toBe(85);
    expect(targetSpeedAt(points, 94.9)).toBe(85);
    expect(targetSpeedAt(points, EMERGENCY_TEMP)).toBe(100);
    expect(targetSpeedAt(points, 105)).toBe(100);
    expect(targetSpeedAt(points, 95, false)).toBe(85);
    expect(targetSpeedAt([], 50)).toBe(0);
    expect(targetSpeedAt([], 95)).toBe(100);
  });

  it("builds step coordinates up to 95°C and emergency step coordinates from 95°C to 110°C at 100%", () => {
    const points = parsePoints([
      ["40", "15", "r1"],
      ["88", "85", "r2"],
    ]);
    const steps = buildStepCoords(points);
    expect(steps[0]).toEqual([xForTemp(0), yForSpeed(15)]);
    expect(steps.at(-1)).toEqual([xForTemp(EMERGENCY_TEMP), yForSpeed(85)]);

    const emergency = buildEmergencyStepCoords(points);
    expect(emergency).toEqual([
      [xForTemp(EMERGENCY_TEMP), yForSpeed(85)],
      [xForTemp(EMERGENCY_TEMP), yForSpeed(100)],
      [xForTemp(MAX_TEMP), yForSpeed(100)],
    ]);
  });
});
