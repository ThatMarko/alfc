import React, { useMemo, useRef, useState } from "react";
import { MessageToServerKind } from "../../../common/types";
import {
  MAX_EMERGENCY_FAN_TEMP,
  MAX_FAN_TABLE_ENTRIES,
  MIN_EMERGENCY_FAN_SPEED,
} from "../../../common/validation";
import { LiveFanCurveGraph } from "../components/FanCurveGraph";
import {
  useBackendCommand,
  useBackendState,
  useFocusRestoreWhenEnabled,
} from "../utils/useWebSocket";
import { createFanRowId } from "../utils/fanTable";
import { getFanTableValidation, validationToast } from "../utils/misc";
import { FanTableEditor, type FanTableFocusHandle } from "./FanTableEditor";

export type FanTableItems = [temperature: string, speed: string, id: string][];

function reconcileItems(
  table: readonly (readonly [number, number])[],
  previous: FanTableItems = [],
): FanTableItems {
  return table.map(([temperature, speed], index) => [
    String(temperature),
    String(speed),
    previous[index]?.[2] ?? createFanRowId(),
  ]);
}

function useStableFanTableDraft(
  backendTable: readonly (readonly [number, number])[],
) {
  const [draft, setDraft] = useState<FanTableItems>(() =>
    reconcileItems(backendTable),
  );
  const serialized = JSON.stringify(backendTable);
  const [previous, setPrevious] = useState(serialized);
  if (previous !== serialized) {
    setPrevious(serialized);
    setDraft((current) => reconcileItems(backendTable, current));
  }
  return [draft, setDraft] as const;
}

const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function matchesSavedNumber(raw: string, saved: number | undefined): boolean {
  const trimmed = raw.trim();
  return (
    trimmed !== "" && DECIMAL_PATTERN.test(trimmed) && Number(trimmed) === saved
  );
}

function draftMatchesState(
  draft: FanTableItems,
  table: readonly (readonly [number, number])[],
): boolean {
  return (
    draft.length === table.length &&
    draft.every(
      ([temperature, speed], index) =>
        matchesSavedNumber(temperature, table[index]?.[0]) &&
        matchesSavedNumber(speed, table[index]?.[1]),
    )
  );
}

