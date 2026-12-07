import type { FanTableItems } from "../containers/FanTable";

const VIEW_WIDTH = 280;
const VIEW_HEIGHT = 128;
const PAD_LEFT = 32;
const PAD_RIGHT = 12;
const PAD_TOP = 10;
const PAD_BOTTOM = 24;
const PLOT_WIDTH = VIEW_WIDTH - PAD_LEFT - PAD_RIGHT;
const PLOT_HEIGHT = VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM;
const MAX_TEMP = 110;
const EMERGENCY_TEMP = 95;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function xForTemp(temp: number): number {
  return PAD_LEFT + (clamp(temp, 0, MAX_TEMP) / MAX_TEMP) * PLOT_WIDTH;
}

function yForSpeed(speed: number): number {
  return PAD_TOP + (1 - clamp(speed, 0, 100) / 100) * PLOT_HEIGHT;
}

type CurvePoint = { id: string; temp: number; speed: number };

function parsePoints(items: FanTableItems): CurvePoint[] {
  const points: CurvePoint[] = [];
  for (const [rawTemp, rawSpeed, id] of items) {
    if (rawTemp.trim() === "" || rawSpeed.trim() === "") continue;
    const temp = Number(rawTemp);
    const speed = Number(rawSpeed);
    if (!Number.isFinite(temp) || !Number.isFinite(speed)) continue;
    points.push({
      id,
      temp: clamp(temp, 0, MAX_TEMP),
      speed: clamp(speed, 0, 100),
    });
  }
  return points.sort((a, b) => a.temp - b.temp);
}

function targetSpeedAt(points: CurvePoint[], temp: number): number {
  const first = points[0];
  if (!first) return 0;
  let speed = first.speed;
  for (const point of points) {
    if (temp >= point.temp) speed = point.speed;
    else break;
  }
  return temp >= EMERGENCY_TEMP ? 100 : speed;
}

export function FanCurveGraph({
  label,
  items,
  currentTemp,
}: {
  label: string;
  items: FanTableItems;
  currentTemp: number | null;
}) {
  const points = parsePoints(items);
  const stepCoords: [number, number][] = [];
  const firstPoint = points[0];
  if (firstPoint) {
    stepCoords.push([xForTemp(0), yForSpeed(firstPoint.speed)]);
    let previousSpeed = firstPoint.speed;
    for (const point of points) {
      stepCoords.push([xForTemp(point.temp), yForSpeed(previousSpeed)]);
      stepCoords.push([xForTemp(point.temp), yForSpeed(point.speed)]);
      previousSpeed = point.speed;
    }
    stepCoords.push([xForTemp(MAX_TEMP), yForSpeed(previousSpeed)]);
  }

  const linePoints = stepCoords
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const areaPoints =
    stepCoords.length > 0
      ? `${xForTemp(0).toFixed(1)},${yForSpeed(0).toFixed(1)} ${linePoints} ${xForTemp(MAX_TEMP).toFixed(1)},${yForSpeed(0).toFixed(1)}`
      : "";

  const liveTemp =
    currentTemp !== null && Number.isFinite(currentTemp)
      ? clamp(currentTemp, 0, MAX_TEMP)
      : null;
  const liveSpeed =
    liveTemp !== null && points.length > 0
      ? targetSpeedAt(points, liveTemp)
      : null;

  const lastPoint = points[points.length - 1];
  const summary =
    firstPoint && lastPoint
      ? `${label} fan curve preview: ${points.length} points from ${firstPoint.temp}°C (${firstPoint.speed}%) to ${lastPoint.temp}°C (${lastPoint.speed}%)${liveTemp !== null ? `, current temperature ${Math.round(liveTemp)}°C` : ""}`
      : `${label} fan curve preview: no valid points`;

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
        {areaPoints && <polygon points={areaPoints} className="curve-fill" />}
        {linePoints && <polyline points={linePoints} className="curve-line" />}
        {points.map((point) => (
          <circle
            key={point.id}
            cx={xForTemp(point.temp)}
            cy={yForSpeed(point.speed)}
            r={2.8}
            className="curve-point"
          />
        ))}
        {liveTemp !== null && liveSpeed !== null && (
          <g className="curve-live-marker">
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
    </div>
  );
}
