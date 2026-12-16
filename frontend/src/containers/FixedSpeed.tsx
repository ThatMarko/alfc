import React, { useRef } from "react";
import { MessageToServerKind } from "../../../common/types";
import {
  useBackendCommand,
  useBackendDraft,
  useBackendState,
  useFocusRestoreWhenEnabled,
} from "../utils/useWebSocket";
import { parseIntegerInRange, validationToast } from "../utils/misc";

const PRESET_SPEEDS = [25, 50, 75, 100] as const;

export function FixedSpeed({ disabled }: { disabled: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { isConnected, state } = useBackendState();
  const [fixedPercentage, setFixedPercentage] = useBackendDraft(
    String(state?.fixedPercentage ?? 0),
  );
  const { isPending: isApplying, runCommand } = useBackendCommand();
  const formRef = useFocusRestoreWhenEnabled<HTMLFormElement>(
    isConnected && state?.isFanControlAvailable !== false,
  );
  if (!state) return null;

  const isDisabled = disabled || !isConnected;
  const parsedPercentage = parseIntegerInRange(fixedPercentage, 0, 100);
  const sliderValue = parsedPercentage ?? state.fixedPercentage;
  const hasUnsavedChanges = parsedPercentage !== state.fixedPercentage;
  const validationError =
    parsedPercentage === null
      ? "Fan speed must be a whole number from 0 to 100."
      : null;
  const isZeroSelected = parsedPercentage === 0;

  const describedBy = [
    "fixed-speed-helper",
    isZeroSelected ? "fixed-speed-zero-caution" : null,
    validationError ? "fixed-speed-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const onReset = () => {
    if (isDisabled || isApplying || !hasUnsavedChanges) return;
    inputRef.current?.focus();
    setFixedPercentage(String(state.fixedPercentage));
  };

  const onSubmit: React.FormEventHandler = (event) => {
    event.preventDefault();
    if (isDisabled || isApplying || !hasUnsavedChanges) return;
    if (parsedPercentage === null) {
      inputRef.current?.focus();
      validationToast(
        "Fan speed must be a whole number from 0 to 100.",
        "validation:fixed-speed",
      );
      return;
    }
    void runCommand({
      kind: MessageToServerKind.FixedPercentage,
      data: parsedPercentage,
    });
  };

  return (
    <form
      ref={formRef}
      id="fixed-speed-preset"
      tabIndex={-1}
      noValidate
      className="panel"
      onSubmit={onSubmit}
      aria-label="Fixed speed preset"
    >
      <div className="panel-header">
        <h2>Fixed speed</h2>
        <div className="panel-badges">
          {hasUnsavedChanges && (
            <span className="status-pill unsaved-pill">Unsaved</span>
          )}
          <span className="status-pill">
            {state.doFixedSpeed ? "Active mode" : "Stored preset"}
          </span>
        </div>
      </div>
      <p className="section-description">
        Use one fan target independent of the temperature curves.
      </p>
      <div className="field" style={{ marginTop: 18 }}>
        <label htmlFor="fixed-fan-percentage">Fan target (%)</label>
        <div className="fixed-speed-controls">
          <input
            id="fixed-fan-percentage"
            ref={inputRef}
            type="number"
            name="percentage"
            aria-label="Fan target (%) — fixed fan speed percentage"
            aria-invalid={validationError !== null || undefined}
            aria-describedby={describedBy}
            disabled={isDisabled || isApplying}
            min={0}
            max={100}
            required
            step={1}
            onChange={(event) => setFixedPercentage(event.target.value)}
            value={fixedPercentage}
          />
          <input
            type="range"
            className="fixed-speed-slider"
            aria-label="Fan target (%) — fixed fan speed slider"
            aria-valuetext={`${sliderValue}%`}
            aria-describedby={describedBy}
            disabled={isDisabled || isApplying}
            min={0}
            max={100}
            step={1}
            onChange={(event) => setFixedPercentage(event.target.value)}
            value={sliderValue}
          />
        </div>
        <div
          className="preset-chips"
          role="group"
          aria-label="Quick fixed speed presets"
        >
          {PRESET_SPEEDS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="preset-chip"
              aria-pressed={parsedPercentage === preset}
              disabled={isDisabled || isApplying}
              onClick={() => setFixedPercentage(String(preset))}
            >
              {preset}%
            </button>
          ))}
        </div>
        {isZeroSelected && (
          <p id="fixed-speed-zero-caution" className="field-caution">
            0% stops both fans only while healthy temperatures are confirmed;
            startup, sensor failure, and critical temperatures use a fail-hot or
            emergency speed.
          </p>
        )}
        {validationError && (
          <p id="fixed-speed-error" className="field-error" role="alert">
            {validationError}
          </p>
        )}
      </div>
      <div className="form-actions">
        <span id="fixed-speed-helper" className="helper-text">
          {state.doFixedSpeed
            ? "Applies to both fans after confirmation."
            : "Save a preset here, then choose Fixed speed to activate it."}
        </span>
        <button
          type="button"
          className="secondary-button"
          disabled={isDisabled || isApplying || !hasUnsavedChanges}
          onClick={onReset}
        >
          Reset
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
