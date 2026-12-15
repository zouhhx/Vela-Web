import type { IntervalPhase, OverSpeedState } from './models';

/**
 * 1:1 port of Android OverspeedDetector.kt:
 * - limit unknown -> UNKNOWN (never marks red)
 * - no active camera -> NORMAL (never marks red)
 * - inside interval -> instant speed is OVER at most (never SEVERE)
 * - active point camera -> > limit*(1+thresholdPct/100) is SEVERE, > limit is OVER
 */
export function classifyOverspeed(
  speedKmh: number,
  limit: number | null,
  cameraAhead: boolean,
  intervalPhase: IntervalPhase,
  thresholdPct: number,
): OverSpeedState {
  if (limit === null) return 'UNKNOWN';
  if (!cameraAhead) return 'NORMAL';
  if (intervalPhase === 'INSIDE') {
    return speedKmh > limit ? 'OVER' : 'NORMAL';
  }
  if (speedKmh > limit * (1 + thresholdPct / 100.0)) return 'SEVERE';
  if (speedKmh > limit) return 'OVER';
  return 'NORMAL';
}
