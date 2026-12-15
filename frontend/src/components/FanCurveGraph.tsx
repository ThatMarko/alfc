import { useMemo } from "react";
import type { FanTableItems } from "../containers/FanTable";
import { useBackendActivity } from "../utils/useWebSocket";
import {
  buildEmergencyStepCoords,
  buildStepCoords,
  coordsToPolyline,
  EMERGENCY_TEMP,
  PAD_LEFT,
  PAD_RIGHT,
  PAD_TOP,
  parseCurveDraft,
  PLOT_HEIGHT,
  tableToCurvePoints,
  targetSpeedAt,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  xForTemp,
  yForSpeed,
} from "./fanCurveGraphHelpers";

export type FanCurveGraphProps = {
  label: string;
  items: FanTableItems;
  currentTemp: number | null;
  savedTable?: readonly (readonly [number, number])[];
  hasUnsavedChanges?: boolean;
  isFixedMode?: boolean;
  draftError?: string | null;
};

export function FanCurveGraph({
  label,
  items,
  currentTemp,
  savedTable,
  hasUnsavedChanges = false,
  isFixedMode = false,
  draftError = null,
}: FanCurveGraphProps) {
  const {
    draft,
    canPlotDraft,
    savedPoints,
    linePoints,
    emergencyPoints,
    areaPoints,
    ghostPoints,
  } = useMemo(() => {
    const draft = parseCurveDraft(items);
    const canPlotDraft =
      draft.points.length > 0 && draft.isOrdered && !draft.hasInvalid;
    const savedPoints = savedTable ? tableToCurvePoints(savedTable) : [];
    const stepCoords = canPlotDraft ? buildStepCoords(draft.points) : [];
    const linePoints = coordsToPolyline(stepCoords);
    const emergencyPoints = canPlotDraft
      ? coordsToPolyline(buildEmergencyStepCoords(draft.points))
      : "";
    const areaPoints =
      stepCoords.length > 0
        ? `${xForTemp(0).toFixed(1)},${yForSpeed(0).toFixed(1)} ${linePoints} ${xForTemp(EMERGENCY_TEMP).toFixed(1)},${yForSpeed(0).toFixed(1)}`
        : "";
    const ghostPoints =
      hasUnsavedChanges && savedPoints.length > 0
        ? coordsToPolyline(buildStepCoords(savedPoints))
        : "";
    return {
      draft,
      canPlotDraft,
      savedPoints,
      linePoints,
      emergencyPoints,
      areaPoints,
      ghostPoints,
    };
  }, [items, savedTable, hasUnsavedChanges]);

  const liveTemp =
    currentTemp !== null && Number.isFinite(currentTemp) ? currentTemp : null;
  const markerCurve = canPlotDraft ? draft.points : savedPoints;
  const liveSpeed =
    liveTemp !== null && markerCurve.length > 0
      ? targetSpeedAt(markerCurve, liveTemp)
      : null;

  const firstPoint = canPlotDraft ? draft.points[0] : undefined;
  const lastPoint = canPlotDraft
    ? draft.points[draft.points.length - 1]
    : undefined;
  const summary =
    firstPoint && lastPoint
      ? `${label} fan curve preview: ${draft.points.length} points from ${firstPoint.temp}°C (${firstPoint.speed}%) to ${lastPoint.temp}°C (${lastPoint.speed}%)${liveTemp !== null ? `, current temperature ${Math.round(liveTemp)}°C` : ""}${isFixedMode ? ", curve inactive in fixed mode" : ""}`
      : `${label} fan curve preview: invalid or incomplete draft`;

  const warningMessage = !canPlotDraft
    ? "Draft points are incomplete or out of order — fix highlighted rows to preview."
    : draftError;

  return (
    <div className="curve-graph">
      <svg
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        role="img"
        aria-label={summary}
      >
        {[0, 25, 50, 75, 100].map((speed) => {
          const y = yForSpeed(speed);
          return (
            <g key={speed}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={VIEW_WIDTH - PAD_RIGHT}
                y2={y}
                className="curve-grid"
              />
              {speed % 50 === 0 && (
                <text
                  x={PAD_LEFT - 5}
                  y={y + 3}
                  textAnchor="end"
                  className="curve-axis-label"
                >
                  {speed}%
                </text>
              )}
            </g>
          );
        })}
        {[0, 30, 60, 90, 110].map((temp) => {
          const x = xForTemp(temp);
          return (
            <g key={temp}>
              <line
                x1={x}
                y1={PAD_TOP}
                x2={x}
                y2={PAD_TOP + PLOT_HEIGHT}
                className="curve-grid"
              />
              <text
                x={x}
                y={VIEW_HEIGHT - 6}
                textAnchor="middle"
                className="curve-axis-label"
              >
                {temp}°
              </text>
            </g>
          );
        })}
        <line
          x1={xForTemp(EMERGENCY_TEMP)}
          y1={PAD_TOP}
          x2={xForTemp(EMERGENCY_TEMP)}
          y2={PAD_TOP + PLOT_HEIGHT}
          className="curve-emergency-line"
        />
        {ghostPoints && (
          <polyline points={ghostPoints} className="curve-ghost-line" />
        )}
        {areaPoints && <polygon points={areaPoints} className="curve-fill" />}
        {linePoints && <polyline points={linePoints} className="curve-line" />}
        {emergencyPoints && (
          <polyline points={emergencyPoints} className="curve-emergency-step" />
        )}
        {canPlotDraft &&
          draft.points.map((point) => (
            <circle
              key={point.id}
              cx={xForTemp(point.temp)}
              cy={yForSpeed(point.speed)}
              r={2.8}
              className="curve-point"
            />
          ))}
        {liveTemp !== null && liveSpeed !== null && (
          <g
            className="curve-live-marker"
            data-inactive={isFixedMode || undefined}
          >
            <line
              x1={xForTemp(liveTemp)}
              y1={PAD_TOP}
              x2={xForTemp(liveTemp)}
              y2={PAD_TOP + PLOT_HEIGHT}
              className="curve-live-line"
            />
            <circle
              cx={xForTemp(liveTemp)}
              cy={yForSpeed(liveSpeed)}
              r={4}
              className="curve-live-dot"
            />
          </g>
        )}
      </svg>
      <div className="curve-legend" aria-hidden="true">
        <span className="curve-legend-item">
          <span className="curve-swatch curve-swatch-active" />
          {hasUnsavedChanges ? "Draft" : "Saved curve"}
        </span>
        {hasUnsavedChanges && (
          <span className="curve-legend-item">
            <span className="curve-swatch curve-swatch-ghost" />
            Saved curve
          </span>
        )}
        <span className="curve-legend-item">
          <span className="curve-swatch curve-swatch-emergency" />
          95°C emergency
        </span>
        <span className="curve-legend-item">
          <span
            className="curve-swatch curve-swatch-live"
            data-inactive={isFixedMode || undefined}
          />
          {isFixedMode ? "Curve inactive (Fixed mode)" : "Live temp"}
        </span>
      </div>
      {warningMessage && (
        <p className="curve-graph-warning" role="status">
          {warningMessage}
        </p>
      )}
    </div>
  );
}

export function LiveFanCurveGraph({
  sensor,
  disabled,
  ...props
}: Omit<FanCurveGraphProps, "currentTemp"> & {
  sensor: "cpu" | "gpu";
  disabled: boolean;
}) {
  const { activity, isActivityStale } = useBackendActivity();
  const liveReadings =
    !disabled && !isActivityStale && activity && !activity.sensorFailure
      ? activity
      : null;
  const currentTemp = liveReadings
    ? sensor === "cpu"
      ? liveReadings.avgCPUTemp
      : liveReadings.avgGPUTemp
    : null;

  return <FanCurveGraph {...props} currentTemp={currentTemp} />;
}
