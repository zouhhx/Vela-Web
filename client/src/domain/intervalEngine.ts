import {
  type IntervalSnapshot,
  type OverSpeedState,
  createEmptyIntervalSnapshot,
  intervalSpeedCoverage,
} from './models';

export const IntervalEngine = {
  /** Below this coverage the average is too dependent on missing samples to display. */
  MIN_SPEED_COVERAGE: 0.7,

  averageState(avgKmh: number, limit: number | null, thresholdPct: number): OverSpeedState {
    if (limit === null) return 'NORMAL';
    if (avgKmh > limit * (1 + thresholdPct / 100.0)) return 'SEVERE';
    if (avgKmh > limit) return 'OVER';
    return 'NORMAL';
  },

  advance(
    current: IntervalSnapshot,
    speedMps: number,
    dtS: number,
    lengthM: number,
    hasSpeed: boolean = true,
  ): IntervalSnapshot {
    if (current.phase === 'NONE') return current;
    const dt = Math.max(0.0, dtS);
    const travel = hasSpeed ? Math.max(0.0, speedMps) * dt : 0.0;

    if (current.phase === 'APPROACH') {
      const dist = current.distanceToStartM - travel;
      if (dist <= 0.0) {
        return {
          phase: 'INSIDE',
          distanceToStartM: 0.0,
          traveledM: 0.0,
          elapsedS: 0.0,
          avgKmh: 0.0,
          lengthM,
          validSpeedS: 0.0,
        };
      }
      return { ...current, distanceToStartM: dist, lengthM };
    }

    // INSIDE
    const traveled = current.traveledM + travel;
    const elapsed = current.elapsedS + dt;
    const valid = current.validSpeedS + (hasSpeed ? dt : 0.0);
    const avg = elapsed > 0.0 ? (traveled / elapsed) * 3.6 : 0.0;
    if (traveled >= lengthM) {
      return { ...createEmptyIntervalSnapshot(), phase: 'NONE', lengthM };
    }
    return {
      ...current,
      traveledM: traveled,
      elapsedS: elapsed,
      avgKmh: avg,
      lengthM,
      validSpeedS: valid,
    };
  },

  hasReliableAverage(snapshot: IntervalSnapshot): boolean {
    return (
      snapshot.phase === 'INSIDE' &&
      snapshot.elapsedS > 0.0 &&
      intervalSpeedCoverage(snapshot) >= IntervalEngine.MIN_SPEED_COVERAGE
    );
  },
} as const;
