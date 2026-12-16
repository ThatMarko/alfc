import type { FanTable } from "../../common/types";
import { getCall, setCall } from "../native/index";
import { state } from "../state/index";
import { publishActivity } from "../websocket/index";
import { FanWriteBusyError, FanWriteTimeoutError } from "./errors";

export const WAIT_RAMP_DOWN_CYCLES = 30;
export const WAIT_RAMP_UP_CYCLES = 1;
export const CYCLE_DURATION = 2_000;
const TEMP_POLL_INTERVAL = 500;
export const SENSOR_READ_TIMEOUT = 5_000;
const FIXED_MODE_SAMPLES_PER_CYCLE = 1;
// At or above this temperature the hardware is in thermal danger: the
// controller commands full speed no matter what mode or curve is active.
// 95°C sits above the highest point of the shipped curves (88°C) and
// close to typical mobile thermal limits, so it never overrides a curve
// that is still ramping normally at 90°C.
const CRITICAL_TEMP_C = 95;
// Require a 5°C drop before releasing a latched critical override so
// temperatures oscillating around 94–96°C cannot chatter fans in fixed mode.
const CRITICAL_TEMP_RELEASE_C = 90;
// Readings above 150°C (for example a 0xFF/255 EC read-error byte) cannot be
// real silicon temperatures; treat them as sensor failures and fail hot.
const MAX_PLAUSIBLE_TEMP_C = 150;
const EMERGENCY_FAN_PERCENT = 100;
// A fail-hot target must actually move air. Legacy configs can hold tables
// whose fastest entry is far below this; the emergency path floors it.
const MIN_EMERGENCY_FAN_PERCENT = 80;
export const MANUAL_WRITE_WAIT = 5_000;
export const MAX_OUTSTANDING_MANUAL_WRITES = 2;
const INTERNAL_WRITE_WAIT = 1_000;
const RESTORE_WRITE_WAIT = 4_000;

let autoFanInterval: ReturnType<typeof setInterval> | null = null;
let reinitInterval: ReturnType<typeof setInterval> | null = null;
let fanControlRunId = 0;
let isFanControlShuttingDown = false;
// Whether a collection cycle is currently in flight. Module-scoped and
// shared across all runs so restarts can never overlap collections. Each
// consumer read has a deadline; native channel ownership can outlive it.
let isCycleInFlight = false;
// A consumer timeout cannot cancel an ACPI operation. Keep its real lifetime
// separate from the collection's timeout, including across controller runs.
let sensorReadInFlight: ReturnType<typeof getCall> | null = null;
let fanWriteQueue: Promise<void> = Promise.resolve();
let appliedFanPercentage: number | null = null;
let manualWriteVersion = 0;
let pendingManualWrites = 0;
let outstandingManualWrites = 0;
type ManualWriteToken = { expired: boolean };
let requiresBiosRestore = false;
// Track critical thermal latch and active sensor failure independently so a
// recovery write or mode change never clears an active safety floor.
let criticalThermalLatch = false;
let sensorsFailing = false;
// At most one deferred recovery write may remain queued behind a wedged native
// sensor read so later cycles keep publishing sensorFailure telemetry without
// stacking duplicate writes on the native queue.
let pendingInternalWrite: { target: number; promise: Promise<boolean> } | null =
  null;
let pendingNativeInitWrite: Promise<unknown> | null = null;

export function isFanControlRestoreRequired(): boolean {
  return requiresBiosRestore;
}

export function awaitFanControlIdle(): Promise<void> {
  return fanWriteQueue;
}

function enqueueFanWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = fanWriteQueue.then(() => {
    if (isFanControlShuttingDown) {
      throw new Error("Fan control is shutting down");
    }
    return operation();
  });
  fanWriteQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function cleanupFanControlIntervals() {
  if (autoFanInterval) {
    clearInterval(autoFanInterval);
    autoFanInterval = null;
  }

  if (reinitInterval) {
    clearInterval(reinitInterval);
    reinitInterval = null;
  }
}

