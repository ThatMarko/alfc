import { MAX_EMERGENCY_FAN_TEMP } from "../../../common/validation";

export const VIEW_WIDTH = 280;
export const VIEW_HEIGHT = 128;
export const PAD_LEFT = 32;
export const PAD_RIGHT = 12;
export const PAD_TOP = 10;
export const PAD_BOTTOM = 24;
export const PLOT_WIDTH = VIEW_WIDTH - PAD_LEFT - PAD_RIGHT;
export const PLOT_HEIGHT = VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM;
export const MAX_TEMP = 110;
export const EMERGENCY_TEMP = 95;

export type CurvePoint = { id: string; temp: number; speed: number };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function xForTemp(temp: number): number {
  return PAD_LEFT + (clamp(temp, 0, MAX_TEMP) / MAX_TEMP) * PLOT_WIDTH;
}

export function yForSpeed(speed: number): number {
  return PAD_TOP + (1 - clamp(speed, 0, 100) / 100) * PLOT_HEIGHT;
}

export function parsePoints(
  items: readonly (readonly [string, string, ...unknown[]])[],
): CurvePoint[] {
  const points: CurvePoint[] = [];
  for (let index = 0; index < items.length; index++) {
    const entry = items[index];
    if (!entry) continue;
    const [rawTemp, rawSpeed, rawId] = entry;
    if (rawTemp.trim() === "" || rawSpeed.trim() === "") continue;
    const temp = Number(rawTemp);
    const speed = Number(rawSpeed);
    if (!Number.isFinite(temp) || !Number.isFinite(speed)) continue;
    points.push({
      id: typeof rawId === "string" ? rawId : String(index),
      temp: clamp(temp, 0, MAX_TEMP),
      speed: clamp(speed, 0, 100),
    });
  }
  return points;
}

export function isMonotonicCurve(points: readonly CurvePoint[]): boolean {
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1];
    const current = points[index];
    if (!previous || !current) return false;
    if (current.temp <= previous.temp || current.speed < previous.speed) {
      return false;
    }
  }
  return true;
}

export function parseCurveDraft(
  items: readonly (readonly [string, string, ...unknown[]])[],
): {
  points: CurvePoint[];
  hasInvalid: boolean;
  isOrdered: boolean;
} {
  const points: CurvePoint[] = [];
  let hasInvalid = items.length === 0;
  for (let index = 0; index < items.length; index++) {
    const entry = items[index];
    if (!entry) {
      hasInvalid = true;
      continue;
    }
    const [rawTemp, rawSpeed, rawId] = entry;
    if (rawTemp.trim() === "" || rawSpeed.trim() === "") {
      hasInvalid = true;
      continue;
    }
    const temp = Number(rawTemp);
    const speed = Number(rawSpeed);
    if (
      !Number.isFinite(temp) ||
      !Number.isFinite(speed) ||
      temp < 0 ||
      temp > MAX_EMERGENCY_FAN_TEMP ||
      speed < 0 ||
      speed > 100
    ) {
      hasInvalid = true;
      continue;
    }
    points.push({
      id: typeof rawId === "string" ? rawId : String(index),
      temp,
      speed,
    });
  }
  const isOrdered = isMonotonicCurve(points);
  return { points, hasInvalid, isOrdered };
}

export function targetSpeedAt(
  points: readonly CurvePoint[],
  temp: number,
  includeEmergency = true,
): number {
  if (includeEmergency && temp >= EMERGENCY_TEMP) return 100;
  const first = points[0];
  if (!first) return 0;
  let speed = first.speed;
  for (const point of points) {
    if (temp >= point.temp) speed = point.speed;
    else break;
  }
  return speed;
}

export function buildStepCoords(
  points: readonly CurvePoint[],
  endTemp = EMERGENCY_TEMP,
): [number, number][] {
  const firstPoint = points[0];
  if (!firstPoint) return [];
  const coords: [number, number][] = [
    [xForTemp(0), yForSpeed(firstPoint.speed)],
  ];
  let previousSpeed = firstPoint.speed;
  for (const point of points) {
    if (point.temp > endTemp) break;
    coords.push([xForTemp(point.temp), yForSpeed(previousSpeed)]);
    coords.push([xForTemp(point.temp), yForSpeed(point.speed)]);
    previousSpeed = point.speed;
  }
  coords.push([xForTemp(endTemp), yForSpeed(previousSpeed)]);
  return coords;
}

export function buildEmergencyStepCoords(
  points: readonly CurvePoint[],
): [number, number][] {
  if (points.length === 0) return [];
  const speedBeforeEmergency = targetSpeedAt(
    points,
    EMERGENCY_TEMP - 1e-6,
    false,
  );
  return [
    [xForTemp(EMERGENCY_TEMP), yForSpeed(speedBeforeEmergency)],
    [xForTemp(EMERGENCY_TEMP), yForSpeed(100)],
    [xForTemp(MAX_TEMP), yForSpeed(100)],
  ];
}

export function coordsToPolyline(coords: readonly [number, number][]): string {
  return coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

export function tableToCurvePoints(
  table: readonly (readonly [number, number])[],
): CurvePoint[] {
  return table.map(([temp, speed], index) => ({
    id: `saved-${index}`,
    temp: clamp(temp, 0, MAX_TEMP),
    speed: clamp(speed, 0, 100),
  }));
}
