import { IntervalEngine } from './intervalEngine';
import {
  type CameraInfo,
  type IntervalPhase,
  type IntervalSnapshot,
  type RoadData,
  createEmptyIntervalSnapshot,
} from './models';

export const INTERVAL_START_RAW = 5;
export const INTERVAL_END_RAW = 9;
export const INTERVAL_COOLDOWN_MS = 60_000;
const INTERVAL_ENDPOINT_TOLERANCE_M = 1.0;

interface IntervalPair {
  start: CameraInfo | null;
  end: CameraInfo | null;
}

function lengthBetween(start: CameraInfo, end: CameraInfo | null): number {
  if (!end) return 0.0;
  if (
    start.linkId !== null &&
    end.linkId !== null &&
    start.linkId === end.linkId &&
    end.offsetM > start.offsetM
  ) {
    return end.offsetM - start.offsetM;
  }
  return Math.max(0.0, end.distanceM - start.distanceM);
}

function selectIntervalPair(cameras: CameraInfo[], phase: IntervalPhase): IntervalPair {
  const starts = cameras
    .filter((c) => c.rawType === INTERVAL_START_RAW)
    .sort((a, b) => a.distanceM - b.distanceM);
  const ends = cameras
    .filter((c) => c.rawType === INTERVAL_END_RAW)
    .sort((a, b) => a.distanceM - b.distanceM);

  const start = starts[0] ?? null;
  if (!start) {
    return { start: null, end: ends[0] ?? null };
  }
  if (phase === 'INSIDE') {
    return { start, end: ends[0] ?? null };
  }
  const end = ends.find((c) => c.distanceM >= start.distanceM - 5.0) ?? null;
  return { start, end };
}

export const IntervalTracker = {
  update(
    current: IntervalSnapshot,
    cameras: CameraInfo[],
    speedMps: number,
    dtS: number,
    hasSpeed: boolean = true,
  ): IntervalSnapshot {
    const dt = Math.max(0.0, Math.min(5.0, dtS));
    const { start, end } = selectIntervalPair(cameras, current.phase);

    if (current.phase === 'NONE') {
      if (!start) return current;
      const length = lengthBetween(start, end);
      if (start.distanceM <= 5.0 && end !== null) {
        return {
          ...createEmptyIntervalSnapshot(),
          phase: 'INSIDE',
          lengthM: length > 1.0 ? length : Math.max(0.0, end.distanceM),
        };
      }
      return {
        ...createEmptyIntervalSnapshot(),
        phase: 'APPROACH',
        distanceToStartM: Math.max(0.0, start.distanceM),
        lengthM: length,
      };
    }

    if (current.phase === 'APPROACH') {
      let length = current.lengthM;
      if (length <= 1.0 && end !== null) {
        length =
          start !== null
            ? lengthBetween(start, end)
            : Math.max(0.0, end.distanceM - current.distanceToStartM);
      }
      let next = IntervalEngine.advance(
        { ...current, lengthM: Math.max(0.0, length) },
        speedMps,
        dt,
        length,
        hasSpeed,
      );
      if (next.phase === 'INSIDE' && next.lengthM <= 1.0 && end !== null) {
        next = { ...next, lengthM: next.traveledM + Math.max(0.0, end.distanceM) };
      }
      if (next.phase === 'INSIDE' && end !== null && end.distanceM <= 5.0) {
        return createEmptyIntervalSnapshot();
      }
      return next;
    }

    // INSIDE
    let length = current.lengthM;
    if (length <= 1.0 && end !== null) {
      length = current.traveledM + end.distanceM;
    }
    if (length <= 1.0) {
      const travel = hasSpeed ? Math.max(0.0, speedMps) * dt : 0.0;
      const traveled = current.traveledM + travel;
      const elapsed = current.elapsedS + dt;
      const valid = current.validSpeedS + (hasSpeed ? dt : 0.0);
      return {
        ...current,
        traveledM: traveled,
        elapsedS: elapsed,
        avgKmh: elapsed > 0.0 ? (traveled / elapsed) * 3.6 : 0.0,
        validSpeedS: valid,
      };
    }
    const next = IntervalEngine.advance(
      { ...current, lengthM: length },
      speedMps,
      dt,
      length,
      hasSpeed,
    );
    if (next.phase === 'INSIDE' && end !== null && end.distanceM <= 5.0) {
      return createEmptyIntervalSnapshot();
    }
    return next;
  },
} as const;

/**
 * 1:1 port of Android carryIntervalAcrossRefresh:
 * Preserves the interval accumulator across an HTTP refresh only while at least
 * one matching endpoint of that same section remains present.
 */
export function carryIntervalAcrossRefresh(
  previous: RoadData,
  next: RoadData,
): IntervalSnapshot {
  const carried = previous.interval;
  if (carried.phase === 'NONE') return next.interval;

  const endpoints = previous.cameras.filter(
    (c) => c.rawType === INTERVAL_START_RAW || c.rawType === INTERVAL_END_RAW,
  );
  if (endpoints.length === 0) return next.interval;

  const matches = (prevCam: CameraInfo, nextCam: CameraInfo): boolean =>
    prevCam.rawType === nextCam.rawType &&
    prevCam.linkId === nextCam.linkId &&
    Math.abs(prevCam.offsetM - nextCam.offsetM) <= INTERVAL_ENDPOINT_TOLERANCE_M;

  let persists = false;
  if (carried.phase === 'APPROACH') {
    persists = endpoints.some(
      (p) => p.rawType === INTERVAL_START_RAW && next.cameras.some((n) => matches(p, n)),
    );
  } else if (carried.phase === 'INSIDE') {
    persists = endpoints.some((p) => next.cameras.some((n) => matches(p, n)));
  }

  return persists ? carried : next.interval;
}