export function startFanControlShutdown() {
  if (isFanControlShuttingDown) {
    return;
  }

  isFanControlShuttingDown = true;
  fanControlRunId++;
  cleanupFanControlIntervals();
  criticalThermalLatch = false;
  sensorsFailing = false;
  pendingInternalWrite = null;
}

// Gigabyte/Aorus EC firmware scales fixed fan duty across 0..229 (0xE5)
// rather than the full uint8 0..255 range.
export function fanPercentToSpeed(percent: number) {
  return Math.ceil((percent / 100.0) * 229);
}

async function applyFixedFanSpeed(speed: number) {
  if (isFanControlShuttingDown) {
    throw new Error("Fan control is shutting down");
  }
  try {
    await setCall("0x6b", "SetFixedFanSpeed", { Data: speed });
  } catch (error) {
    throw new Error(`SetFixedFanSpeed failed: ${String(error)}`, {
      cause: error,
    });
  }

  if (isFanControlShuttingDown) {
    throw new Error("Fan control is shutting down");
  }
  try {
    await setCall("0x47", "SetGPUFanDuty", { Data: speed });
  } catch (error) {
    throw new Error(`SetGPUFanDuty failed: ${String(error)}`, { cause: error });
  }
}

function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(onTimeout());
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function waitForManualWrite(
  write: Promise<boolean>,
  percent: number,
  token: ManualWriteToken,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = setTimeout(() => {
      finished = true;
      token.expired = true;
      appliedFanPercentage = null;
      console.warn(
        `[FanControl] Manual fan write to ${percent}% timed out; output unconfirmed.`,
      );
      reject(new FanWriteTimeoutError());
    }, MANUAL_WRITE_WAIT);
    write.then(
      (applied) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (!applied) {
          reject(new FanWriteTimeoutError());
          return;
        }
        resolve();
      },
      (error: unknown) => {
        if (finished) {
          console.warn(
            "[FanControl] Timed-out manual fan write failed:",
            error,
          );
          return;
        }
        finished = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function applyFixedFan(percent: number) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error("Fan percentage must be from 0 to 100");
  }
  if (outstandingManualWrites >= MAX_OUTSTANDING_MANUAL_WRITES) {
    throw new FanWriteBusyError();
  }
  manualWriteVersion++;
  pendingManualWrites++;
  outstandingManualWrites++;
  const token: ManualWriteToken = { expired: false };
  const write = writeFanPercentage(percent, undefined, token);
  write.then(
    () => {
      outstandingManualWrites--;
    },
    () => {
      outstandingManualWrites--;
    },
  );
  try {
    await waitForManualWrite(write, percent, token);
  } finally {
    pendingManualWrites--;
  }
}

function effectiveFanPercent(requested: number): number {
  if (criticalThermalLatch) {
    return Math.max(requested, EMERGENCY_FAN_PERCENT);
  }
  if (sensorsFailing && requested === 0) {
    return Math.max(highestFanTarget(), MIN_EMERGENCY_FAN_PERCENT);
  }
  return requested;
}

// Returns true when the percentage was actually applied. A cycle write
// skipped because a newer manual write superseded it, or because one is
// still pending, returns false: callers must not record a skipped write
// as the applied target.
function writeFanPercentage(
  percent: number,
  expectedVersion?: number,
  manualToken?: ManualWriteToken,
): Promise<boolean> {
  return enqueueFanWrite(async () => {
    if (manualToken?.expired) return false;
    if (
      expectedVersion !== undefined &&
      (expectedVersion !== manualWriteVersion || pendingManualWrites > 0)
    )
      return false;
    const effectivePercent = effectiveFanPercent(percent);
    if (
      effectivePercent !== percent &&
      appliedFanPercentage === effectivePercent
    ) {
      return true;
    }
    try {
      await applyFixedFanSpeed(fanPercentToSpeed(effectivePercent));
      if (manualToken?.expired) {
        appliedFanPercentage = null;
        return false;
      }
      appliedFanPercentage = effectivePercent;
      return true;
    } catch (error) {
      // One of the two fan writes may have succeeded. Never label the old
      // or requested percentage as confirmed while their state is unknown.
      appliedFanPercentage = null;
      throw error;
    }
  });
}

