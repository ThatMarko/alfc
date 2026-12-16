import { getCall, setCall } from "../native/index";
import { publishActivity } from "../websocket/index";
import { state } from "../state/index";
import {
  fanControl,
  fanPercentToSpeed,
  cleanupFanControlIntervals,
  CYCLE_DURATION,
  SENSOR_READ_TIMEOUT,
  WAIT_RAMP_UP_CYCLES,
  WAIT_RAMP_DOWN_CYCLES,
  applyFixedFan,
  restoreAutoFanControl,
  MANUAL_WRITE_WAIT,
} from "./index";

vi.mock("../native/index", () => ({
  getCall: vi.fn(),
  setCall: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../websocket/index", () => ({
  publishActivity: vi.fn(),
}));
const mockedGetCall = vi.mocked(getCall);
const mockedSetCall = vi.mocked(setCall);
const mockedPublishActivity = vi.mocked(publishActivity);

function firstSpeed(table: [number, number][]) {
  const entry = table[0];
  if (!entry) throw new Error("Fan table is empty");
  return entry[1];
}

function lastSpeed(table: [number, number][]) {
  const entry = table[table.length - 1];
  if (!entry) throw new Error("Fan table is empty");
  return entry[1];
}

function mockTemperatures(cpu: number, gpu: number) {
  mockedGetCall.mockImplementation((methodId: string) => {
    switch (methodId) {
      case "0xe1":
        return Promise.resolve(cpu);
      case "0xe2":
        return Promise.resolve(gpu);
      case "0xe3":
        return Promise.resolve(gpu);
      default:
        return Promise.resolve(0);
    }
  });
}

async function waitUntilFanPercent(fanPercent: number) {
  const expectedData = fanPercentToSpeed(fanPercent);
  let advancedTime = 0;
  const timeout = 5 * 60_000;

  while (advancedTime <= timeout) {
    if (mockedSetCall.mock.calls.at(-1)?.[2]?.Data === expectedData) {
      return advancedTime / CYCLE_DURATION;
    }
    await vi.advanceTimersByTimeAsync(10);
    advancedTime += 10;
  }

  throw new Error(
    `Fan did not reach ${fanPercent}% (duty ${expectedData}) within ${timeout / 1000} seconds; last duty was ${String(mockedSetCall.mock.calls.at(-1)?.[2]?.Data)}`,
  );
}

