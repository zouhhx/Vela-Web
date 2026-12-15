import type { SessionState } from './zeroHundredSession';

export type AccelVoiceCue = 'SPEED_60' | 'SPEED_100';

/**
 * 1:1 port of Android AccelMilestoneTracker.kt.
 * Strictly evaluates raw GNSS-backed session state and raw GNSS speed.
 * If a single fix crosses both 60 and 100, only SPEED_100 is returned.
 */
export class AccelMilestoneTracker {
  private announced60 = false;
  private announced100 = false;

  reset(): void {
    this.announced60 = false;
    this.announced100 = false;
  }

  evaluate(state: SessionState, rawSpeedKmh: number): AccelVoiceCue | null {
    if (
      state === 'WAITING_STANDSTILL' ||
      state === 'WAITING_LAUNCH' ||
      state === 'WAITING_ROLL_START'
    ) {
      this.reset();
      return null;
    }
    if (state === 'INVALID') {
      return null;
    }
    if (
      !this.announced100 &&
      (state === 'FINISH_PENDING' ||
        state === 'FINISHED' ||
        (state === 'RUNNING' && rawSpeedKmh >= 100.0))
    ) {
      this.announced60 = true;
      this.announced100 = true;
      return 'SPEED_100';
    }
    if (!this.announced60 && state === 'RUNNING' && rawSpeedKmh >= 60.0) {
      this.announced60 = true;
      return 'SPEED_60';
    }
    return null;
  }
}
