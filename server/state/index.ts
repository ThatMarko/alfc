import { readFileSync } from "node:fs";
import { constants as fsConstants } from "node:fs";
import { open, rename, stat, unlink } from "node:fs/promises";
import stringifyCompact from "json-stringify-pretty-compact";
import path from "node:path";
import { isCompiledBinary, isDev } from "../utils/consts";
import type { State } from "../../common/types";
import {
  validateFanTable,
  validateFixedPercentage,
  validatePowerLimits,
} from "../../common/validation";

type PersistedState = Omit<
  State,
  | "protocolVersion"
  | "isCpuTuningAvailable"
  | "isGpuBoostAvailable"
  | "isFanControlAvailable"
  | "restartRequired"
>;

export function resolveConfigPath(
  configuredPath: string | undefined = process.env.ALFC_CONFIG_PATH,
): string {
  const configured = configuredPath?.trim();
  if (configured && configured.length > 0) {
    if (configured.includes("\0")) {
      throw new Error("ALFC_CONFIG_PATH must not contain null bytes");
    }
    return path.resolve(configured);
  }
  return isCompiledBinary
    ? path.join(path.dirname(process.execPath), "alfc.config.json")
    : path.join(import.meta.dirname, "../../alfc.config.json");
}

const CONFIG_FILE = resolveConfigPath();

const TMP_CONFIG_FILE = `${CONFIG_FILE}.tmp`;

const DEFAULT_PERSISTED_STATE: PersistedState = {
  cpuFanTable: [
    [40, 15],
    [83, 50],
    [88, 100],
  ],
  gpuFanTable: [
    [40, 15],
    [78, 50],
    [83, 100],
  ],
  gpuBoost: true,
  pl1: 37,
  pl2: 106,
  doFixedSpeed: false,
  fixedPercentage: 50,
};

function isPersistedFanTable(
  value: unknown,
): value is PersistedState["cpuFanTable"] {
  return validateFanTable(value) === null;
}

function loadPersistedState(): PersistedState {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(CONFIG_FILE, { encoding: "utf8" }),
    );

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const object = parsed as Record<string, unknown>;
      const defaults = structuredClone(DEFAULT_PERSISTED_STATE);
      const invalidFields: string[] = [];

      let cpuFanTable = defaults.cpuFanTable;
      if (isPersistedFanTable(object.cpuFanTable)) {
        cpuFanTable = object.cpuFanTable;
      } else {
        invalidFields.push("cpuFanTable");
      }

      let gpuFanTable = defaults.gpuFanTable;
      if (isPersistedFanTable(object.gpuFanTable)) {
        gpuFanTable = object.gpuFanTable;
      } else {
        invalidFields.push("gpuFanTable");
      }

      let gpuBoost = defaults.gpuBoost;
      if (typeof object.gpuBoost === "boolean") {
        gpuBoost = object.gpuBoost;
      } else {
        invalidFields.push("gpuBoost");
      }

      let pl1 = defaults.pl1;
      let pl2 = defaults.pl2;
      if (validatePowerLimits(object.pl1, object.pl2) === null) {
        pl1 = object.pl1 as number;
        pl2 = object.pl2 as number;
      } else {
        invalidFields.push("pl1/pl2");
      }

      let doFixedSpeed = defaults.doFixedSpeed;
      if (typeof object.doFixedSpeed === "boolean") {
        doFixedSpeed = object.doFixedSpeed;
      } else {
        invalidFields.push("doFixedSpeed");
      }

      let fixedPercentage = defaults.fixedPercentage;
      if (validateFixedPercentage(object.fixedPercentage) === null) {
        fixedPercentage = object.fixedPercentage as number;
      } else {
        invalidFields.push("fixedPercentage");
      }

      // Preserve independently valid settings when a single field is invalid
      // (for example when upgrading a legacy config whose curve or power
      // limits no longer meet tightened safety bounds).
      if (invalidFields.length === 6) {
        console.warn(
          "[State] Corrupt or invalid config detected, using defaults.",
        );
      } else if (invalidFields.length > 0) {
        console.warn(
          `[State] Invalid config field(s) (${invalidFields.join(", ")}) reset to defaults; preserved remaining valid settings.`,
        );
      }

      // Capabilities describe this running machine, never a saved config.
      // Whitelist settings so old or hand-edited files cannot inject them.
      return {
        cpuFanTable,
        gpuFanTable,
        gpuBoost,
        pl1,
        pl2,
        doFixedSpeed,
        fixedPercentage,
      };
    }

    console.warn("[State] Corrupt or invalid config detected, using defaults.");
  } catch (error) {
    console.warn("[State] Failed to load config, using defaults: " + error);
  }

  // Never hand out the shared defaults object: callers mutate the loaded
  // state in place, and a mutation must not rewrite the fallback for the
  // next load.
  return structuredClone(DEFAULT_PERSISTED_STATE);
}

const persistedState: PersistedState = loadPersistedState();

export const state: State = {
  ...persistedState,
  protocolVersion: "1.1",
};

let persistQueue: Promise<void> = Promise.resolve();

const WIN32_RENAME_RETRY_DELAYS_MS = [25, 50, 100] as const;

function isMissingFile(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function isBusyError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "EBUSY"
  );
}

async function renameWithWindowsRetry(from: string, to: string) {
  let attempt = 0;
  for (;;) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const delay =
        process.platform === "win32" && isBusyError(error)
          ? WIN32_RENAME_RETRY_DELAYS_MS[attempt]
          : undefined;
      if (delay === undefined) throw error;
      attempt++;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function persistState() {
  if (isDev) {
    return Promise.resolve();
  }

  const {
    protocolVersion: _protocolVersion,
    isCpuTuningAvailable: _isCpuTuningAvailable,
    isGpuBoostAvailable: _isGpuBoostAvailable,
    isFanControlAvailable: _isFanControlAvailable,
    restartRequired: _restartRequired,
    ...persistable
  } = state;
  const serialized = stringifyCompact(persistable);
  const writeSnapshot = async () => {
    let mode = 0o600;
    try {
      mode = (await stat(CONFIG_FILE)).mode & 0o777;
    } catch (error) {
      // Only a missing configuration may use the default. A transient access
      // failure must not silently replace a file with broader permissions.
      if (!isMissingFile(error)) throw error;
    }
    // Remove any leftover staging file, then create it exclusively: a
    // symlink or hard link planted at the staging path cannot redirect
    // the privileged write to an arbitrary file, and a failed save never
    // leaves a stale file for the next save to truncate through.
    try {
      await unlink(TMP_CONFIG_FILE);
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
    const file = await open(
      TMP_CONFIG_FILE,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_EXCL |
        (fsConstants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      // A previous failed save may have left a temp file with another mode.
      // Set it before writing so restricted settings are never staged as 0644
      // merely because the service's umask is 022. Windows supports only its
      // ordinary writable/read-only chmod semantics, not POSIX ACL management.
      await file.chmod(mode);
      await file.writeFile(serialized);
      await file.sync();
    } finally {
      await file.close();
    }
    await renameWithWindowsRetry(TMP_CONFIG_FILE, CONFIG_FILE);
  };

  const result = persistQueue.then(writeSnapshot);
  persistQueue = result.catch((error: unknown) => {
    console.error("[State] Error trying to persist config:", error);
  });
  return result;
}