export function FanTable({ disabled }: { disabled: boolean }) {
  const cpuFocusRef = useRef<FanTableFocusHandle | null>(null);
  const gpuFocusRef = useRef<FanTableFocusHandle | null>(null);
  const { isConnected, state } = useBackendState();
  const { isPending: isApplying, runCommand } = useBackendCommand();
  const [cpuTable, setCPUTable] = useStableFanTableDraft(
    state?.cpuFanTable ?? [],
  );
  const [gpuTable, setGPUTable] = useStableFanTableDraft(
    state?.gpuFanTable ?? [],
  );
  const formRef = useFocusRestoreWhenEnabled<HTMLFormElement>(
    isConnected && state?.isFanControlAvailable !== false,
  );

  const cpuValidation = useMemo(
    () =>
      getFanTableValidation(
        cpuTable.map(([temperature, speed]) => [temperature, speed]),
      ),
    [cpuTable],
  );
  const gpuValidation = useMemo(
    () =>
      getFanTableValidation(
        gpuTable.map(([temperature, speed]) => [temperature, speed]),
      ),
    [gpuTable],
  );

  if (!state) return null;
  const isDisabled = disabled || !isConnected;
  const cpuHasChanges = !draftMatchesState(cpuTable, state.cpuFanTable);
  const gpuHasChanges = !draftMatchesState(gpuTable, state.gpuFanTable);
  const hasUnsavedChanges = cpuHasChanges || gpuHasChanges;

  const onReset = () => {
    if (isDisabled || isApplying || !hasUnsavedChanges) return;
    cpuFocusRef.current?.focusCell(0, "temperature");
    if (document.activeElement === document.body) formRef.current?.focus();
    setCPUTable((current) => reconcileItems(state.cpuFanTable, current));
    setGPUTable((current) => reconcileItems(state.gpuFanTable, current));
  };

  const onSubmit: React.FormEventHandler = (event) => {
    event.preventDefault();
    if (isDisabled || isApplying || !hasUnsavedChanges) return;
    const cpuInvalidRow = cpuValidation.firstError;
    const gpuInvalidRow = gpuValidation.firstError;
    const tableName = cpuInvalidRow ? "CPU" : "GPU";
    const invalidRow = cpuInvalidRow ?? gpuInvalidRow;
    if (invalidRow) {
      if (cpuInvalidRow) {
        cpuFocusRef.current?.focusCell(cpuInvalidRow.row, cpuInvalidRow.field);
      } else if (gpuInvalidRow) {
        gpuFocusRef.current?.focusCell(gpuInvalidRow.row, gpuInvalidRow.field);
      }
      validationToast(
        `Invalid ${tableName} fan table (row ${invalidRow.row + 1}): ${invalidRow.reason}.`,
        "validation:fan-table",
      );
      return;
    }
    void runCommand({
      kind: MessageToServerKind.FanTable,
      data: {
        cpu: cpuTable.map(([temperature, speed]) => [
          Number(temperature),
          Number(speed),
        ]),
        gpu: gpuTable.map(([temperature, speed]) => [
          Number(temperature),
          Number(speed),
        ]),
      },
    });
  };

  return (
    <form
      ref={formRef}
      id="automatic-fan-curves"
      tabIndex={-1}
      noValidate
      className="panel"
      onSubmit={onSubmit}
      aria-label="Automatic fan curves"
    >
      <div className="panel-header">
        <h2>Automatic fan curves</h2>
        <div className="panel-badges">
          {hasUnsavedChanges && (
            <span className="status-pill unsaved-pill">Unsaved</span>
          )}
          <span className="status-pill">
            {state.doFixedSpeed ? "Stored preset" : "Active mode"}
          </span>
        </div>
      </div>
      <p className="section-description">
        Set temperature thresholds and fan targets. Both fans use the higher CPU
        or GPU target; values between thresholds use the previous step. Last row
        must reach ≥{MIN_EMERGENCY_FAN_SPEED}% by {MAX_EMERGENCY_FAN_TEMP}°C
        (max {MAX_FAN_TABLE_ENTRIES} rows).
      </p>
      <div className="curve-editors">
        <section aria-label="CPU fan curve editor">
          <h3>CPU</h3>
          <LiveFanCurveGraph
            label="CPU"
            sensor="cpu"
            disabled={isDisabled}
            items={cpuTable}
            savedTable={state.cpuFanTable}
            hasUnsavedChanges={cpuHasChanges}
            isFixedMode={state.doFixedSpeed}
            draftError={
              cpuValidation.firstError
                ? `Row ${cpuValidation.firstError.row + 1}: ${cpuValidation.firstError.reason}.`
                : null
            }
          />
          <FanTableEditor
            disabled={isDisabled || isApplying}
            focusRef={cpuFocusRef}
            label="CPU"
            onChange={setCPUTable}
            rowErrors={cpuValidation.rowErrors}
            value={cpuTable}
          />
        </section>
        <section aria-label="GPU fan curve editor">
          <h3>GPU</h3>
          <LiveFanCurveGraph
            label="GPU"
            sensor="gpu"
            disabled={isDisabled}
            items={gpuTable}
            savedTable={state.gpuFanTable}
            hasUnsavedChanges={gpuHasChanges}
            isFixedMode={state.doFixedSpeed}
            draftError={
              gpuValidation.firstError
                ? `Row ${gpuValidation.firstError.row + 1}: ${gpuValidation.firstError.reason}.`
                : null
            }
          />
          <FanTableEditor
            disabled={isDisabled || isApplying}
            focusRef={gpuFocusRef}
            label="GPU"
            onChange={setGPUTable}
            rowErrors={gpuValidation.rowErrors}
            value={gpuTable}
          />
        </section>
      </div>
      <div className="form-actions">
        <span className="helper-text">
          {state.doFixedSpeed
            ? "You can save curves now. They take effect in automatic mode."
            : "Accepted changes update the automatic fan policy."}
        </span>
        <button
          type="button"
          className="secondary-button"
          disabled={isDisabled || isApplying || !hasUnsavedChanges}
          onClick={onReset}
        >
          Reload
        </button>
        <button
          type="submit"
          className="apply-button"
          disabled={isDisabled || isApplying || !hasUnsavedChanges}
        >
          {isApplying ? "Applying…" : "Apply"}
        </button>
      </div>
    </form>
  );
}