// When a stalled native write occupies the shared queue, awaiting it
// indefinitely would pin isCycleInFlight true forever and halt telemetry.
// Keep at most one internal write queued per target and bound every caller.
async function writeInternalFanPercentage(
  target: number,
  expectedVersion?: number,
): Promise<boolean> {
  if (pendingInternalWrite && pendingInternalWrite.target >= target) {
    return false;
  }

  const writePromise = writeFanPercentage(target, expectedVersion);
  const entry = { target, promise: writePromise };
  pendingInternalWrite = entry;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const monitored = writePromise.then(
    (applied) => {
      if (pendingInternalWrite === entry) pendingInternalWrite = null;
      return applied;
    },
    (error: unknown) => {
      if (pendingInternalWrite === entry) pendingInternalWrite = null;
      if (timedOut) {
        console.warn("[FanControl] Deferred fan write failed:", error);
        return false;
      }
      throw error;
    },
  );

  const waitPromise = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      timer = undefined;
      timedOut = true;
      appliedFanPercentage = null;
      console.warn(
        `[FanControl] Fan write to ${target}% timed out; output unconfirmed.`,
      );
      resolve(false);
    }, INTERNAL_WRITE_WAIT);
  });

  try {
    return await Promise.race([monitored, waitPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

// Inverse of initFanControl() — must be updated if initFanControl changes.
export async function restoreAutoFanControl() {
  // Shutdown drains the fan-write queue first, but a hung write must not
  // consume the whole restore budget. Wait only briefly for ordering,
  // then attempt the BIOS handoff regardless; the shutdown path bounds
  // the restore itself, and the init-failure caller fails startup if the
  // handoff is not confirmed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 2_000);
  });
  try {
    await Promise.race([fanWriteQueue, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
  const results = await Promise.allSettled([
    withDeadline(
      setCall("0x6a", "SetFixedFanStatus", { Data: 0 }),
      RESTORE_WRITE_WAIT,
      () => new Error("SetFixedFanStatus timed out during BIOS restore"),
    ),
    withDeadline(
      setCall("0x71", "SetAutoFanStatus", { Data: 1 }),
      RESTORE_WRITE_WAIT,
      () => new Error("SetAutoFanStatus timed out during BIOS restore"),
    ),
  ]);
  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((result) => result.reason),
      "Failed to restore BIOS fan control",
    );
  }
  requiresBiosRestore = false;
}

type SensorRead = number | "stale" | "failed";

type TempCollection =
  | {
      status: "collected";
      avgCPUTemp: number;
      avgGPUTemp: number;
      critical: boolean;
    }
  | { status: "failed"; critical: boolean }
  | { status: "stale" };

// Checks staleness before every ACPI read: a cancelled run must stop issuing
// calls. An already-pending read cannot be aborted from JS, so it is bounded
// by a timeout instead. This bounds collection work, while a held native
// operation still blocks new reads until the transport actually settles.
async function readSensor(
  runId: number,
  methodId: string,
  methodName: string,
): Promise<SensorRead> {
  if (isFanControlShuttingDown || runId !== fanControlRunId) {
    return "stale";
  }

  // A consumer timeout cannot cancel an ACPI operation, and a new read must
  // never queue behind a wedged one on the shared channel. But the stalled
  // read must not wedge the control loop either: report the failure at
  // once so the cycle fails hot, and let the loop keep ticking. If the
  // wedged operation ever settles, its release clears the marker and
  // normal reads resume.
  if (sensorReadInFlight !== null) {
    return "failed";
  }

  try {
    const read = getCall(methodId, methodName);
    sensorReadInFlight = read;
    const release = () => {
      if (sensorReadInFlight === read) sensorReadInFlight = null;
    };
    // Both handlers remain attached after a timeout; a late native rejection
    // must neither become unhandled nor permit another queued sensor request.
    void read.then(release, release);
    const result = await withReadTimeout(read);
    if (
      typeof result !== "number" ||
      !Number.isFinite(result) ||
      result < 0 ||
      result > MAX_PLAUSIBLE_TEMP_C
    )
      return "failed";
    return result;
  } catch (error) {
    console.warn(`[FanControl] ${methodName} failed:`, error);
    return "failed";
  }
}

function withReadTimeout(promise: ReturnType<typeof getCall>) {
  return new Promise<Awaited<ReturnType<typeof getCall>>>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out after ${SENSOR_READ_TIMEOUT}ms`)),
      SENSOR_READ_TIMEOUT,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function callSetForInit(methodId: string, methodName: string, data: number) {
  const call = setCall(methodId, methodName, { Data: data });
  return withDeadline(call, INTERNAL_WRITE_WAIT, () => {
    pendingNativeInitWrite = call;
    void call.then(
      () => {
        if (pendingNativeInitWrite === call) pendingNativeInitWrite = null;
      },
      () => {
        if (pendingNativeInitWrite === call) pendingNativeInitWrite = null;
      },
    );
    console.warn(
      `[FanControl] ${methodName} initialization timed out; output unconfirmed.`,
    );
    return new Error(`${methodName} initialization timed out`);
  });
}

function initFanControl(runId: number) {
  return enqueueFanWrite(async () => {
    requiresBiosRestore = true;
    for (const [methodId, methodName, data] of [
      ["0x58", "SetSuperQuiet", 0],
      ["0x71", "SetAutoFanStatus", 0],
      ["0x67", "SetStepFanStatus", 0],
      ["0x6a", "SetFixedFanStatus", 1],
    ] as const) {
      if (isFanControlShuttingDown || runId !== fanControlRunId) return;
      await callSetForInit(methodId, methodName, data);
    }
  });
}

// Highest percentage anywhere in both tables — the fail-hot target when the
// thermal state is unknown. Speeds are not guaranteed to be monotonic (the
// last row is not necessarily the maximum), so every entry is considered.
function highestFanTarget() {
  let max = 0;
  for (const entry of state.cpuFanTable) {
    max = Math.max(max, entry[1]);
  }
  for (const entry of state.gpuFanTable) {
    max = Math.max(max, entry[1]);
  }
  return max;
}

function publishSensorFailure(
  lastAverages: { avgCPUTemp: number; avgGPUTemp: number },
  target: number,
) {
  publishActivity({
    appliedSpeed: appliedFanPercentage,
    avgCPUTemp: lastAverages.avgCPUTemp,
    avgGPUTemp: lastAverages.avgGPUTemp,
    target,
    sensorFailure: true,
  });
}

async function collectAverageTemps(runId: number): Promise<TempCollection> {
  const isFixedMode = state.doFixedSpeed;
  const samplesPerCycle = isFixedMode
    ? FIXED_MODE_SAMPLES_PER_CYCLE
    : Math.round((CYCLE_DURATION - TEMP_POLL_INTERVAL) / TEMP_POLL_INTERVAL);
  const sampleInterval = isFixedMode ? CYCLE_DURATION : TEMP_POLL_INTERVAL;

  // Accumulate readings directly instead of allocating temperature arrays.
  let cpuSum = 0;
  let gpuSum = 0;
  let completedSamples = 0;
  let critical = false;
  let peakCPUTemp = 0;
  let peakGPUTemp = 0;

  for (let sample = 0; sample < samplesPerCycle; sample++) {
    const cpuTemp = await readSensor(runId, "0xe1", "getCpuTemp");
    if (cpuTemp === "stale") return { status: "stale" };
    if (cpuTemp === "failed") return { status: "failed", critical };
    if (cpuTemp >= CRITICAL_TEMP_C) critical = true;

    const gpuTemp1 = await readSensor(runId, "0xe2", "getGpuTemp1");
    if (gpuTemp1 === "stale") return { status: "stale" };
    if (gpuTemp1 === "failed") return { status: "failed", critical };
    if (gpuTemp1 >= CRITICAL_TEMP_C) critical = true;

    const gpuTemp2 = await readSensor(runId, "0xe3", "getGpuTemp2");
    if (gpuTemp2 === "stale") return { status: "stale" };
    if (gpuTemp2 === "failed") return { status: "failed", critical };
    const gpuTemp = Math.max(gpuTemp1, gpuTemp2);
    if (gpuTemp >= CRITICAL_TEMP_C) critical = true;

    cpuSum += cpuTemp;
    gpuSum += gpuTemp;
    completedSamples++;
    peakCPUTemp = Math.max(peakCPUTemp, cpuTemp);
    peakGPUTemp = Math.max(peakGPUTemp, gpuTemp);

    if (critical) {
      // React as soon as any valid sample reaches CRITICAL_TEMP_C rather than
      // averaging a spike down with cooler samples or waiting on remaining polls.
      return {
        status: "collected",
        avgCPUTemp: Math.max(cpuSum / completedSamples, peakCPUTemp),
        avgGPUTemp: Math.max(gpuSum / completedSamples, peakGPUTemp),
        critical: true,
      };
    }

    if (sample < samplesPerCycle - 1) {
      await Bun.sleep(sampleInterval);
    }
  }

  return {
    status: "collected",
    avgCPUTemp: cpuSum / samplesPerCycle,
    avgGPUTemp: gpuSum / samplesPerCycle,
    critical: false,
  };
}

export async function fanControl() {
  if (isFanControlShuttingDown) {
    return;
  }

  cleanupFanControlIntervals();
  const runId = ++fanControlRunId;
  criticalThermalLatch = false;
  sensorsFailing = false;
  pendingInternalWrite = null;

  await initFanControl(runId);
  if (isFanControlShuttingDown || runId !== fanControlRunId) return;
  // Before the first valid thermal sample, use the same fail-hot policy as a
  // failed collection. Never replace BIOS control with a minimum blind speed
  // or a blind 0% fan stop before temperatures are confirmed.
  let needsFirstAutomaticTarget = !state.doFixedSpeed;
  let appliedPercentage =
    state.doFixedSpeed && state.fixedPercentage > 0
      ? state.fixedPercentage
      : Math.max(highestFanTarget(), MIN_EMERGENCY_FAN_PERCENT);
  await writeInternalFanPercentage(appliedPercentage);
  if (isFanControlShuttingDown || runId !== fanControlRunId) return;

  // On Linux, it happened once that restarting the fan control
  // was necessary. But it's so rare it can't be tested what
  // might cause it.
  // So - enforcing every ~5 minutes that our fixed fan settings
  // are used should prevent that.
  let reinitInFlight = false;
  let pendingReinit: Promise<void> | null = null;
  reinitInterval = setInterval(
    () => {
      if (
        isFanControlShuttingDown ||
        runId !== fanControlRunId ||
        reinitInFlight ||
        pendingReinit !== null ||
        pendingNativeInitWrite !== null
      ) {
        return;
      }

      reinitInFlight = true;
      const init = initFanControl(runId);
      pendingReinit = init;
      let consumerDone = false;
      const timer = setTimeout(() => {
        if (consumerDone) return;
        consumerDone = true;
        reinitInFlight = false;
        console.warn(
          "[FanControl] Fan control reinitialization timed out; output unconfirmed.",
        );
      }, INTERNAL_WRITE_WAIT);
      void init.then(
        () => {
          clearTimeout(timer);
          if (pendingReinit === init) pendingReinit = null;
          consumerDone = true;
          reinitInFlight = false;
          if (!isFanControlShuttingDown && runId === fanControlRunId) {
            // Firmware may have silently reverted to BIOS control before
            // reinitialization; clear the cached duty so the next cycle
            // re-applies the active target.
            appliedFanPercentage = null;
          }
        },
        (error: unknown) => {
          clearTimeout(timer);
          if (pendingReinit === init) pendingReinit = null;
          consumerDone = true;
          reinitInFlight = false;
          console.warn(
            "[FanControl] Failed to reinitialize fan control:",
            error,
          );
        },
      );
    },
    1000 * 60 * 5,
  );

  // Find highest entry that isn't larger than provided temp,
  // assuming that fan table entries in profiles are ascending.
  function findHighestMatch(
    temperature: number,
    table: FanTable,
  ): [number, number] {
    let highestMatch: [number, number] = table[0] ?? [0, 0];

    for (const entry of table) {
      if (entry[0] <= temperature) {
        highestMatch = entry;
      } else {
        break;
      }
    }

    return highestMatch;
  }

  function getGradientTarget(
    lastAppliedPercentage: number,
    targetPercentage: number,
  ) {
    let gradientTarget = targetPercentage;

    if (targetPercentage > lastAppliedPercentage) {
      gradientTarget =
        lastAppliedPercentage +
        Math.round((targetPercentage - lastAppliedPercentage) / 2);
    } else if (targetPercentage < lastAppliedPercentage) {
      gradientTarget =
        lastAppliedPercentage -
        Math.round((lastAppliedPercentage - targetPercentage) / 2);
    }

    return Math.abs(targetPercentage - gradientTarget) < 5
      ? targetPercentage
      : gradientTarget;
  }

  let currRampDownCycle = 1;
  let currRampUpCycle = 1;
  let previousManualWriteVersion = manualWriteVersion;
  let prevCPUFanTable = state.cpuFanTable;
  let prevGPUFanTable = state.gpuFanTable;
  // Last successfully collected averages of this run — published instead of
  // fabricated sentinel values when a later collection fails.
  let lastAverages: { avgCPUTemp: number; avgGPUTemp: number } | null = null;
  autoFanInterval = setInterval(async () => {
    // Shutdown and restart transitions are serviced even while a collection
    // cycle is in flight — a stalled read must not hide them behind the
    // cycle guard. Fixed mode is a served mode (see below), not a teardown.
    if (isFanControlShuttingDown || runId !== fanControlRunId) {
      return;
    }

    // Skip this tick while any collection cycle is still in flight,
    // including one from a previous run — collections must never overlap.
    // A leftover cycle aborts at its next sensor read. A timed-out native
    // operation still owns the channel: readSensor refuses to issue new
    // reads behind it and reports failure instead, so the loop keeps
    // failing hot instead of wedging forever.
    if (isCycleInFlight) {
      return;
    }
    if (pendingManualWrites > 0 && !criticalThermalLatch && !sensorsFailing)
      return;
    const cycleWriteVersion = manualWriteVersion;

    isCycleInFlight = true;
    let cycleSensorFailure = false;
    let cycleTarget = state.doFixedSpeed
      ? state.fixedPercentage
      : Math.max(highestFanTarget(), MIN_EMERGENCY_FAN_PERCENT);
    try {
      // Collect average temperature from the sampling window.
      // In fixed mode we intentionally use a single sample per cycle to keep
      // telemetry available without paying the full auto-control polling cost.
      const collection = await collectAverageTemps(runId);
      if (
        collection.status === "stale" ||
        isFanControlShuttingDown ||
        runId !== fanControlRunId
      ) {
        return;
      }

      const criticalDetected = collection.critical;
      if (cycleWriteVersion !== previousManualWriteVersion) {
        // A fixed-mode command can complete and return to Auto between
        // samples. Retire cooling history even if no cycle saw that mode;
        // the confirmed output below is the new ramp baseline. Failed or
        // partial manual writes also invalidate the previous history, while
        // the unconfirmed-output path still recovers the current target.
        previousManualWriteVersion = cycleWriteVersion;
        currRampDownCycle = 1;
        currRampUpCycle = 1;
        needsFirstAutomaticTarget = false;
      }

      if (collection.status === "failed") {
        cycleSensorFailure = true;
        sensorsFailing = true;
        if (collection.critical || criticalThermalLatch) {
          criticalThermalLatch = true;
          cycleTarget = EMERGENCY_FAN_PERCENT;
          if (appliedFanPercentage !== EMERGENCY_FAN_PERCENT) {
            if (await writeInternalFanPercentage(EMERGENCY_FAN_PERCENT)) {
              appliedPercentage = EMERGENCY_FAN_PERCENT;
            }
          }
          currRampDownCycle = 1;
          currRampUpCycle = 1;
          if (lastAverages) {
            publishSensorFailure(lastAverages, EMERGENCY_FAN_PERCENT);
          }
          return;
        }
        if (state.doFixedSpeed) {
          needsFirstAutomaticTarget = false;
          currRampDownCycle = 1;
          currRampUpCycle = 1;
          prevCPUFanTable = state.cpuFanTable;
          prevGPUFanTable = state.gpuFanTable;
          // A failed/partial write can leave the physical fans inconsistent
          // with the saved fixed target. Recover it even while sensors fail.
          // The one exception is fans fully stopped: 0% with unknown
          // temperatures is a thermal risk, so fail hot instead of holding
          // the stop.
          const fixedTarget =
            state.fixedPercentage === 0
              ? Math.max(highestFanTarget(), MIN_EMERGENCY_FAN_PERCENT)
              : state.fixedPercentage;
          cycleTarget = fixedTarget;
          if (appliedFanPercentage !== fixedTarget) {
            if (await writeInternalFanPercentage(fixedTarget)) {
              appliedPercentage = fixedTarget;
            }
          }
          // The user-pinned target stands; telemetry retains the last known
          // measurements instead of inventing new temperatures.
          if (lastAverages) {
            publishSensorFailure(lastAverages, fixedTarget);
          }
          return;
        }

        // A failed read means the thermal state is unknown — fail hot with
        // the highest shared target (floored at MIN_EMERGENCY_FAN_PERCENT)
        // instead of diluting the failure into the cycle average. Write once:
        // like the fixed-mode and critical-temperature branches, a repeated
        // write of the same target every cycle would spam firmware while
        // sensors are down.
        const target = Math.max(highestFanTarget(), MIN_EMERGENCY_FAN_PERCENT);
        cycleTarget = target;
        if (appliedFanPercentage !== target) {
          if (await writeInternalFanPercentage(target)) {
            appliedPercentage = target;
          }
        }
        currRampDownCycle = 1;
        currRampUpCycle = 1;
        // Temps are telemetry, not control input: report the last real
        // measurements (or nothing at all) instead of a sentinel that
        // clients would display as a measured temperature. The
        // sensorFailure flag lets 1.1 clients render an explicit sensor
        // error state instead of trusting the last-known numbers.
        if (lastAverages) {
          publishSensorFailure(lastAverages, target);
        }
        return;
      }

      if (
        !criticalDetected &&
        (pendingManualWrites > 0 || cycleWriteVersion !== manualWriteVersion)
      ) {
        return;
      }

      const { avgCPUTemp, avgGPUTemp } = collection;
      lastAverages = { avgCPUTemp, avgGPUTemp };
      sensorsFailing = false;
      const peakTemp = Math.max(avgCPUTemp, avgGPUTemp);

      // At or above the critical temperature the hardware is in thermal
      // danger. Command full speed immediately, whatever mode or curve is
      // active — a fixed 0% or a slow ramp must not hold the fans back
      // while the machine is hot. Hold the latch until temperatures drop
      // below CRITICAL_TEMP_RELEASE_C to avoid rapid 0%/100% chatter.
      if (
        collection.critical ||
        peakTemp >= CRITICAL_TEMP_C ||
        (criticalThermalLatch && peakTemp >= CRITICAL_TEMP_RELEASE_C)
      ) {
        criticalThermalLatch = true;
        cycleTarget = EMERGENCY_FAN_PERCENT;
        if (appliedFanPercentage !== EMERGENCY_FAN_PERCENT) {
          if (await writeInternalFanPercentage(EMERGENCY_FAN_PERCENT)) {
            appliedPercentage = EMERGENCY_FAN_PERCENT;
          }
        }
        currRampDownCycle = 1;
        currRampUpCycle = 1;
        publishActivity({
          appliedSpeed: appliedFanPercentage,
          avgCPUTemp,
          avgGPUTemp,
          target: EMERGENCY_FAN_PERCENT,
          sensorFailure: false,
        });
        return;
      }

      criticalThermalLatch = false;

      if (state.doFixedSpeed) {
        needsFirstAutomaticTarget = false;
        if (appliedFanPercentage !== state.fixedPercentage) {
          if (
            await writeInternalFanPercentage(
              state.fixedPercentage,
              cycleWriteVersion,
            )
          ) {
            appliedPercentage = state.fixedPercentage;
          }
        }

        currRampDownCycle = 1;
        currRampUpCycle = 1;
        prevCPUFanTable = state.cpuFanTable;
        prevGPUFanTable = state.gpuFanTable;

        publishActivity({
          appliedSpeed: appliedFanPercentage,
          avgCPUTemp,
          avgGPUTemp,
          target: state.fixedPercentage,
          sensorFailure: false,
        });
        return;
      }

      const highestMatchCPU = findHighestMatch(avgCPUTemp, state.cpuFanTable);
      const highestMatchGPU = findHighestMatch(avgGPUTemp, state.gpuFanTable);

      // Target speed is whichever one of the two is higher because
      // of the mostly shared heat pipes.
      const target = Math.max(highestMatchCPU[1], highestMatchGPU[1]);
      cycleTarget = target;
      let gradientTarget;

      // A direct fixed-mode request may have changed the confirmed speed
      // between cycles. Start curve ramping from that actual applied speed.
      appliedPercentage = appliedFanPercentage ?? appliedPercentage;
      if (
        needsFirstAutomaticTarget ||
        prevCPUFanTable !== state.cpuFanTable ||
        prevGPUFanTable !== state.gpuFanTable ||
        appliedFanPercentage === null
      ) {
        // Apply the new curve at the current temperature. Resetting to its
        // first row can abruptly slow fans while the machine is hot.
        if (await writeInternalFanPercentage(target, cycleWriteVersion)) {
          needsFirstAutomaticTarget = false;
          appliedPercentage = target;
        }
        prevCPUFanTable = state.cpuFanTable;
        prevGPUFanTable = state.gpuFanTable;
        currRampDownCycle = 1;
        currRampUpCycle = 1;
      } else if (appliedPercentage < target) {
        currRampDownCycle = 1;
        if (currRampUpCycle === WAIT_RAMP_UP_CYCLES) {
          gradientTarget = getGradientTarget(appliedPercentage, target);
          if (
            await writeInternalFanPercentage(gradientTarget, cycleWriteVersion)
          ) {
            appliedPercentage = gradientTarget;
          }

          currRampDownCycle = 1;
          currRampUpCycle = 1;
        } else {
          currRampUpCycle++;
        }
      } else if (target < appliedPercentage) {
        currRampUpCycle = 1;
        // Make fan behavior less erratic by waiting a few cycles until we
        // ramp down.
        if (currRampDownCycle === WAIT_RAMP_DOWN_CYCLES) {
          gradientTarget = getGradientTarget(appliedPercentage, target);
          if (
            await writeInternalFanPercentage(gradientTarget, cycleWriteVersion)
          ) {
            appliedPercentage = gradientTarget;
          }

          currRampDownCycle = 1;
          currRampUpCycle = 1;
        } else {
          currRampDownCycle++;
        }
      } else {
        // Need to reset if e.g. ramp down phase is
        // interrupted by CPU getting hot again or getting cold again.
        currRampDownCycle = 1;
        currRampUpCycle = 1;
      }

      publishActivity({
        appliedSpeed: appliedFanPercentage,
        avgCPUTemp,
        avgGPUTemp,
        target,
        sensorFailure: false,
      });
    } catch (error) {
      console.warn("[FanControl] Failed to apply fan target:", error);
      if (lastAverages) {
        publishActivity({
          appliedSpeed: null,
          ...lastAverages,
          target: cycleTarget,
          sensorFailure: cycleSensorFailure,
        });
      }
    } finally {
      isCycleInFlight = false;
    }
  }, CYCLE_DURATION);
}
