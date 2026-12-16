import { MAX_EMERGENCY_FAN_TEMP } from "../../../common/validation";

// A valid curve may use adjacent IEEE-754 temperatures. Inserting a midpoint
// must never round back to an existing row and create a duplicate temperature.
export function fanTableInsertionTemperature(
  table: readonly (readonly [string, string, ...unknown[]])[],
  row: number,
): number | null {
  const raw = table[row]?.[0];
  if (raw === undefined || raw.trim() === "") return null;
  const current = Number(raw);
  if (
    !Number.isFinite(current) ||
    current <= 0 ||
    current > MAX_EMERGENCY_FAN_TEMP
  )
    return null;
  if (row === 0) {
    const half = current / 2;
    const compact = Number(half.toPrecision(15));
    return compact > 0 && compact < current ? compact : half;
  }
  const previousRaw = table[row - 1]?.[0];
  if (previousRaw === undefined || previousRaw.trim() === "") return null;
  const previous = Number(previousRaw);
  if (!Number.isFinite(previous) || previous < 0 || previous >= current)
    return null;
  const midpoint = previous + (current - previous) / 2;
  if (!(midpoint > previous && midpoint < current)) return null;
  // Prefer a compact decimal when it still stays strictly between the rows;
  // otherwise keep the exact representable midpoint.
  const compact = Number(midpoint.toPrecision(15));
  return compact > previous && compact < current ? compact : midpoint;
}

function clampSpeed(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function roundCompact(value: number, min: number, max: number): number {
  const nearestInt = Math.round(value);
  if (nearestInt >= min && nearestInt <= max) return nearestInt;
  const oneDecimal = Math.round(value * 10) / 10;
  if (oneDecimal >= min && oneDecimal <= max) return oneDecimal;
  const twoDecimals = Math.round(value * 100) / 100;
  if (twoDecimals >= min && twoDecimals <= max) return twoDecimals;
  return value;
}

export function fanTableInsertionSpeed(
  table: readonly (readonly [string, string, ...unknown[]])[],
  row: number,
): number {
  const currentRaw = table[row]?.[1]?.trim() ?? "";
  const current = currentRaw === "" ? Number.NaN : Number(currentRaw);
  const clampedCurrent = Number.isFinite(current) ? clampSpeed(current) : 0;
  // Inserting before the first row must not produce a speed higher than the
  // existing first row, which would make the draft decrease as temperature rises.
  if (row === 0) return roundCompact(clampedCurrent, 0, clampedCurrent);
  const previousRaw = table[row - 1]?.[1]?.trim() ?? "";
  const previous = previousRaw === "" ? Number.NaN : Number(previousRaw);
  if (!Number.isFinite(previous))
    return roundCompact(clampedCurrent, 0, clampedCurrent);
  const clampedPrevious = clampSpeed(previous);
  const low = Math.min(clampedPrevious, clampedCurrent);
  const high = Math.max(clampedPrevious, clampedCurrent);
  return roundCompact((low + high) / 2, low, high);
}

let fallbackFanRowId = 0;

export function createFanRowId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  fallbackFanRowId += 1;
  return `fan-row-${fallbackFanRowId}`;
}
