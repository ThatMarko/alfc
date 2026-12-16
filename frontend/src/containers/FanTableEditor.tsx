import {
  faFan,
  faMinusCircle,
  faPlusCircle,
  faThermometerHalf,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useRef,
  type RefObject,
} from "react";
import {
  MAX_EMERGENCY_FAN_TEMP,
  MAX_FAN_TABLE_ENTRIES,
} from "../../../common/validation";
import type { FanTableItems } from "./FanTable";
import {
  createFanRowId,
  fanTableInsertionSpeed,
  fanTableInsertionTemperature,
} from "../utils/fanTable";
import type {
  FanTableRowErrorField,
  FanTableRowValidationError,
} from "../utils/misc";

export type FanTableFocusHandle = {
  focusCell: (row: number, field: FanTableRowErrorField) => void;
};

type Props = {
  label: string;
  disabled?: boolean;
  focusRef?: RefObject<FanTableFocusHandle | null>;
  onChange: (nextCurvePoints: FanTableItems) => void;
  rowErrors?: ReadonlyMap<number, FanTableRowValidationError>;
  value: FanTableItems;
};

export function FanTableEditor({
  label,
  disabled = false,
  focusRef,
  onChange,
  rowErrors,
  value,
}: Props) {
  const temperatureInputsRef = useRef(new Map<string, HTMLInputElement>());
  const speedInputsRef = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusIdRef = useRef<string | null>(null);

  useEffect(() => {
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId) return;
    const input = temperatureInputsRef.current.get(pendingId);
    if (!input) return;
    pendingFocusIdRef.current = null;
    input.focus();
  }, [value]);

  useImperativeHandle(
    focusRef,
    () => ({
      focusCell(row, field) {
        const clampedRow = Math.min(Math.max(0, row), value.length - 1);
        const targetId = value[clampedRow]?.[2];
        if (!targetId) return;
        const targetInput =
          field === "speed"
            ? speedInputsRef.current.get(targetId)
            : temperatureInputsRef.current.get(targetId);
        targetInput?.focus();
      },
    }),
    [value],
  );

  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const inputs = value.map((tableItem, idx) => {
    const insertionTemperature = fanTableInsertionTemperature(value, idx);
    const rowError = rowErrors?.get(idx);
    const errorId = rowError ? `${slug}-row-${tableItem[2]}-error` : undefined;
    const tempInvalid =
      rowError !== undefined &&
      (rowError.field === "temperature" || rowError.field === "both");
    const speedInvalid =
      rowError !== undefined &&
      (rowError.field === "speed" || rowError.field === "both");

    return (
      <Fragment key={tableItem[2]}>
        <tr data-invalid={rowError ? "true" : undefined}>
          <td>
            <input
              ref={(input) => {
                if (input)
                  temperatureInputsRef.current.set(tableItem[2], input);
                else temperatureInputsRef.current.delete(tableItem[2]);
              }}
              className="curve-input"
              type="number"
              name="temperature"
              aria-label={`${label} temperature for row ${idx + 1}`}
              aria-invalid={tempInvalid || undefined}
              aria-describedby={tempInvalid ? errorId : undefined}
              disabled={disabled}
              min={0}
              max={MAX_EMERGENCY_FAN_TEMP}
              step="any"
              required
              size={4}
              onChange={(event) => {
                const nextValue = value.slice();
                nextValue[idx] = [
                  event.target.value,
                  tableItem[1],
                  tableItem[2],
                ];
                onChange(nextValue);
              }}
              value={tableItem[0]}
            />
          </td>
          <td>
            <input
              ref={(input) => {
                if (input) speedInputsRef.current.set(tableItem[2], input);
                else speedInputsRef.current.delete(tableItem[2]);
              }}
              className="curve-input"
              type="number"
              name="percentage"
              aria-label={`${label} fan speed for row ${idx + 1}`}
              aria-invalid={speedInvalid || undefined}
              aria-describedby={speedInvalid ? errorId : undefined}
              disabled={disabled}
              min={0}
              max={100}
              step="any"
              required
              size={4}
              onChange={(event) => {
                const nextValue = value.slice();
                nextValue[idx] = [
                  tableItem[0],
                  event.target.value,
                  tableItem[2],
                ];
                onChange(nextValue);
              }}
              value={tableItem[1]}
            />
          </td>
          <td>
            <button
              type="button"
              className="curve-icon-button"
              aria-label={`Add ${label} row before row ${idx + 1}`}
              disabled={
                disabled ||
                value.length >= MAX_FAN_TABLE_ENTRIES ||
                insertionTemperature === null
              }
              onClick={() => {
                const nextValue = value.slice();
                if (insertionTemperature === null) return;
                const percentage = fanTableInsertionSpeed(value, idx);
                const newRowId = createFanRowId();
                nextValue.splice(idx, 0, [
                  String(insertionTemperature),
                  String(percentage),
                  newRowId,
                ]);
                if (nextValue.length >= MAX_FAN_TABLE_ENTRIES) {
                  pendingFocusIdRef.current = newRowId;
                }
                onChange(nextValue);
              }}
            >
              <FontAwesomeIcon icon={faPlusCircle} aria-hidden="true" />
            </button>
          </td>
          <td>
            <button
              type="button"
              className="curve-icon-button"
              aria-label={`Remove ${label} row ${idx + 1}`}
              disabled={disabled || value.length === 1}
              onClick={() => {
                // Move focus before removing its button. The neighbouring row
                // keeps its stable key when its displayed row number changes.
                const nextFocusId = value[idx + 1]?.[2] ?? value[idx - 1]?.[2];
                if (nextFocusId !== undefined)
                  temperatureInputsRef.current.get(nextFocusId)?.focus();
                const nextValue = value.slice();
                nextValue.splice(idx, 1);
                onChange(nextValue);
              }}
            >
              <FontAwesomeIcon icon={faMinusCircle} aria-hidden="true" />
            </button>
          </td>
        </tr>
        {rowError && (
          <tr className="curve-error-row">
            <td colSpan={4}>
              <span id={errorId} className="field-error" role="alert">
                Row {idx + 1}: {rowError.reason}.
              </span>
            </td>
          </tr>
        )}
      </Fragment>
    );
  });

  const lastRawTemp = value.at(-1)?.[0]?.trim() ?? "";
  const lastTemp = lastRawTemp === "" ? Number.NaN : Number(lastRawTemp);
  const canAppendRow =
    !disabled &&
    value.length < MAX_FAN_TABLE_ENTRIES &&
    (value.length === 0 ||
      (Number.isFinite(lastTemp) &&
        lastTemp >= 0 &&
        lastTemp < MAX_EMERGENCY_FAN_TEMP));

  const appendDisabledReason = !disabled
    ? value.length >= MAX_FAN_TABLE_ENTRIES
      ? `Maximum of ${MAX_FAN_TABLE_ENTRIES} rows reached.`
      : value.length > 0 && !Number.isFinite(lastTemp)
        ? "Enter a valid last temperature to append a row."
        : value.length > 0 && lastTemp < 0
          ? `Enter a last temperature from 0 to ${MAX_EMERGENCY_FAN_TEMP}°C to append a row.`
          : value.length > 0 && lastTemp === MAX_EMERGENCY_FAN_TEMP
            ? `Last row is already at ${MAX_EMERGENCY_FAN_TEMP}°C.`
            : value.length > 0 && lastTemp > MAX_EMERGENCY_FAN_TEMP
              ? `Lower the last temperature below ${MAX_EMERGENCY_FAN_TEMP}°C to append a row.`
              : null
    : null;
  const appendHintId = `${slug}-append-hint`;

  return (
    <div>
      <table aria-label={`${label} fan curve`}>
        <thead>
          <tr>
            <th scope="col" aria-label="Temperature">
              <FontAwesomeIcon icon={faThermometerHalf} aria-hidden="true" />
              <span> °C</span>
            </th>
            <th scope="col" aria-label="Fan Speed">
              <FontAwesomeIcon icon={faFan} aria-hidden="true" />
              <span> %</span>
            </th>
            <th scope="col">
              <span className="sr-only">Add row</span>
            </th>
            <th scope="col">
              <span className="sr-only">Remove row</span>
            </th>
          </tr>
        </thead>
        <tbody>{inputs}</tbody>
      </table>
      <div className="curve-append-row">
        <button
          type="button"
          className="secondary-button curve-append-button"
          aria-label={`Add row: append ${label} fan curve row`}
          aria-describedby={appendDisabledReason ? appendHintId : undefined}
          disabled={!canAppendRow}
          onClick={() => {
            const last = value.at(-1);
            const temperature =
              value.length === 0
                ? 0
                : Math.min(MAX_EMERGENCY_FAN_TEMP, Math.max(0, lastTemp + 1));
            const newRowId = createFanRowId();
            const nextValue: FanTableItems = [
              ...value,
              [
                String(temperature),
                last?.[1]?.trim() ? last[1] : "0",
                newRowId,
              ],
            ];
            if (nextValue.length >= MAX_FAN_TABLE_ENTRIES) {
              pendingFocusIdRef.current = newRowId;
            }
            onChange(nextValue);
          }}
        >
          Add row
        </button>
        {appendDisabledReason && (
          <span id={appendHintId} className="curve-append-hint">
            {appendDisabledReason}
          </span>
        )}
      </div>
    </div>
  );
}
