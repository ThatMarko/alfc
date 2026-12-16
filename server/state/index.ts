import { readFileSync } from "node:fs";
import { constants as fsConstants } from "node:fs";
import { open, rename, stat, unlink } from "node:fs/promises";
import stringifyCompact from "json-stringify-pretty-compact";
import path from "node:path";
import { isCompiledBinary, isDev } from "../utils/consts";
import { isFanTable, PROTOCOL_VERSION } from "../../common/protocol";
import type { State } from "../../common/types";
import {
  parsePowerLimits,
  validateFixedPercentage,
} from "../../common/validation";

type PersistedState = Pick<
  State,
  | "cpuFanTable"
  | "gpuFanTable"
  | "gpuBoost"
  | "pl1"
  | "pl2"
  | "doFixedSpeed"
  | "fixedPercentage"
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

type PersistedField = {
  name: string;
  apply: (object: Record<string, unknown>, target: PersistedState) => boolean;
};

const PERSISTED_FIELDS: readonly PersistedField[] = [
  {
    name: "cpuFanTable",
    apply(object, target) {
      if (!isFanTable(object.cpuFanTable)) return false;
      target.cpuFanTable = object.cpuFanTable;
      return true;
    },
  },
  {
    name: "gpuFanTable",
    apply(object, target) {
      if (!isFanTable(object.gpuFanTable)) return false;
      target.gpuFanTable = object.gpuFanTable;
      return true;
    },
  },
  {
    name: "gpuBoost",
    apply(object, target) {
      if (typeof object.gpuBoost !== "boolean") return false;
      target.gpuBoost = object.gpuBoost;
      return true;
    },
  },
  {
    name: "pl1/pl2",
    apply(object, target) {
      const limits = parsePowerLimits(object.pl1, object.pl2);
      if (typeof limits === "string") return false;
      target.pl1 = limits.pl1;
      target.pl2 = limits.pl2;
      return true;
    },
  },
  {
    name: "doFixedSpeed",
    apply(object, target) {
      if (typeof object.doFixedSpeed !== "boolean") return false;
      target.doFixedSpeed = object.doFixedSpeed;
      return true;
    },
  },
  {
    name: "fixedPercentage",
    apply(object, target) {
      if (validateFixedPercentage(object.fixedPercentage) !== null)
        return false;
      target.fixedPercentage = object.fixedPercentage as number;
      return true;
    },
  },
];

function loadPersistedState(): PersistedState {
  try {
    const parsed: unknown = JSON.parse(
      readFileSync(CONFIG_FILE, { encoding: "utf8" }),
    );

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const object = parsed as Record<string, unknown>;
      const loaded = structuredClone(DEFAULT_PERSISTED_STATE);
      const invalidFields = PERSISTED_FIELDS.filter(
        (field) => !field.apply(object, loaded),
      ).map((field) => field.name);

      // Preserve independently valid settings when a single field is invalid
      // (for example when upgrading a legacy config whose curve or power
      // limits no longer meet tightened safety bounds).
      if (invalidFields.length === PERSISTED_FIELDS.length) {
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
      return loaded;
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
  protocolVersion: PROTOCOL_VERSION,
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

  const persistable: PersistedState = {
    cpuFanTable: state.cpuFanTable,
    gpuFanTable: state.gpuFanTable,
    gpuBoost: state.gpuBoost,
    pl1: state.pl1,
    pl2: state.pl2,
    doFixedSpeed: state.doFixedSpeed,
    fixedPercentage: state.fixedPercentage,
  };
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
