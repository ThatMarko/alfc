import {
  MAX_EMERGENCY_FAN_TEMP,
  MAX_FAN_TABLE_ENTRIES,
  MIN_EMERGENCY_FAN_SPEED,
} from "../../../common/validation";
import { toast, type ToastContent } from "react-toastify/unstyled";
import { theme } from "./consts";

function deterministicToastId(
  prefix: string,
  content: ToastContent,
): string | undefined {
  return typeof content === "string" ? `${prefix}:${content}` : undefined;
}

export function successToast(content: ToastContent) {
  toast.success(content, {
    theme: "colored",
    autoClose: 5000,
    position: "bottom-right",
    style: {
      background: theme.primary,
      color: "#202027",
    },
  });
}

export function errorToast(content: ToastContent, toastId?: string) {
  toast.error(content, {
    toastId: toastId ?? deterministicToastId("error", content),
    theme: "colored",
    position: "bottom-right",
    autoClose: false,
  });
}

// Validation errors are explained by the input they came from,
// so they should disappear on their own instead of stacking up.
export function validationToast(content: ToastContent, toastId?: string) {
  toast.error(content, {
    toastId: toastId ?? deterministicToastId("validation", content),
    theme: "colored",
    position: "bottom-right",
    autoClose: 5000,
  });
}

const DECIMAL_PATTERN = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

function parseDecimal(value: string): number {
  const trimmed = value.trim();
  return DECIMAL_PATTERN.test(trimmed) ? Number(trimmed) : Number.NaN;
}

export function parseIntegerInRange(
  value: string,
  minimum: number,
  maximum: number,
): number | null {
  const trimmed = value.trim();
  if (trimmed === "") {
    return null;
  }

  // Accept the decimal forms a number input can produce ("1e2", "+50",
  // "50.0") when they evaluate to an integer, but reject hex, binary and
  // octal ("0x10", "0b101", "0o17") that Number() would silently convert.
  if (!DECIMAL_PATTERN.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    return null;
  }

  return parsed;
}

export type FanTableRowErrorField = "temperature" | "speed" | "both";
export type FanTableRowValidationError = {
  row: number;
  field: FanTableRowErrorField;
  reason: string;
};

export function getFanTableValidation(
  table: readonly (readonly [temperature: string, speed: string])[],
): {
  rowErrors: Map<number, FanTableRowValidationError>;
  firstError: FanTableRowValidationError | null;
} {
  const rowErrors = new Map<number, FanTableRowValidationError>();
  let firstError: FanTableRowValidationError | null = null;

  const record = (error: FanTableRowValidationError) => {
    if (!firstError) firstError = error;
    if (!rowErrors.has(error.row)) rowErrors.set(error.row, error);
  };

  if (table.length === 0) {
    record({
      row: 0,
      field: "temperature",
      reason: "table must contain at least one row",
    });
    return { rowErrors, firstError };
  }

  let previousTemperature = Number.NEGATIVE_INFINITY;
  let previousSpeed = Number.NEGATIVE_INFINITY;
  let lastValidTemperature: number | null = null;
  let lastValidSpeed: number | null = null;

  for (let row = 0; row < table.length; row++) {
    const entry = table[row];
    if (!entry) {
      record({ row, field: "both", reason: "row is missing" });
      continue;
    }

    const [temperatureRaw, speedRaw] = entry;
    const trimmedTemperature = temperatureRaw.trim();
    const trimmedSpeed = speedRaw.trim();

    let tempValid = false;
    let temperature = Number.NaN;
    if (trimmedTemperature === "") {
      record({ row, field: "temperature", reason: "temperature is missing" });
    } else {
      temperature = parseDecimal(trimmedTemperature);
      if (!Number.isFinite(temperature)) {
        record({
          row,
          field: "temperature",
          reason: "temperature must be a finite number",
        });
      } else if (temperature < 0 || temperature > MAX_EMERGENCY_FAN_TEMP) {
        record({
          row,
          field: "temperature",
          reason: `temperature must be between 0 and ${MAX_EMERGENCY_FAN_TEMP}`,
        });
      } else if (temperature <= previousTemperature) {
        record({
          row,
          field: "temperature",
          reason: "temperature must be higher than the previous row",
        });
      } else {
        tempValid = true;
        previousTemperature = temperature;
      }
    }

    let speedValid = false;
    const speed = trimmedSpeed === "" ? Number.NaN : parseDecimal(trimmedSpeed);
    if (!Number.isFinite(speed) || speed < 0 || speed > 100) {
      record({
        row,
        field: "speed",
        reason: "fan speed must be a finite number from 0 to 100",
      });
    } else if (speed < previousSpeed) {
      record({
        row,
        field: "speed",
        reason: "fan speed must not decrease as temperature rises",
      });
    } else {
      speedValid = true;
      previousSpeed = speed;
    }

    if (row === table.length - 1) {
      lastValidTemperature = tempValid ? temperature : null;
      lastValidSpeed = speedValid ? speed : null;
    }
  }

  if (table.length > MAX_FAN_TABLE_ENTRIES) {
    record({
      row: MAX_FAN_TABLE_ENTRIES,
      field: "both",
      reason: `table must contain at most ${MAX_FAN_TABLE_ENTRIES} rows`,
    });
  }

  if (
    lastValidTemperature !== null &&
    lastValidSpeed !== null &&
    lastValidSpeed < MIN_EMERGENCY_FAN_SPEED
  ) {
    record({
      row: table.length - 1,
      field: "speed",
      reason: `the last entry must reach at least ${MIN_EMERGENCY_FAN_SPEED}% fan speed by ${MAX_EMERGENCY_FAN_TEMP}°C`,
    });
  }

  return { rowErrors, firstError };
}

export function getFanTableRowError(
  table: [temperature: string, speed: string][],
): { row: number; reason: string } | null {
  const { firstError } = getFanTableValidation(table);
  return firstError ? { row: firstError.row, reason: firstError.reason } : null;
}

let requestSerial = 0;

// The protocol has no server-generated correlation key, so each request
// mints a unique id that the server echoes back in its response.
export function nextRequestId(prefix: string): string {
  requestSerial += 1;
  return `${prefix}-${requestSerial}`;
}
