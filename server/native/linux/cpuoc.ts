const RAPL_DIRECTORIES = [
  "/sys/devices/virtual/powercap/intel-rapl/intel-rapl:0",
  "/sys/class/powercap/intel-rapl:0",
  "/sys/class/powercap/intel-rapl-mmio:0",
];

const KNOWN_CONSTRAINTS = new Set(["long_term", "short_term"]);
let limits: { pl1: string; pl2: string; enabled: string } | undefined;
let poisonedError: Error | undefined;

class RaplEnabledStateError extends Error {}

const isActionableFailure = (candidate: unknown) =>
  candidate instanceof RaplEnabledStateError;

export async function tuneInit() {
  if (poisonedError) throw poisonedError;
  if (limits) return;
  // A directory whose files exist but cannot be read, or whose power
  // limiting is disabled, must not abort discovery: later directories may
  // be healthy. Remember the most informative failure so a machine with
  // no usable zone still reports why, instead of a generic "unavailable".
  let lastUsableError: unknown;
  for (const directory of RAPL_DIRECTORIES) {
    const paths = [0, 1].map(
      (index) => `${directory}/constraint_${index}_power_limit_uw`,
    );
    if (
      !(await Promise.all(paths.map((name) => Bun.file(name).exists()))).every(
        Boolean,
      )
    )
      continue;

    try {
      // Constraint indices are driver details; names identify the long- and
      // short-term limits. Older drivers may omit the optional name files.
      const names = await Promise.all(
        [0, 1].map(async (index) => {
          const file = Bun.file(`${directory}/constraint_${index}_name`);
          return (await file.exists()) ? (await file.text()).trim() : "";
        }),
      );
      // Reject directories with unrecognized or duplicate nonempty constraint
      // names (for example ["long_term", "peak_power"]). Only unnamed slots
      // may be inferred from the other known constraint or legacy index order.
      if (
        names.some((name) => name !== "" && !KNOWN_CONSTRAINTS.has(name)) ||
        (names[0] !== "" && names[0] === names[1])
      ) {
        continue;
      }
      const longIndex = names.indexOf("long_term");
      const shortIndex = names.indexOf("short_term");
      // A directory may name only one constraint. Resolve the known one
      // and take the remaining index for the other instead of discarding
      // the whole directory.
      const pl1Index =
        longIndex >= 0 ? longIndex : shortIndex >= 0 ? 1 - shortIndex : 0;
      const pl2Index =
        shortIndex >= 0 ? shortIndex : longIndex >= 0 ? 1 - longIndex : 1;
      const pl1 = paths[pl1Index];
      const pl2 = paths[pl2Index];
      if (pl1 && pl2) {
        const enabled = `${directory}/enabled`;
        await requireEnabled(enabled);
        await Promise.all([readLimit(pl1), readLimit(pl2)]);
        limits = { pl1, pl2, enabled };
        return;
      }
    } catch (error) {
      // Prefer an actionable failure (a disabled zone, an invalid
      // enabled state) over a generic filesystem error from a later
      // directory, without letting a second error overwrite an earlier
      // actionable one.
      if (
        lastUsableError === undefined ||
        (!isActionableFailure(lastUsableError) && isActionableFailure(error))
      ) {
        lastUsableError = error;
      }
    }
  }
  if (lastUsableError !== undefined) throw lastUsableError;
  throw new Error(
    "Intel RAPL long-term and short-term package limits are unavailable",
  );
}

async function requireEnabled(path: string) {
  // Intel package zones expose enabled independently of their limit values.
  // Writing power_limit_uw does not enable PL1 enforcement in the driver.
  let raw: string;
  try {
    raw = await Bun.file(path).text();
  } catch (error) {
    throw new RaplEnabledStateError(
      `Invalid Intel RAPL enabled state at ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const value = raw.trim();
  if (value === "0") {
    throw new RaplEnabledStateError(
      "Intel RAPL package power limiting is disabled",
    );
  }
  if (value !== "1") {
    throw new RaplEnabledStateError(
      `Invalid Intel RAPL enabled state at ${path}`,
    );
  }
}

async function readLimit(path: string) {
  const value = (await Bun.file(path).text()).trim();
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`Invalid RAPL power limit at ${path}`);
  }
  return value;
}

export async function tune(pl1: number, pl2: number) {
  for (const value of [pl1, pl2]) {
    if (!Number.isInteger(value) || value < 0 || value > 200) {
      throw new RangeError(
        "CPU power limits must be integers between 0 and 200 watts",
      );
    }
  }
  await tuneInit();
  if (!limits) throw new Error("Intel RAPL is not initialized");
  const paths = [limits.pl1, limits.pl2];
  const previous = await Promise.all(paths.map(readLimit));
  await requireEnabled(limits.enabled);
  const requested = [String(pl1 * 1_000_000), String(pl2 * 1_000_000)];
  try {
    for (const [index, path] of paths.entries()) {
      await Bun.write(path, requested[index] ?? "");
    }
    const applied = await Promise.all(paths.map(readLimit));
    if (applied.some((value, index) => value !== requested[index])) {
      throw new Error(
        "The kernel did not apply the requested CPU power limits",
      );
    }
    await requireEnabled(limits.enabled);
  } catch (error) {
    const errors: unknown[] = [error];
    const rollbackWriteErrors: unknown[] = [];
    for (const [index, path] of paths.entries()) {
      try {
        await Bun.write(path, previous[index] ?? "");
      } catch (restoreError) {
        rollbackWriteErrors.push(restoreError);
      }
    }
    let rollbackVerified = false;
    try {
      const restored = await Promise.all(paths.map(readLimit));
      const valuesRestored = restored.every(
        (value, index) => value === previous[index],
      );
      if (!valuesRestored) {
        errors.push(
          new Error("The kernel did not restore the previous CPU power limits"),
        );
      }
      await requireEnabled(limits.enabled);
      rollbackVerified = valuesRestored;
    } catch (restoreError) {
      errors.push(restoreError);
    }
    const failure = Object.assign(
      new AggregateError(
        [...errors, ...rollbackWriteErrors],
        rollbackVerified
          ? "CPU tuning failed; previous power limits restored"
          : "CPU tuning failed and previous power limits could not be fully restored",
      ),
      { restartRequired: !rollbackVerified },
    );
    if (!rollbackVerified) poisonedError = failure;
    throw failure;
  }
}

export function cpuocCleanup() {}
