import type {
  DirectionalTrafficLight,
  TrafficLightInfo,
  TrafficLightPhase,
  TrafficLightState,
} from './models';

export interface TrafficLightReading {
  state: TrafficLightState;
  /** Remaining seconds, or null when Baidu could not mine a countdown. */
  seconds: number | null;
}

export const TrafficLightResolver = {
  /** Baidu sends 10000 when the countdown is unknown. */
  UNKNOWN_COUNTDOWN: 10_000,
  /** Beyond this much clock skew a "future" stamp is treated as unreliable. */
  FUTURE_TOLERANCE_MS: 60_000,

  resolvePhases(
    phases: TrafficLightPhase[],
    timestampMs: number,
    nowMs: number,
  ): TrafficLightReading | null {
    if (phases.length === 0) return null;
    if (timestampMs <= 0) return null;
    const skewMs = nowMs - timestampMs;
    if (skewMs < -TrafficLightResolver.FUTURE_TOLERANCE_MS) return null;

    let elapsed = Math.floor(Math.max(0, skewMs) / 1000);
    for (const phase of phases) {
      if (phase.periodSec <= 0) return null;
      if (elapsed < phase.periodSec) {
        const seconds =
          phase.countdownSec >= 1 && phase.countdownSec < TrafficLightResolver.UNKNOWN_COUNTDOWN
            ? Math.max(0, Math.min(phase.countdownSec, phase.periodSec) - elapsed)
            : null;
        return { state: phase.state, seconds };
      }
      elapsed -= phase.periodSec;
    }
    return null;
  },

  resolve(info: TrafficLightInfo | null | undefined, nowMs: number): TrafficLightReading | null {
    if (!info) return null;
    return TrafficLightResolver.resolvePhases(info.phases, info.timestampMs, nowMs);
  },

  resolveDirection(
    dir: DirectionalTrafficLight,
    timestampMs: number,
    nowMs: number,
  ): TrafficLightReading | null {
    return TrafficLightResolver.resolvePhases(dir.phases, timestampMs, nowMs);
  },
} as const;