describe("fan-control", () => {
  let releaseStalledRead: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockedSetCall.mockResolvedValue(undefined);

    state.cpuFanTable = [
      [40, 15],
      [83, 50],
      [88, 50],
    ];
    state.gpuFanTable = [
      [40, 15],
      [78, 50],
      [83, 100],
    ];
    state.doFixedSpeed = false;
    mockTemperatures(30, 30);
  });

  it("maps percentages to the EC duty scale", () => {
    expect([0, 1, 50, 100].map(fanPercentToSpeed)).toEqual([0, 3, 115, 229]);
  });

  afterEach(async () => {
    // Stop the loop first so no new cycles start, then advance past the
    // sensor-read timeout so a cycle left in flight releases the shared
    // cycle lock. Settle any held physical read too: timing out its consumer
    // does not complete the native operation or free that channel.
    cleanupFanControlIntervals();
    releaseStalledRead?.();
    releaseStalledRead = undefined;
    state.doFixedSpeed = true;
    await vi.advanceTimersByTimeAsync(SENSOR_READ_TIMEOUT);

    vi.useRealTimers();
  });

  it("should change fan speed as temperatures change", async () => {
    fanControl();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockedSetCall.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "0x58",
          "SetSuperQuiet",
          {
            "Data": 0,
          },
        ],
        [
          "0x71",
          "SetAutoFanStatus",
          {
            "Data": 0,
          },
        ],
        [
          "0x67",
          "SetStepFanStatus",
          {
            "Data": 0,
          },
        ],
        [
          "0x6a",
          "SetFixedFanStatus",
          {
            "Data": 1,
          },
        ],
        [
          "0x6b",
          "SetFixedFanSpeed",
          {
            "Data": 229,
          },
        ],
        [
          "0x47",
          "SetGPUFanDuty",
          {
            "Data": 229,
          },
        ],
      ]
    `);

    // High CPU temperature => 50% fan speed
    mockTemperatures(90, 30);
    await vi.advanceTimersByTimeAsync(
      (3 * WAIT_RAMP_UP_CYCLES + 1) * CYCLE_DURATION,
    );
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      {
        Data: fanPercentToSpeed(lastSpeed(state.cpuFanTable)),
      },
    );

    // Cool CPU => 15% fan speed
    mockTemperatures(30, 30);
    await vi.advanceTimersByTimeAsync(
      (3 * WAIT_RAMP_DOWN_CYCLES + 1) * CYCLE_DURATION,
    );
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      {
        Data: fanPercentToSpeed(firstSpeed(state.cpuFanTable)),
      },
    );

    // High GPU temperature => 100% fan speed
    mockTemperatures(30, 90);
    await vi.advanceTimersByTimeAsync(
      (5 * WAIT_RAMP_UP_CYCLES + 1) * CYCLE_DURATION,
    );
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      {
        Data: fanPercentToSpeed(lastSpeed(state.gpuFanTable)),
      },
    );
  });

  it("should switch to fixed speed when doFixedSpeed becomes true", async () => {
    fanControl();

    state.doFixedSpeed = true;
    state.fixedPercentage = 75;

    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      {
        Data: fanPercentToSpeed(state.fixedPercentage),
      },
    );
  });

  it("fan speed adjusts gradually after temperature change", async () => {
    // We can't just repeatedly advance the timer in this test because execution times aren't perfect and when allowing for a bit of leeway, we would cut into the time for the next gradient step.

    fanControl();
    // Make sure steady state is reached at initial temperature
    await waitUntilFanPercent(firstSpeed(state.cpuFanTable));

    // Change to high CPU temperature
    mockTemperatures(90, 30);
    vi.clearAllMocks();

    const initialPercentage = firstSpeed(state.cpuFanTable);
    const targetPercentage = lastSpeed(state.cpuFanTable);

    // First gradient step
    let currentPercentage = initialPercentage;
    let expectedPercentage =
      currentPercentage +
      Math.round((targetPercentage - currentPercentage) / 2);
    let cycles = await waitUntilFanPercent(expectedPercentage);
    expect(cycles - WAIT_RAMP_UP_CYCLES).toBeLessThan(1);

    // Second gradient step
    currentPercentage = expectedPercentage;
    expectedPercentage =
      currentPercentage +
      Math.round((targetPercentage - currentPercentage) / 2);
    cycles = await waitUntilFanPercent(expectedPercentage);
    expect(cycles - WAIT_RAMP_UP_CYCLES).toBeLessThan(1);

    // Reaching target
    expectedPercentage = targetPercentage;
    cycles = await waitUntilFanPercent(expectedPercentage);
    expect(cycles - WAIT_RAMP_UP_CYCLES).toBeLessThan(1);
  });

  it("ramps to full speed promptly during a sudden thermal spike", async () => {
    fanControl();
    await waitUntilFanPercent(firstSpeed(state.cpuFanTable));

    mockTemperatures(30, 90);
    vi.clearAllMocks();

    const cycles = await waitUntilFanPercent(lastSpeed(state.gpuFanTable));
    expect(cycles).toBeLessThanOrEqual(6);
  });

  it("does not overlap temperature collection cycles", async () => {
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseStalledRead = () => resolve(30);
        }),
    );

    fanControl();
    await vi.advanceTimersByTimeAsync(3 * CYCLE_DURATION);

    expect(mockedGetCall).toHaveBeenCalledTimes(1);
  });

  it("applies fixed mode after the timed-out native read actually recovers", async () => {
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseStalledRead = () => resolve(30);
        }),
    );

    fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION); // cycle starts, stalls

    state.doFixedSpeed = true;
    state.fixedPercentage = 75;

    // The consumer deadline ends the collection, but the physical channel
    // is still held. New reads must wait rather than queue behind it.
    await vi.advanceTimersByTimeAsync(SENSOR_READ_TIMEOUT + CYCLE_DURATION);
    expect(mockedGetCall).toHaveBeenCalledTimes(1);

    // Once the native call really completes, the next collected cycle
    // applies fixed speed without replaying old timed-out reads.
    mockTemperatures(30, 30);
    releaseStalledRead?.();
    await waitUntilFanPercent(state.fixedPercentage);
  });

  it("keeps failing hot while a sensor read is stalled, and recovers when it settles", async () => {
    fanControl();
    // One healthy cycle first, so the failed cycles have last-known
    // measurements to publish with their sensor-failure flag.
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    expect(mockedPublishActivity).toHaveBeenCalled();
    const readsBeforeStall = mockedGetCall.mock.calls.length;

    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseStalledRead = () => resolve(30);
        }),
    );

    await vi.advanceTimersByTimeAsync(CYCLE_DURATION); // cycle starts, stalls

    // The consumer deadline ends the first collection, but the physical
    // read is still held. Later cycles must keep failing hot instead of
    // wedging: the loop stays alive without issuing reads behind the stall.
    await vi.advanceTimersByTimeAsync(SENSOR_READ_TIMEOUT + CYCLE_DURATION);
    expect(mockedGetCall.mock.calls.length).toBe(readsBeforeStall + 1);
    // Fail-hot target is the fastest entry in either table (100% GPU).
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      { Data: fanPercentToSpeed(lastSpeed(state.gpuFanTable)) },
    );
    // Exactly one fail-hot write: later cycles reuse the already-applied
    // target instead of spamming firmware while sensors are down.
    const failHotWrites = () =>
      mockedSetCall.mock.calls.filter(
        (call) =>
          call[2]?.Data === fanPercentToSpeed(lastSpeed(state.gpuFanTable)),
      ).length;
    const writesAfterFirstTimeout = failHotWrites();
    expect(writesAfterFirstTimeout).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    expect(failHotWrites()).toBe(writesAfterFirstTimeout);
    // The loop stays alive through the stall: every cycle still publishes
    // telemetry with the sensor-failure flag instead of going silent.
    const failurePublications = mockedPublishActivity.mock.calls.filter(
      ([activity]) => activity.sensorFailure === true,
    );
    expect(failurePublications.length).toBeGreaterThanOrEqual(2);

    // Once the native call really completes, normal reads resume.
    mockTemperatures(30, 30);
    releaseStalledRead?.();
    await waitUntilFanPercent(firstSpeed(state.cpuFanTable));
  });

  it("serializes collections across restarts and aborts the stale run", async () => {
    let resolveStalledRead: ((value: number) => void) | undefined;
    mockedGetCall.mockImplementation((methodId: string) => {
      if (resolveStalledRead === undefined) {
        // First read of the first run stays pending until released
        return new Promise<number>((resolve) => {
          resolveStalledRead = resolve;
        });
      }
      switch (methodId) {
        case "0xe1":
          return Promise.resolve(90);
        default:
          return Promise.resolve(30);
      }
    });

    fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION); // first cycle stalls
    expect(mockedGetCall).toHaveBeenCalledTimes(1);

    // Restart the controller explicitly. The new run's ticks must wait:
    // collections never overlap, not even across runs.
    fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedGetCall).toHaveBeenCalledTimes(1);

    // The old run's pending read finally settles: its collection aborts at
    // this read boundary instead of issuing its remaining reads, which
    // releases the cycle lock for the new run.
    resolveStalledRead?.(30);
    await vi.advanceTimersByTimeAsync(10);
    expect(mockedGetCall).toHaveBeenCalledTimes(1);

    // The new run replaces its safe startup maximum with the first measured
    // 50% target. Only the new run issued reads after the restart.
    await waitUntilFanPercent(50);
    expect(mockedGetCall).toHaveBeenCalledTimes(1 + 9); // 1 old, 9 new (3 samples x 3)
  });

  it("aborts a mid-sampling collection from a previous run on restart", async () => {
    mockTemperatures(90, 30);
    fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION); // first sample read
    expect(mockedGetCall).toHaveBeenCalledTimes(3); // sample 0: cpu + 2 gpu reads

    // Restart while the old cycle sleeps between samples. The old
    // collection must abort at the next read boundary: no further reads
    // from the old run before the new run's first tick.
    fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION - 10);
    expect(mockedGetCall).toHaveBeenCalledTimes(3);

    // The new run applies the first measured 50% target directly.
    await waitUntilFanPercent(50);
    expect(mockedGetCall).toHaveBeenCalledTimes(3 + 9); // 1 old sample, 1 new cycle
  });

  it("should handle fan table changes", async () => {
    fanControl();

    // Change fan tables
    state.cpuFanTable = [
      [0, 40],
      [70, 80],
      [80, 100],
    ];

    // At the current cool temperature the new curve selects its first row.
    await waitUntilFanPercent(firstSpeed(state.cpuFanTable));
  });

  it("applies a changed curve at the current temperature without a minimum-speed dip", async () => {
    mockTemperatures(90, 90);
    await fanControl();
    state.cpuFanTable = [
      [40, 10],
      [80, 90],
    ];
    state.gpuFanTable = [
      [40, 10],
      [80, 90],
    ];
    mockedSetCall.mockClear();
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    const fanWrites = mockedSetCall.mock.calls.filter((call) =>
      ["SetFixedFanSpeed", "SetGPUFanDuty"].includes(call[1]),
    );
    expect(fanWrites.length).toBeGreaterThan(0);
    expect(
      fanWrites.every((call) => call[2].Data === fanPercentToSpeed(90)),
    ).toBe(true);
  });

  it("starts automatic control at the highest configured target before reading sensors", async () => {
    state.cpuFanTable = [
      [40, 15],
      [80, 90],
      [90, 20],
    ];
    state.gpuFanTable = [
      [40, 40],
      [80, 80],
    ];
    await fanControl();
    expect(mockedGetCall).not.toHaveBeenCalled();
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(90),
    });
  });

  it("never starts a hot machine at the cold curve minimum", async () => {
    mockTemperatures(95, 95);
    await fanControl();
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(100),
    });
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION + 1000);
    const writes = mockedSetCall.mock.calls.filter((call) =>
      ["SetFixedFanSpeed", "SetGPUFanDuty"].includes(call[1]),
    );
    expect(
      writes.every((call) => call[2].Data === fanPercentToSpeed(100)),
    ).toBe(true);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        avgCPUTemp: 95,
        avgGPUTemp: 95,
        appliedSpeed: 100,
        target: 100,
      }),
    );
  });

  it("keeps the startup maximum through failed first reads, then applies a valid cool target", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    mockedGetCall.mockRejectedValue(
      new Error("first sensor collection unavailable"),
    );
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedGetCall).toHaveBeenCalledTimes(1);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(100),
    });
    expect(mockedPublishActivity).not.toHaveBeenCalled();
    mockTemperatures(30, 30);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION + 1000);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(15),
    });
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: 15,
        target: 15,
        sensorFailure: false,
      }),
    );
    warning.mockRestore();
  });

  it("reports unknown applied speed after a partial hardware write and retries", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    await fanControl();
    await waitUntilFanPercent(15);
    mockTemperatures(90, 30);
    let failGpuWrite = true;
    mockedSetCall.mockImplementation((_id, name) => {
      if (name === "SetGPUFanDuty" && failGpuWrite) {
        failGpuWrite = false;
        return Promise.reject(new Error("GPU write failed"));
      }
      return Promise.resolve();
    });
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    expect(mockedPublishActivity).toHaveBeenCalledWith(
      expect.objectContaining({ appliedSpeed: null }),
    );
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ appliedSpeed: 50, target: 50 }),
    );
    warning.mockRestore();
  });

  it("serializes each pair of direct fan writes", async () => {
    const first = applyFixedFan(60);
    const second = applyFixedFan(80);
    await Promise.all([first, second]);
    expect(mockedSetCall.mock.calls).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(60) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(60) }],
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(80) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(80) }],
    ]);
  });

  it("bounds a never-settling manual write and keeps the queued write single-shot", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    let releaseWrite: (() => void) | undefined;
    mockedSetCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseWrite = resolve;
        }),
    );

    const write = applyFixedFan(80);
    const rejection = expect(write).rejects.toThrow(
      "Manual fan write timed out",
    );
    await vi.advanceTimersByTimeAsync(MANUAL_WRITE_WAIT);
    await rejection;
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("output unconfirmed"),
    );
    expect(mockedSetCall).toHaveBeenCalledTimes(1);

    releaseWrite?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockedSetCall.mock.calls.map((call) => call[0])).toEqual([
      "0x6b",
      "0x47",
    ]);
    warning.mockRestore();
  });

  it("discards an expired queued manual write before it reaches hardware", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    let releaseFirst: (() => void) | undefined;
    mockedSetCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
    );

    const first = applyFixedFan(60);
    const firstRejection = expect(first).rejects.toThrow(
      "Manual fan write timed out",
    );
    await vi.advanceTimersByTimeAsync(MANUAL_WRITE_WAIT);
    await firstRejection;

    const second = applyFixedFan(80);
    const secondRejection = expect(second).rejects.toThrow(
      "Manual fan write timed out",
    );
    await vi.advanceTimersByTimeAsync(MANUAL_WRITE_WAIT);
    await secondRejection;

    releaseFirst?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockedSetCall.mock.calls).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(60) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(60) }],
    ]);
    warning.mockRestore();
  });

  it("bounds unresolved manual fan writes beyond the response timeout", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    let releaseFirst: (() => void) | undefined;
    mockedSetCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
    );

    const first = applyFixedFan(60);
    const second = applyFixedFan(80);
    await expect(applyFixedFan(90)).rejects.toThrow(
      "A previous fan write is still unconfirmed",
    );
    const firstRejection = expect(first).rejects.toThrow(
      "Manual fan write timed out",
    );
    const secondRejection = expect(second).rejects.toThrow(
      "Manual fan write timed out",
    );
    await vi.advanceTimersByTimeAsync(MANUAL_WRITE_WAIT);
    await firstRejection;
    await secondRejection;
    releaseFirst?.();
    await vi.advanceTimersByTimeAsync(0);
    warning.mockRestore();
  });

  it("a manual write supersedes a cycle write in flight", async () => {
    await fanControl();
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION); // healthy cycle
    // Startup applies the highest target once; clear it so the assertions
    // below only cover the stalled cycle and the manual write.
    mockedSetCall.mockClear();
    // Hold the next collection's read: the cycle is in flight.
    let releaseRead: (() => void) | undefined;
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseRead = () => resolve(90);
        }),
    );
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    // A manual write lands while the cycle is in flight...
    await applyFixedFan(80);
    // ...and the cycle's own write must not follow once its reads complete.
    mockTemperatures(90, 90);
    releaseRead?.();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      { Data: fanPercentToSpeed(100) },
    );
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(80),
    });
  });

  it("restores an unconfirmed fixed target even while temperature sensors fail", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 60;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedSetCall
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("transient GPU fan write failure"));
    await expect(applyFixedFan(80)).rejects.toThrow("SetGPUFanDuty failed");
    mockedSetCall.mockClear();
    mockedGetCall.mockRejectedValue(new Error("sensor unavailable"));
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall.mock.calls).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(60) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(60) }],
    ]);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: 60,
        target: 60,
        sensorFailure: true,
      }),
    );
    warning.mockRestore();
  });

  it("commands full speed at critical temperatures even in fixed mode", async () => {
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    // Startup fails hot instead of stopping fans blindly before the first read,
    // then drops to fixed 0% once healthy temperatures are confirmed.
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(100),
    });
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(0),
    });
    mockTemperatures(96, 30);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      { Data: fanPercentToSpeed(100) },
    );
    // The override holds while the machine stays hot: no return to 0%.
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      { Data: fanPercentToSpeed(100) },
    );
  });

  it("commands full speed at critical temperatures in automatic mode", async () => {
    await fanControl();
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    mockTemperatures(96, 30);
    await waitUntilFanPercent(100);
  });

  it("fails hot instead of holding fixed 0% while sensors fail", async () => {
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    mockedGetCall.mockRejectedValue(new Error("sensor unavailable"));
    await fanControl();
    // Startup already fails hot before the first sample, and failed
    // collections keep fans at 100% without ever issuing a 0% stop.
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(100),
    });
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).not.toHaveBeenCalledWith("0x6b", "SetFixedFanSpeed", {
      Data: fanPercentToSpeed(0),
    });
    expect(mockedSetCall).not.toHaveBeenCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(0),
    });
  });

  it("restarts the cooling delay after fixed mode even when its sensors failed", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 80;
    await fanControl();
    state.doFixedSpeed = false;
    await vi.advanceTimersByTimeAsync(
      (WAIT_RAMP_DOWN_CYCLES - 2) * CYCLE_DURATION + 1000,
    );
    state.doFixedSpeed = true;
    mockedGetCall.mockRejectedValue(new Error("sensor unavailable"));
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
    state.doFixedSpeed = false;
    mockTemperatures(30, 30);
    mockedSetCall.mockClear();
    await vi.advanceTimersByTimeAsync(3 * CYCLE_DURATION + 1000);
    expect(mockedSetCall).not.toHaveBeenCalled();
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ appliedSpeed: 80, target: 15 }),
    );
    warning.mockRestore();
  });

  it("attempts to restore BIOS auto mode even when disabling fixed mode fails", async () => {
    mockedSetCall.mockRejectedValueOnce(new Error("fixed mode write failed"));
    await expect(restoreAutoFanControl()).rejects.toThrow(
      "Failed to restore BIOS fan control",
    );
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x71", "SetAutoFanStatus", {
      Data: 1,
    });
  });

  it("restores BIOS fan control even when the fan-write queue is wedged", async () => {
    // Wedge the queue behind a write that never settles on its own.
    let releaseStuckWrite: (() => void) | undefined;
    mockedSetCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseStuckWrite = () => resolve(undefined);
        }),
    );
    const stuck = applyFixedFan(80);
    await vi.advanceTimersByTimeAsync(0);
    // restoreAutoFanControl must not wait forever: after 2 s it attempts
    // the BIOS handoff anyway.
    const restore = restoreAutoFanControl();
    await vi.advanceTimersByTimeAsync(2_000);
    await restore;
    expect(mockedSetCall).toHaveBeenCalledWith("0x6a", "SetFixedFanStatus", {
      Data: 0,
    });
    expect(mockedSetCall).toHaveBeenCalledWith("0x71", "SetAutoFanStatus", {
      Data: 1,
    });
    // Drain the wedge so later tests get a working fan-write queue.
    releaseStuckWrite?.();
    await stuck;
  });

  it("should use highest fan speed when readings are invalid", async () => {
    await fanControl();
    await waitUntilFanPercent(15);
    mockedGetCall.mockResolvedValue(NaN);
    await waitUntilFanPercent(lastSpeed(state.gpuFanTable));
  });

  it("should use highest fan speed when temperature reads reject", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    await fanControl();
    await waitUntilFanPercent(15);
    mockedGetCall.mockRejectedValue(new Error("WMI read failed"));
    await waitUntilFanPercent(lastSpeed(state.gpuFanTable));

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.any(Error),
    );
    warning.mockRestore();
  });

  it("fails hot when only a single temperature read fails", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    let cpuReads = 0;
    await fanControl();
    await waitUntilFanPercent(15);
    mockedGetCall.mockImplementation((methodId: string) => {
      if (methodId === "0xe1") {
        cpuReads++;
        return cpuReads === 1
          ? Promise.reject(new Error("transient WMI failure"))
          : Promise.resolve(30);
      }
      return Promise.resolve(30);
    });

    // One failed read among good ones must not be diluted by averaging
    await waitUntilFanPercent(lastSpeed(state.gpuFanTable));

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.any(Error),
    );
    warning.mockRestore();
  });

  it("fails hot to the highest configured speed with non-monotonic tables", async () => {
    // Nothing enforces monotonic speeds: the last row is not the maximum
    state.gpuFanTable = [
      [40, 15],
      [78, 80],
      [83, 100],
      [90, 40],
    ];
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    await fanControl();
    await waitUntilFanPercent(15);
    mockedGetCall.mockRejectedValue(new Error("WMI read failed"));

    // Highest speed anywhere in the tables (100), not the last row (40)
    await waitUntilFanPercent(100);

    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.any(Error),
    );
    warning.mockRestore();
  });

  it("reports last-known temperatures instead of sentinel values on failure", async () => {
    await fanControl();
    await waitUntilFanPercent(15);
    mockTemperatures(90, 30);
    // One successful collection establishes the last-known averages (90/30)
    // and applies the first gradient step from 15% toward the 50% target
    await waitUntilFanPercent(33);
    // Successful collections publish current measurements, no failure flag
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        avgCPUTemp: 90,
        avgGPUTemp: 30,
        sensorFailure: false,
      }),
    );
    mockedPublishActivity.mockClear();

    let cpuReads = 0;
    mockedGetCall.mockImplementation((methodId: string) => {
      if (methodId === "0xe1") {
        cpuReads++;
        return cpuReads === 1
          ? Promise.reject(new Error("transient WMI failure"))
          : Promise.resolve(30);
      }
      return Promise.resolve(30);
    });

    await waitUntilFanPercent(lastSpeed(state.gpuFanTable));

    // Fans fail hot, but the published temperatures are the last real
    // measurements — not a 200 sentinel displayed as a reading
    expect(mockedPublishActivity).toHaveBeenCalledTimes(1);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith({
      appliedSpeed: 100,
      avgCPUTemp: 90,
      avgGPUTemp: 30,
      target: 100,
      sensorFailure: true,
    });
  });

  it("does not publish fabricated temperatures before any successful collection", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    mockedGetCall.mockRejectedValue(new Error("WMI read failed"));
    fanControl();

    // Fans still fail hot...
    await waitUntilFanPercent(lastSpeed(state.gpuFanTable));
    await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);

    // ...but no activity with fabricated temperatures is ever published
    expect(mockedPublishActivity).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.any(Error),
    );
    warning.mockRestore();
  });

  it("handles a read that rejects after the read timeout already fired", async () => {
    // The global process is typed by Bun, whose `on` overloads don't accept
    // a pre-declared listener for this event; cast to plain emitter
    // signatures for the standard NodeJS behavior (same runtime object).
    type UnhandledRejectionEvents = {
      on(
        event: "unhandledRejection",
        listener: (reason: unknown) => void,
      ): unknown;
      off(
        event: "unhandledRejection",
        listener: (reason: unknown) => void,
      ): unknown;
    };
    const nodeProcess = process as unknown as UnhandledRejectionEvents;
    let unhandledRejections = 0;
    const onUnhandledRejection = (reason: unknown) => {
      void reason;
      unhandledRejections++;
    };
    nodeProcess.on("unhandledRejection", onUnhandledRejection);
    let rejectStalledRead: ((reason: Error) => void) | undefined;
    mockedGetCall.mockImplementation(() => {
      return new Promise<number>((_, reject) => {
        if (!rejectStalledRead) {
          rejectStalledRead = reject;
        }
      });
    });

    try {
      fanControl();

      // Startup is already fail-hot; wait for the stalled read's timeout
      // before checking that its late rejection remains handled.
      await vi.advanceTimersByTimeAsync(CYCLE_DURATION + SENSOR_READ_TIMEOUT);
      expect(mockedGetCall).toHaveBeenCalledTimes(1);

      // The underlying read rejects long after the timeout consumed it
      rejectStalledRead?.(new Error("late rejection"));
      await vi.advanceTimersByTimeAsync(10);

      // withReadTimeout keeps a rejection handler attached, so this late
      // rejection must not surface as an unhandledRejection — the server
      // entry point turns those into process.exit(1)
      expect(unhandledRejections).toBe(0);
    } finally {
      nodeProcess.off("unhandledRejection", onUnhandledRejection);
    }
  });

  it("keeps collections serialized when sensor reads are slow", async () => {
    await fanControl();
    await waitUntilFanPercent(15);
    let readsInFlight = 0;
    let maxReadsInFlight = 0;
    mockedGetCall.mockImplementation((methodId: string) => {
      readsInFlight++;
      maxReadsInFlight = Math.max(maxReadsInFlight, readsInFlight);
      return new Promise<number>((resolve) => {
        setTimeout(() => {
          readsInFlight--;
          resolve(methodId === "0xe1" ? 90 : 30);
        }, 600);
      });
    });

    // A full slow cycle takes ~6.4s (9 reads x 600ms + 2x 500ms sleeps), so
    // several 2s ticks fire mid-cycle and must be skipped. The first
    // gradient step from 15% toward the 50% target still gets applied.
    await waitUntilFanPercent(33);

    // No two sensor reads were ever in flight at the same time
    expect(maxReadsInFlight).toBe(1);
  });

  it("latches critical emergency cooling on a single >=95C spike before averaging", async () => {
    await fanControl();
    await waitUntilFanPercent(15);

    let cpuSample = 0;
    mockedGetCall.mockImplementation((methodId: string) => {
      if (methodId === "0xe1") {
        cpuSample++;
        // [96, 90, 90] averages 92C, which would miss >=95C if averaged first.
        return Promise.resolve(cpuSample === 1 ? 96 : 90);
      }
      return Promise.resolve(60);
    });

    await waitUntilFanPercent(100);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: 100,
        avgCPUTemp: 96,
        target: 100,
        sensorFailure: false,
      }),
    );
  });

  it("retains critical emergency cooling when a later sensor read fails in the same cycle", async () => {
    state.cpuFanTable = [
      [40, 15],
      [85, 85],
    ];
    state.gpuFanTable = [
      [40, 15],
      [85, 85],
    ];
    await fanControl();
    await waitUntilFanPercent(15);

    mockedGetCall.mockImplementation((methodId: string) => {
      if (methodId === "0xe1") return Promise.resolve(96);
      return Promise.reject(new Error("gpu sensor failed"));
    });

    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    await waitUntilFanPercent(100);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: 100,
        target: 100,
        sensorFailure: true,
      }),
    );
    warning.mockRestore();
  });

  it("prevents manual fixed-fan writes from lowering an active critical thermal override until recovery", async () => {
    state.doFixedSpeed = true;
    state.fixedPercentage = 20;
    await fanControl();
    mockTemperatures(96, 70);
    await waitUntilFanPercent(100);

    // A manual command must not slow fans while critical temperature is active,
    // while still retaining the user's preset for recovery.
    mockedSetCall.mockClear();
    state.fixedPercentage = 10;
    await applyFixedFan(10);
    expect(mockedSetCall).not.toHaveBeenCalled();

    // Once temperatures recover below 95C, the retained preset is applied.
    mockTemperatures(55, 50);
    await waitUntilFanPercent(10);
  });

  it("reports the attempted emergency target when an emergency fan write rejects", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    mockTemperatures(50, 50);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);

    // Reject both writes when critical temperature triggers 100%.
    mockTemperatures(96, 60);
    mockedSetCall.mockRejectedValueOnce(new Error("EC write failed"));
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: null,
        target: 100,
        sensorFailure: false,
      }),
    );

    // Recover, then reject the fixed-0% sensor-failure fail-hot write.
    mockedSetCall.mockResolvedValue(undefined);
    mockTemperatures(50, 50);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedGetCall.mockRejectedValue(new Error("sensor down"));
    mockedSetCall.mockRejectedValueOnce(new Error("EC write failed"));
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: null,
        target: 100,
        sensorFailure: true,
      }),
    );
    warning.mockRestore();
  });

  it("bounds recovery-write waits behind a stalled native read and keeps publishing telemetry", async () => {
    await fanControl();
    await waitUntilFanPercent(15);
    mockedPublishActivity.mockClear();
    mockedSetCall.mockClear();

    // Simulate a shared native queue where both the stalled sensor read and
    // the queued fail-hot write block until the native call settles.
    let releaseNative: (() => void) | undefined;
    const nativeGate = new Promise<void>((resolve) => {
      releaseNative = () => resolve(undefined);
    });
    mockedGetCall.mockImplementation(() => nativeGate.then(() => 40));
    mockedSetCall.mockImplementation(() => nativeGate);

    // Advance past sensor read timeout + bounded recovery wait + two more ticks.
    await vi.advanceTimersByTimeAsync(
      CYCLE_DURATION + SENSOR_READ_TIMEOUT + 1_000 + 2 * CYCLE_DURATION,
    );

    // At most one fail-hot write pair was queued (first SetFixedFanSpeed), and
    // subsequent ticks continued publishing sensorFailure telemetry.
    expect(mockedSetCall).toHaveBeenCalledTimes(1);
    expect(mockedPublishActivity.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ sensorFailure: true, target: 100 }),
    );

    releaseNative?.();
    mockTemperatures(40, 40);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    // Once the stalled native queue releases, the single queued fail-hot pair
    // completes in order and monitoring resumes with healthy telemetry.
    expect(mockedSetCall.mock.calls.slice(0, 2)).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(100) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(100) }],
    ]);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ sensorFailure: false }),
    );
  });

  it("publishes unconfirmed telemetry after a manual write times out", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    await fanControl();
    await waitUntilFanPercent(15);
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();

    let releaseWrite: (() => void) | undefined;
    mockedSetCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseWrite = resolve;
        }),
    );
    const write = applyFixedFan(80);
    const rejection = expect(write).rejects.toThrow(
      "Manual fan write timed out",
    );
    await vi.advanceTimersByTimeAsync(MANUAL_WRITE_WAIT);
    await rejection;

    let releaseRead: (() => void) | undefined;
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseRead = () => resolve(30);
        }),
    );
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    await vi.advanceTimersByTimeAsync(
      SENSOR_READ_TIMEOUT + 1_000 + CYCLE_DURATION,
    );

    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: null,
        sensorFailure: true,
        target: lastSpeed(state.gpuFanTable),
      }),
    );
    expect(mockedSetCall).toHaveBeenCalledTimes(1);

    releaseRead?.();
    releaseWrite?.();
    await vi.advanceTimersByTimeAsync(0);
    warning.mockRestore();
  });

  it("keeps fixed 0% floored during sensor failure even after the recovery write and manual 0% commands", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    mockedGetCall.mockRejectedValue(new Error("sensor down"));
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      { Data: fanPercentToSpeed(100) },
    );

    // A manual 0% write while sensors remain down must stay floored at 100%.
    mockedSetCall.mockClear();
    await applyFixedFan(0);
    expect(mockedSetCall).not.toHaveBeenCalled();

    // Changing from nonzero fixed speed to 0% during sensor failure also floors
    // immediately instead of stopping fans until the next cycle.
    state.fixedPercentage = 30;
    await applyFixedFan(30);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(30),
    });
    state.fixedPercentage = 0;
    await applyFixedFan(0);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(100),
    });

    // Healthy readings clear sensor failure and restore the saved preset.
    mockTemperatures(50, 50);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(0),
    });
    warning.mockRestore();
  });

  it("holds critical emergency speed with hysteresis until temperatures drop below 90C", async () => {
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    // Wait for startup fail-hot to settle to fixed 0% at healthy temperatures.
    await waitUntilFanPercent(0);
    mockTemperatures(96, 60);
    await waitUntilFanPercent(100);

    // 93C is below 95C but within the 90C release hysteresis band: hold 100%.
    mockedSetCall.mockClear();
    mockTemperatures(93, 60);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).not.toHaveBeenCalled();
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ appliedSpeed: 100, target: 100 }),
    );

    // Dropping below 90C releases the latch and restores fixed 0%.
    mockTemperatures(89, 60);
    await waitUntilFanPercent(0);
  });

  it("treats implausibly high EC sentinel temperatures (>150C) as sensor failure and fails hot", async () => {
    await fanControl();
    await waitUntilFanPercent(15);
    mockTemperatures(65, 55);
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);

    // 255 (0xFF) is a common EC error byte, not a valid temperature measurement.
    mockTemperatures(255, 55);
    await waitUntilFanPercent(100);
    expect(mockedPublishActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appliedSpeed: 100,
        avgCPUTemp: 65,
        avgGPUTemp: 55,
        target: 100,
        sensorFailure: true,
      }),
    );
  });

  it("handles a deferred fail-hot recovery write that rejects after its bounded wait without unhandled rejections", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    type UnhandledRejectionEvents = {
      on(
        event: "unhandledRejection",
        listener: (reason: unknown) => void,
      ): unknown;
      off(
        event: "unhandledRejection",
        listener: (reason: unknown) => void,
      ): unknown;
    };
    const nodeProcess = process as unknown as UnhandledRejectionEvents;
    let unhandled = 0;
    const onUnhandled = () => {
      unhandled++;
    };
    nodeProcess.on("unhandledRejection", onUnhandled);

    try {
      await fanControl();
      await waitUntilFanPercent(15);
      mockedSetCall.mockClear();

      let releaseRead: (() => void) | undefined;
      let rejectWrite: ((err: Error) => void) | undefined;
      mockedGetCall.mockImplementation(
        () =>
          new Promise<number>((resolve) => {
            releaseRead ??= () => resolve(40);
          }),
      );
      mockedSetCall.mockImplementation(
        () =>
          new Promise<void>((_, reject) => {
            rejectWrite ??= reject;
          }),
      );

      await vi.advanceTimersByTimeAsync(
        CYCLE_DURATION + SENSOR_READ_TIMEOUT + 1_000,
      );
      // Reject the deferred recovery write AFTER the 1 s bounded wait expired.
      rejectWrite?.(new Error("late EC write failure"));
      releaseRead?.();
      await vi.advanceTimersByTimeAsync(10);

      expect(unhandled).toBe(0);
      expect(warning).toHaveBeenCalledWith(
        "[FanControl] Deferred fan write failed:",
        expect.any(Error),
      );
    } finally {
      nodeProcess.off("unhandledRejection", onUnhandled);
      warning.mockRestore();
    }
  });

  it("clears the 2s race timer when restoreAutoFanControl runs on an idle queue", async () => {
    expect(vi.getTimerCount()).toBe(0);
    await restoreAutoFanControl();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("re-applies active fan duty on the cycle after 5-minute reinitialization", async () => {
    // Fixed mode: after 5 minutes, reinit clears appliedFanPercentage so the
    // next cycle re-writes the active duty even though the target did not change.
    state.doFixedSpeed = true;
    state.fixedPercentage = 55;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedSetCall.mockClear();

    // Advance just past the 5-minute reinit interval plus one control cycle.
    await vi.advanceTimersByTimeAsync(5 * 60_000 + CYCLE_DURATION);

    const reinitStatusCalls = mockedSetCall.mock.calls.filter(
      (call) => call[1] === "SetFixedFanStatus" && call[2].Data === 1,
    );
    const reappliedDutyCalls = mockedSetCall.mock.calls.filter(
      (call) =>
        (call[1] === "SetFixedFanSpeed" || call[1] === "SetGPUFanDuty") &&
        call[2].Data === fanPercentToSpeed(55),
    );
    expect(reinitStatusCalls.length).toBeGreaterThanOrEqual(1);
    expect(reappliedDutyCalls).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(55) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(55) }],
    ]);

    // Automatic mode: same re-application guarantee after 5-minute reinit.
    state.doFixedSpeed = false;
    mockTemperatures(30, 30);
    await fanControl();
    await waitUntilFanPercent(15);
    mockedSetCall.mockClear();

    await vi.advanceTimersByTimeAsync(5 * 60_000 + 2 * CYCLE_DURATION);
    const autoReappliedCalls = mockedSetCall.mock.calls.filter(
      (call) =>
        (call[1] === "SetFixedFanSpeed" || call[1] === "SetGPUFanDuty") &&
        call[2].Data === fanPercentToSpeed(15),
    );
    expect(autoReappliedCalls).toEqual([
      ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(15) }],
      ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(15) }],
    ]);
  });

  it("floors automatic sensor-failure fallback at 80% even when configured tables peak lower", async () => {
    state.cpuFanTable = [
      [40, 15],
      [85, 50],
    ];
    state.gpuFanTable = [
      [40, 15],
      [85, 60],
    ];
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    try {
      await fanControl();
      await waitUntilFanPercent(15);
      mockedGetCall.mockRejectedValue(new Error("sensor read failed"));

      await waitUntilFanPercent(80);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: 80,
          target: 80,
          sensorFailure: true,
        }),
      );
    } finally {
      warning.mockRestore();
    }
  });

  it("bounds a stalled startup duty write and keeps the cycle lock releasable", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 50;
    let releaseDuty: (() => void) | undefined;
    let dutyCalls = 0;
    mockedSetCall.mockImplementation((_id, methodName) => {
      if (methodName === "SetFixedFanSpeed" || methodName === "SetGPUFanDuty") {
        dutyCalls++;
        if (dutyCalls === 1) {
          return new Promise<void>((resolve) => {
            releaseDuty = resolve;
          });
        }
      }
      return Promise.resolve();
    });
    try {
      const start = fanControl();
      await vi.advanceTimersByTimeAsync(1_000);
      await start;
      expect(dutyCalls).toBe(1);

      await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: null,
          target: 50,
          sensorFailure: false,
        }),
      );

      await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity.mock.calls.length).toBeGreaterThanOrEqual(2);

      releaseDuty?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(mockedSetCall.mock.calls.slice(4, 6)).toEqual([
        ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(50) }],
        ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(50) }],
      ]);
    } finally {
      releaseDuty?.();
      warning.mockRestore();
    }
  });

  it("bounds automatic cycle writes when a native duty call stalls", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    await fanControl();
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();
    let releaseDuty: (() => void) | undefined;
    let dutyCalls = 0;
    mockedSetCall.mockImplementation((_id, methodName) => {
      if (methodName === "SetFixedFanSpeed" || methodName === "SetGPUFanDuty") {
        dutyCalls++;
        if (dutyCalls === 1) {
          return new Promise<void>((resolve) => {
            releaseDuty = resolve;
          });
        }
      }
      return Promise.resolve();
    });
    try {
      await vi.advanceTimersByTimeAsync(CYCLE_DURATION + 2_500);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: null,
          target: 15,
          sensorFailure: false,
        }),
      );

      const published = mockedPublishActivity.mock.calls.length;
      await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity.mock.calls.length).toBeGreaterThan(
        published,
      );

      releaseDuty?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(mockedSetCall.mock.calls.slice(0, 2)).toEqual([
        ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(15) }],
        ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(15) }],
      ]);
    } finally {
      releaseDuty?.();
      warning.mockRestore();
    }
  });

  it("bounds a stalled critical emergency write while retaining fail-safe telemetry", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    expect(mockedSetCall).toHaveBeenLastCalledWith("0x47", "SetGPUFanDuty", {
      Data: fanPercentToSpeed(0),
    });
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();
    let releaseDuty: (() => void) | undefined;
    let dutyCalls = 0;
    mockedSetCall.mockImplementation((_id, methodName) => {
      if (methodName === "SetFixedFanSpeed" || methodName === "SetGPUFanDuty") {
        dutyCalls++;
        if (dutyCalls === 1) {
          return new Promise<void>((resolve) => {
            releaseDuty = resolve;
          });
        }
      }
      return Promise.resolve();
    });
    try {
      mockTemperatures(96, 30);
      await vi.advanceTimersByTimeAsync(CYCLE_DURATION + 1_500);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: null,
          target: 100,
          sensorFailure: false,
        }),
      );

      const published = mockedPublishActivity.mock.calls.length;
      await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
      expect(dutyCalls).toBe(1);
      expect(mockedPublishActivity.mock.calls.length).toBeGreaterThan(
        published,
      );
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ appliedSpeed: null, target: 100 }),
      );

      releaseDuty?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(mockedSetCall.mock.calls[0]).toEqual([
        "0x6b",
        "SetFixedFanSpeed",
        { Data: fanPercentToSpeed(100) },
      ]);
    } finally {
      releaseDuty?.();
      warning.mockRestore();
    }
  });

  it("bounds a stalled 5-minute reinitialization and does not stack retries", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 50;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();
    let releaseInit: (() => void) | undefined;
    mockedSetCall.mockImplementation((_id, methodName) => {
      if (methodName === "SetSuperQuiet" && releaseInit === undefined) {
        return new Promise<void>((resolve) => {
          releaseInit = resolve;
        });
      }
      return Promise.resolve();
    });
    try {
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1_500);
      expect(
        mockedSetCall.mock.calls.filter((call) => call[1] === "SetSuperQuiet"),
      ).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(2 * CYCLE_DURATION);
      expect(mockedPublishActivity.mock.calls.length).toBeGreaterThanOrEqual(1);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(
        mockedSetCall.mock.calls.filter((call) => call[1] === "SetSuperQuiet"),
      ).toHaveLength(1);
      expect(warning).toHaveBeenCalled();

      releaseInit?.();
      await vi.advanceTimersByTimeAsync(0);
    } finally {
      releaseInit?.();
      warning.mockRestore();
    }
  });

  it("handles a failed collection after a manual write lands during the read", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();
    let releaseRead: ((value: number) => void) | undefined;
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseRead = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    await applyFixedFan(0);
    mockedSetCall.mockClear();
    try {
      releaseRead?.(Number.NaN);
      await vi.advanceTimersByTimeAsync(10);
      expect(mockedSetCall.mock.calls).toEqual([
        ["0x6b", "SetFixedFanSpeed", { Data: fanPercentToSpeed(100) }],
        ["0x47", "SetGPUFanDuty", { Data: fanPercentToSpeed(100) }],
      ]);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: 100,
          target: 100,
          sensorFailure: true,
        }),
      );
    } finally {
      releaseRead?.(Number.NaN);
      warning.mockRestore();
    }
  });

  it("queues fail-hot recovery after a pending manual write when sensors fail", async () => {
    const warning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    state.doFixedSpeed = true;
    state.fixedPercentage = 0;
    await fanControl();
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    mockedSetCall.mockClear();
    mockedPublishActivity.mockClear();
    let releaseRead: ((value: number) => void) | undefined;
    mockedGetCall.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          releaseRead = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(CYCLE_DURATION);
    let releaseManual: (() => void) | undefined;
    let dutyCalls = 0;
    mockedSetCall.mockImplementation((_id, methodName) => {
      if (methodName === "SetFixedFanSpeed" || methodName === "SetGPUFanDuty") {
        dutyCalls++;
        if (dutyCalls === 1) {
          return new Promise<void>((resolve) => {
            releaseManual = resolve;
          });
        }
      }
      return Promise.resolve();
    });
    const manual = applyFixedFan(0);
    await vi.advanceTimersByTimeAsync(0);
    try {
      releaseRead?.(Number.NaN);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(mockedPublishActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          appliedSpeed: null,
          target: 100,
          sensorFailure: true,
        }),
      );

      releaseManual?.();
      await vi.advanceTimersByTimeAsync(0);
      await manual;
      await vi.advanceTimersByTimeAsync(0);
      expect(
        mockedSetCall.mock.calls
          .filter(
            (call) =>
              call[1] === "SetFixedFanSpeed" || call[1] === "SetGPUFanDuty",
          )
          .map((call) => call[2]?.Data),
      ).toEqual([
        fanPercentToSpeed(0),
        fanPercentToSpeed(0),
        fanPercentToSpeed(100),
        fanPercentToSpeed(100),
      ]);
    } finally {
      releaseRead?.(Number.NaN);
      releaseManual?.();
      await manual.catch(() => undefined);
      warning.mockRestore();
    }
  });
});
