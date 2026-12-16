import React, { useRef } from "react";
import { MessageToServerKind } from "../../../common/types";
import {
  MAX_PL1_WATTS,
  MAX_PL2_WATTS,
  MIN_POWER_LIMIT_WATTS,
} from "../../../common/validation";
import { InfoTooltip } from "../components/InfoTooltip";
import { parseIntegerInRange, validationToast } from "../utils/misc";
import {
  useBackendCommand,
  useBackendDraft,
  useBackendState,
  useFocusRestoreWhenEnabled,
} from "../utils/useWebSocket";

export function CPUTuning() {
  const pl1Ref = useRef<HTMLInputElement>(null);
  const pl2Ref = useRef<HTMLInputElement>(null);
  const { isConnected, state } = useBackendState();
  const isCpuTuningAvailable = state?.isCpuTuningAvailable === true;
  const { isPending: isApplying, runCommand } = useBackendCommand();
  const [pl1, setPL1] = useBackendDraft(String(state?.pl1 ?? 0));
  const [pl2, setPL2] = useBackendDraft(String(state?.pl2 ?? 0));
  const sectionRef = useFocusRestoreWhenEnabled<HTMLElement>(
    isConnected && isCpuTuningAvailable,
  );
  if (!state) return null;

  const parsedPl1 = parseIntegerInRange(
    pl1,
    MIN_POWER_LIMIT_WATTS,
    MAX_PL1_WATTS,
  );
  const parsedPl2 = parseIntegerInRange(
    pl2,
    MIN_POWER_LIMIT_WATTS,
    MAX_PL2_WATTS,
  );
  const hasUnsavedChanges = parsedPl1 !== state.pl1 || parsedPl2 !== state.pl2;

  const pl1Error =
    parsedPl1 === null
      ? `PL1 must be a whole number from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL1_WATTS} watts.`
      : null;
  const pl2Error =
    parsedPl2 === null
      ? `PL2 must be a whole number from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL2_WATTS} watts.`
      : null;
  const orderError =
    parsedPl1 !== null && parsedPl2 !== null && parsedPl1 > parsedPl2
      ? `PL1 must be a whole number from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL1_WATTS} watts and PL2 from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL2_WATTS} watts, with PL1 no higher than PL2.`
      : null;

  const pl1DescribedBy = [
    "cpu-pl1-help",
    "cpu-limits-bounds",
    pl1Error ? "cpu-pl1-error" : null,
    orderError ? "cpu-limits-order-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const pl2DescribedBy = [
    "cpu-pl2-help",
    "cpu-limits-bounds",
    pl2Error ? "cpu-pl2-error" : null,
    orderError ? "cpu-limits-order-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const onReset = () => {
    if (
      !isConnected ||
      !isCpuTuningAvailable ||
      isApplying ||
      !hasUnsavedChanges
    )
      return;
    pl1Ref.current?.focus();
    setPL1(String(state.pl1));
    setPL2(String(state.pl2));
  };

  const onSubmit: React.FormEventHandler = (event) => {
    event.preventDefault();
    if (
      !isConnected ||
      !isCpuTuningAvailable ||
      isApplying ||
      !hasUnsavedChanges
    )
      return;
    if (parsedPl1 === null || parsedPl2 === null || parsedPl1 > parsedPl2) {
      if (parsedPl1 === null || (parsedPl2 !== null && parsedPl1 > parsedPl2)) {
        pl1Ref.current?.focus();
      } else {
        pl2Ref.current?.focus();
      }
      validationToast(
        `PL1 must be a whole number from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL1_WATTS} watts and PL2 from ${MIN_POWER_LIMIT_WATTS} to ${MAX_PL2_WATTS} watts, with PL1 no higher than PL2.`,
        "validation:cpu-tuning",
      );
      return;
    }
    void runCommand({
      kind: MessageToServerKind.Tune,
      data: { pl1: parsedPl1, pl2: parsedPl2 },
    });
  };

  return (
    <section ref={sectionRef} className="panel" aria-label="CPU power limits">
      <div className="panel-header">
        <h2>
          CPU power limits{" "}
          <InfoTooltip label="About CPU tuning">
            PL1 is the sustained power limit; PL2 is the short-term limit. The
            backend accepts PL1 from {MIN_POWER_LIMIT_WATTS} to {MAX_PL1_WATTS}{" "}
            watts and PL2 from {MIN_POWER_LIMIT_WATTS} to {MAX_PL2_WATTS} watts,
            with PL1 no higher than PL2. Those bounds are conservative policy,
            not a hardware rating. Choose limits appropriate for your CPU.
          </InfoTooltip>
        </h2>
        {isCpuTuningAvailable && hasUnsavedChanges && (
          <span className="status-pill unsaved-pill">Unsaved</span>
        )}
      </div>
      {!isCpuTuningAvailable ? (
        <p className="capability-unavailable">
          CPU Tuning is not available. A supported power-limit interface was not
          detected.
        </p>
      ) : (
        <>
          <p className="section-description">
            Manage sustained and short-term CPU power.
          </p>
          <form noValidate onSubmit={onSubmit}>
            <fieldset disabled={!isConnected || isApplying}>
              <div className="fields-row">
                <div className="field">
                  <label htmlFor="cpu-pl1">PL1 (W)</label>
                  <input
                    id="cpu-pl1"
                    ref={pl1Ref}
                    type="number"
                    min={MIN_POWER_LIMIT_WATTS}
                    max={MAX_PL1_WATTS}
                    aria-invalid={
                      pl1Error !== null || orderError !== null || undefined
                    }
                    aria-describedby={pl1DescribedBy}
                    required
                    step={1}
                    onChange={(event) => setPL1(event.target.value)}
                    value={pl1}
                  />
                  <small id="cpu-pl1-help">Sustained</small>
                  {pl1Error && (
                    <span
                      id="cpu-pl1-error"
                      className="field-error"
                      role="alert"
                    >
                      {pl1Error}
                    </span>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="cpu-pl2">PL2 (W)</label>
                  <input
                    id="cpu-pl2"
                    ref={pl2Ref}
                    type="number"
                    min={MIN_POWER_LIMIT_WATTS}
                    max={MAX_PL2_WATTS}
                    aria-invalid={
                      pl2Error !== null || orderError !== null || undefined
                    }
                    aria-describedby={pl2DescribedBy}
                    required
                    step={1}
                    onChange={(event) => setPL2(event.target.value)}
                    value={pl2}
                  />
                  <small id="cpu-pl2-help">Short-term</small>
                  {pl2Error && (
                    <span
                      id="cpu-pl2-error"
                      className="field-error"
                      role="alert"
                    >
                      {pl2Error}
                    </span>
                  )}
                </div>
              </div>
              {orderError && (
                <p
                  id="cpu-limits-order-error"
                  className="field-error"
                  role="alert"
                >
                  {orderError}
                </p>
              )}
              <div className="form-actions">
                <span id="cpu-limits-bounds" className="helper-text">
                  PL1 from {MIN_POWER_LIMIT_WATTS} to {MAX_PL1_WATTS} W and PL2
                  from {MIN_POWER_LIMIT_WATTS} to {MAX_PL2_WATTS} W, with PL1 no
                  higher than PL2.
                </span>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!isConnected || isApplying || !hasUnsavedChanges}
                  onClick={onReset}
                >
                  Reset
                </button>
                <button
                  type="submit"
                  className="apply-button"
                  disabled={!isConnected || isApplying || !hasUnsavedChanges}
                >
                  {isApplying ? "Applying…" : "Apply"}
                </button>
              </div>
            </fieldset>
          </form>
        </>
      )}
    </section>
  );
}
