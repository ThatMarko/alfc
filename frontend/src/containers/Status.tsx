import { useMemo, useState } from "react";
import type { FanControlActivity } from "../../../common/types";
import {
  tableToCurvePoints,
  targetSpeedAt,
} from "../components/fanCurveGraphHelpers";
import { InfoTooltip } from "../components/InfoTooltip";
import { useBackendActivity, useBackendState } from "../utils/useWebSocket";

const CRITICAL_TRIGGER_C = 95;
const CRITICAL_RELEASE_C = 90;

function formatPercent(value: number): string {
  return String(Number(value.toFixed(1)));
}

export function Status({ disabled }: { disabled: boolean }) {
  const { isConnected, state } = useBackendState();
  const { activity, isActivityStale, activityStaleSeconds } =
    useBackendActivity();
  const readings = disabled ? null : activity;
  const sensorFailure = readings?.sensorFailure === true;

  const [lastReadings, setLastReadings] = useState<FanControlActivity | null>(
    null,
  );
  const [thermalLatched, setThermalLatched] = useState(false);
  const settingsKey = state
    ? JSON.stringify([
        state.cpuFanTable,
        state.gpuFanTable,
        state.doFixedSpeed,
        state.fixedPercentage,
      ])
    : "";
  const [activitySettingsKey, setActivitySettingsKey] = useState("");

  if (readings !== lastReadings) {
    setLastReadings(readings);
    setActivitySettingsKey(settingsKey);
    if (!readings || sensorFailure) {
      if (thermalLatched) setThermalLatched(false);
    } else {
      const maxTemp = Math.max(readings.avgCPUTemp, readings.avgGPUTemp);
      if (maxTemp >= CRITICAL_TRIGGER_C) {
        if (!thermalLatched) setThermalLatched(true);
      } else if (maxTemp < CRITICAL_RELEASE_C) {
        if (thermalLatched) setThermalLatched(false);
      }
    }
  }

  const activityMatchesSettings = activitySettingsKey === settingsKey;
  const fixedRetainingPresetOnSensorFailure =
    activityMatchesSettings &&
    sensorFailure &&
    state?.doFixedSpeed === true &&
    state.fixedPercentage > 0 &&
    readings !== null &&
    Math.round(readings.target) === state.fixedPercentage;
  const telemetryStale = !disabled && isConnected && isActivityStale;
  const unconfirmed = readings !== null && readings.appliedSpeed === null;

  const maxTemp = readings
    ? Math.max(readings.avgCPUTemp, readings.avgGPUTemp)
    : null;

  const expectedNormalTarget = useMemo(() => {
    if (!readings || !state) return null;
    if (state.doFixedSpeed) return state.fixedPercentage;
    const cpuTarget = targetSpeedAt(
      tableToCurvePoints(state.cpuFanTable),
      readings.avgCPUTemp,
      false,
    );
    const gpuTarget = targetSpeedAt(
      tableToCurvePoints(state.gpuFanTable),
      readings.avgGPUTemp,
      false,
    );
    return Math.max(cpuTarget, gpuTarget);
  }, [readings, state]);

  const inferredThermalOverride =
    readings !== null &&
    !sensorFailure &&
    !disabled &&
    maxTemp !== null &&
    maxTemp >= CRITICAL_RELEASE_C &&
    readings.target === 100 &&
    expectedNormalTarget !== null &&
    expectedNormalTarget < 100 &&
    activityMatchesSettings;

  const criticalThermalOverride =
    readings !== null &&
    !sensorFailure &&
    maxTemp !== null &&
    (maxTemp >= CRITICAL_TRIGGER_C ||
      (thermalLatched && maxTemp >= CRITICAL_RELEASE_C) ||
      inferredThermalOverride);

  const isRamping =
    readings !== null &&
    readings.appliedSpeed !== null &&
    Math.round(readings.appliedSpeed) !== Math.round(readings.target);

  const status = !isConnected
    ? "Offline"
    : disabled
      ? "Unavailable"
      : telemetryStale
        ? activityStaleSeconds !== null
          ? `Stale (${activityStaleSeconds}s)`
          : "Stale"
        : sensorFailure
          ? "Sensor error"
          : readings
            ? "Live"
            : "Waiting for readings";

  return (
    <section className="panel" aria-label="Fan control status">
      <div className="panel-header status-heading">
        <h2>
          Live telemetry{" "}
          <InfoTooltip label="About fan control status">
            Both fans use the same target speed. The higher of the CPU and GPU
            fan-curve targets wins. Fixed mode continues to report temperature
            and applied speed. Applied speed confirms the last accepted command;
            fan RPM is not measured here.
          </InfoTooltip>
        </h2>
        <span className="status-pill">{status}</span>
      </div>
      <dl className="metrics" style={{ margin: 0 }}>
        <div className="metric">
          <dt>CPU temperature</dt>
          <dd>
            {readings ? Math.round(readings.avgCPUTemp) : "—"}
            <small>°C</small>
          </dd>
        </div>
        <div className="metric">
          <dt>GPU temperature</dt>
          <dd>
            {readings ? Math.round(readings.avgGPUTemp) : "—"}
            <small>°C</small>
          </dd>
        </div>
        <div className="metric">
          <dt>Current target</dt>
          <dd>
            {readings ? formatPercent(readings.target) : "—"}
            <small>%</small>
          </dd>
        </div>
        <div className="metric">
          <dt>Last applied command</dt>
          <dd data-unconfirmed={unconfirmed}>
            {unconfirmed
              ? "Unconfirmed"
              : readings !== null && readings.appliedSpeed !== null
                ? formatPercent(readings.appliedSpeed)
                : "—"}
            {!unconfirmed && <small>%</small>}
          </dd>
        </div>
      </dl>
      {isRamping && readings.appliedSpeed !== null && (
        <p className="metric-note">
          {readings.appliedSpeed > readings.target
            ? "Ramping down toward target (cool-down waits ~60s)."
            : "Ramping up toward target."}
        </p>
      )}
      {telemetryStale && (
        <p className="telemetry-notice" role="alert">
          Telemetry is stale. The backend has not sent readings for 10 seconds.{" "}
          {readings
            ? "Showing last received readings."
            : "No readings have been received on this connection."}
        </p>
      )}
      {sensorFailure && (
        <p className="telemetry-notice" role="alert">
          {!activityMatchesSettings
            ? "Sensor error. Temperature readings are stale. Settings changed; waiting for updated sensor-failure telemetry."
            : fixedRetainingPresetOnSensorFailure
              ? "Sensor error. Temperature readings are stale. Fixed mode retains your configured fan speed while sensors are unavailable."
              : "Sensor error. Temperature readings are stale. The backend is applying its fail-hot sensor failure policy while sensors are unavailable."}
        </p>
      )}
      {criticalThermalOverride && maxTemp !== null && (
        <p className="telemetry-notice" role="alert">
          {maxTemp >= CRITICAL_TRIGGER_C
            ? "Critical temperature reached (≥95°C). Fans are commanded to 100% emergency speed."
            : "Critical thermal override active until temperatures drop below 90°C. Fans remain at 100% emergency speed."}
        </p>
      )}
      {unconfirmed && (
        <p className="telemetry-notice" role="alert">
          The latest fan write could not be confirmed. The target is not a
          confirmed applied speed.
        </p>
      )}
      {!readings && !telemetryStale && (
        <p className="metric-note">
          {disabled
            ? "Temperature and fan-control readings are unavailable on this system."
            : !isConnected
              ? "Live readings will resume after reconnection."
              : "Waiting for the first temperature and fan-control readings."}
        </p>
      )}
    </section>
  );
}
